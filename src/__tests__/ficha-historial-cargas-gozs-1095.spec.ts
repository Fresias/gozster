import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";
import { fetchHistorialCargasAlumno } from "@/services/alumnos-service";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import * as alumnosService from "@/services/alumnos-service";
import type { HistoricalLoadEntry } from "@/types/historial";

// GOZS-1095 B1: la ficha del coach mostraba 0 sesiones / Registros (0) / 1RM — aunque el
// alumno tenía 1 sesión COMPLETADA (2.915 kg, 4 series). Causa: historialCargas nunca se
// hidrataba desde Supabase en modo live. La RLS ya permitía la lectura al entrenador.

const TITULAR = "00000000-0000-0000-0000-000000001095";
const AJENO = "00000000-0000-0000-0000-0000000010a5";
const ALUMNO = "00000000-0000-0000-0000-0000000010b5";
const SESION = "10950000-0000-4000-8000-000000000001";
const SESION_EN_CURSO = "10950000-0000-4000-8000-000000000002";
const EJERCICIO = "10950000-0000-4000-8000-000000000011";

// 4 series: 180x4 + 182.5x4 + 185x4 + 181.25x4 = 2915 kg.
const SERIES: Array<[number, number, number]> = [
  [1, 180, 4],
  [2, 182.5, 4],
  [3, 185, 4],
  [4, 181.25, 4],
];

const SEED = `
  INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
    ('${TITULAR}', 'titular@t1095', '{"rol":"ENTRENADOR"}'),
    ('${AJENO}', 'ajeno@t1095', '{"rol":"ENTRENADOR"}'),
    ('${ALUMNO}', 'alumno@t1095', '{"rol":"ALUMNO"}');
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, profesor_asignado_id) VALUES
    ('${TITULAR}', 'titular@t1095', 'Titular', 'ENTRENADOR', 'ACTIVA', NULL),
    ('${AJENO}', 'ajeno@t1095', 'Ajeno', 'ENTRENADOR', 'ACTIVA', NULL),
    ('${ALUMNO}', 'alumno@t1095', 'Alumno', 'ALUMNO', 'ACTIVA', '${TITULAR}')
  ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
  INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJERCICIO}', 'Sentadilla 1095');
  INSERT INTO public.registro_sesiones (id, alumno_id, duracion_minutos, estado) VALUES
    ('${SESION}', '${ALUMNO}', 50, 'COMPLETADA'),
    ('${SESION_EN_CURSO}', '${ALUMNO}', NULL, 'EN_CURSO');
  INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada) VALUES
    ${SERIES.map(([n, p, r]) => `('${SESION}', '${EJERCICIO}', ${n}, ${p}, ${r}, true)`).join(",\n    ")};
`;

let db: PGlite;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

// Misma lectura que hace fetchHistorialCargasAlumno vía PostgREST (sesiones COMPLETADAS + series + ejercicio).
const LECTURA_FICHA = `
  SELECT s.id AS sesion_id, count(rs.id)::int AS series, coalesce(sum(rs.peso_kg * rs.reps_hechas), 0)::float AS volumen,
         max(e.nombre) AS ejercicio
  FROM public.registro_sesiones s
  LEFT JOIN public.registro_series rs ON rs.sesion_id = s.id
  LEFT JOIN public.ejercicios e ON e.id = rs.ejercicio_id
  WHERE s.alumno_id = $1 AND s.estado = 'COMPLETADA'
  GROUP BY s.id`;

describe("GOZS-1095 B1: RLS de sesiones y series para la ficha del coach (PGlite)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(SEED);
  }, 120_000);

  it("el entrenador asignado ve 1 sesión COMPLETADA con sus 4 series y el nombre del ejercicio", async () => {
    const r = await como<{ sesion_id: string; series: number; volumen: number; ejercicio: string }>(
      TITULAR,
      LECTURA_FICHA,
      [ALUMNO],
    );
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ sesion_id: SESION, series: 4, volumen: 2915, ejercicio: "Sentadilla 1095" });
  });

  it("un entrenador ajeno no ve sesiones ni series del alumno", async () => {
    const r = await como(AJENO, LECTURA_FICHA, [ALUMNO]);
    expect(r.rows).toHaveLength(0);
    const series = await como<{ n: number }>(AJENO, `SELECT count(*)::int AS n FROM public.registro_series`);
    expect(series.rows[0]!.n).toBe(0);
  });
});

function clienteFalso(respuesta: { data: unknown; error: unknown }) {
  const llamadas: Array<[string, ...unknown[]]> = [];
  const builder: any = {
    select: (...a: unknown[]) => (llamadas.push(["select", ...a]), builder),
    eq: (...a: unknown[]) => (llamadas.push(["eq", ...a]), builder),
    order: (...a: unknown[]) => (llamadas.push(["order", ...a]), builder),
    limit: (...a: unknown[]) => (llamadas.push(["limit", ...a]), Promise.resolve(respuesta)),
  };
  const client: any = { from: (t: string) => (llamadas.push(["from", t]), builder) };
  return { client, llamadas };
}

const FILA_SESION = {
  id: SESION,
  alumno_id: ALUMNO,
  fecha: "2026-12-09T10:00:00Z",
  estado: "COMPLETADA",
  dia_id: null,
  volumen_total_kg: 2915,
  registro_series: SERIES.slice()
    .reverse()
    .map(([n, p, r]) => ({
      id: `serie-${n}`,
      sesion_id: SESION,
      ejercicio_id: EJERCICIO,
      numero_serie: n,
      peso_kg: p,
      reps_hechas: r,
      completada: true,
      created_at: "2026-12-09T10:00:00Z",
      ejercicios: { nombre: "Sentadilla 1095" },
    })),
};

describe("GOZS-1095 B1: fetchHistorialCargasAlumno", () => {
  it("pide solo sesiones COMPLETADAS del alumno con series embebidas y las mapea a HistoricalLoadEntry", async () => {
    const { client, llamadas } = clienteFalso({ data: [FILA_SESION], error: null });
    const historial = await fetchHistorialCargasAlumno(ALUMNO, client);

    expect(llamadas).toContainEqual(["from", "registro_sesiones"]);
    expect(llamadas).toContainEqual(["select", "*, registro_series(*, ejercicios(nombre))"]);
    expect(llamadas).toContainEqual(["eq", "alumno_id", ALUMNO]);
    expect(llamadas).toContainEqual(["eq", "estado", "COMPLETADA"]);

    expect(historial).toHaveLength(1);
    const [entry] = historial!;
    expect(entry!.sesion).not.toHaveProperty("registro_series");
    expect(entry!.series.map((s) => s.numero_serie)).toEqual([1, 2, 3, 4]);
    expect(entry!.series.every((s) => s.ejercicioNombre === "Sentadilla 1095" && !("ejercicios" in s))).toBe(true);
    expect(entry!.series.reduce((t, s) => t + s.peso_kg * s.reps_hechas, 0)).toBe(2915);
  });

  it("devuelve null si la lectura falla (quien llama conserva lo previo)", async () => {
    const { client } = clienteFalso({ data: null, error: { message: "boom" } });
    expect(await fetchHistorialCargasAlumno(ALUMNO, client)).toBeNull();
    expect(await fetchHistorialCargasAlumno("", client)).toBeNull();
  });
});

describe("GOZS-1095 B1: hidratación del store al abrir la ficha", () => {
  const entry = { sesion: { id: SESION, fecha: "2026-12-09T10:00:00Z", dia_id: null }, series: [] } as unknown as HistoricalLoadEntry;

  afterEach(() => {
    vi.restoreAllMocks();
    useCoachStudioStore.setState({ historialCargas: {}, selectedAlumnoId: null, isLiveDatabase: false });
  });

  it("selectAlumno en modo live carga el historial del alumno desde Supabase", async () => {
    const spy = vi.spyOn(alumnosService, "fetchHistorialCargasAlumno").mockResolvedValue([entry]);
    useCoachStudioStore.setState({ isLiveDatabase: true, historialCargas: {} });

    useCoachStudioStore.getState().selectAlumno(ALUMNO);

    expect(spy).toHaveBeenCalledWith(ALUMNO);
    await vi.waitFor(() => expect(useCoachStudioStore.getState().getHistorialCargasAlumno(ALUMNO)).toHaveLength(1));
  });

  it("si la lectura falla conserva el historial previo y no lanza", async () => {
    vi.spyOn(alumnosService, "fetchHistorialCargasAlumno").mockResolvedValue(null);
    useCoachStudioStore.setState({ isLiveDatabase: true, historialCargas: { [ALUMNO]: [entry] } });

    await useCoachStudioStore.getState().cargarHistorialCargasAlumno(ALUMNO);

    expect(useCoachStudioStore.getState().historialCargas[ALUMNO]).toEqual([entry]);
  });

  it("fuera de modo live no consulta Supabase", () => {
    const spy = vi.spyOn(alumnosService, "fetchHistorialCargasAlumno").mockResolvedValue([entry]);
    useCoachStudioStore.getState().selectAlumno(ALUMNO);
    expect(spy).not.toHaveBeenCalled();
  });
});
