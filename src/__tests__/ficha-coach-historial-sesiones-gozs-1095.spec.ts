import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1095 B1: la ficha del coach mostraba "0 en total", "Registros (0)" y "1RM: —"
// porque historialCargas nunca se hidrataba desde Supabase en modo en vivo.

const COACH = "00000000-0000-0000-0000-0000000c1095";
const COACH_AJENO = "00000000-0000-0000-0000-0000000c1096";
const ALUMNO = "00000000-0000-0000-0000-0000000a1095";
const EJ = "00000000-0000-0000-0000-0000000e1095";
const SESION = "00000000-0000-0000-0000-0000005e1095";
const SESION_EN_CURSO = "00000000-0000-0000-0000-0000005e1096";

// 4 series = 2.915 kg (100×8 + 100×8 + 105×7 + 145×4)
const SERIES: [number, number, number][] = [
  [1, 100, 8],
  [2, 100, 8],
  [3, 105, 7],
  [4, 145, 4],
];

describe("GOZS-1095 B1 · RLS: el coach lee sesiones y series de su alumno (PGlite)", () => {
  let db: PGlite;

  function como<T>(sub: string, sql: string) {
    return db.transaction(async (tx: Transaction) => {
      await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
        JSON.stringify({ sub, role: "authenticated" }),
      ]);
      await tx.query(`SET LOCAL ROLE authenticated`);
      return tx.query<T>(sql);
    });
  }

  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES
        ('${COACH}', 'coach1095@test.local'),
        ('${COACH_AJENO}', 'ajeno1095@test.local'),
        ('${ALUMNO}', 'alu1095@test.local');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id) VALUES
        ('${COACH}', 'coach1095@test.local', 'Coach 1095', 'ENTRENADOR', NULL),
        ('${COACH_AJENO}', 'ajeno1095@test.local', 'Coach Ajeno', 'ENTRENADOR', NULL),
        ('${ALUMNO}', 'alu1095@test.local', 'Alumno 1095', 'ALUMNO', '${COACH}')
      ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
      INSERT INTO public.ejercicios (id, nombre, musculos_principales) VALUES
        ('${EJ}', 'Sentadilla 1095', ARRAY['Piernas'])
      ON CONFLICT (id) DO NOTHING;
      INSERT INTO public.registro_sesiones (id, alumno_id) VALUES ('${SESION}', '${ALUMNO}'), ('${SESION_EN_CURSO}', '${ALUMNO}');
      INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada) VALUES
        ${SERIES.map(([n, kg, r]) => `('${SESION}', '${EJ}', ${n}, ${kg}, ${r}, true)`).join(",\n        ")};
      UPDATE public.registro_sesiones SET estado = 'COMPLETADA', volumen_total_kg = 2915 WHERE id = '${SESION}';
    `);
  }, 60_000);

  const consultaFicha = `
    SELECT s.id, s.volumen_total_kg, count(r.id)::int AS series, max(e.nombre) AS ejercicio
    FROM public.registro_sesiones s
    LEFT JOIN public.registro_series r ON r.sesion_id = s.id AND r.completada
    LEFT JOIN public.ejercicios e ON e.id = r.ejercicio_id
    WHERE s.alumno_id = '${ALUMNO}' AND s.estado = 'COMPLETADA'
    GROUP BY s.id, s.volumen_total_kg`;

  it("GIVEN 1 sesión completada con 4 series WHEN el coach titular la consulta THEN ve 1 sesión, 4 series y el nombre del ejercicio", async () => {
    const res = await como<{ id: string; volumen_total_kg: string; series: number; ejercicio: string }>(COACH, consultaFicha);
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]!.series).toBe(4);
    expect(Number(res.rows[0]!.volumen_total_kg)).toBe(2915);
    expect(res.rows[0]!.ejercicio).toBe("Sentadilla 1095");
  });

  it("GIVEN un coach que no es titular ni apoyo WHEN consulta THEN RLS no le devuelve sesiones ni series", async () => {
    const sesiones = await como(COACH_AJENO, consultaFicha);
    expect(sesiones.rows).toHaveLength(0);
    const series = await como(COACH_AJENO, `SELECT 1 FROM public.registro_series WHERE sesion_id = '${SESION}'`);
    expect(series.rows).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Servicio + store: hidratación de historialCargas para la ficha
// ---------------------------------------------------------------------------

type Llamada = { tabla: string; ops: [string, unknown[]][] };
const llamadas: Llamada[] = [];
let respuestas: Record<string, { data: unknown; error: unknown }> = {};

function clienteFalso() {
  return {
    from(tabla: string) {
      const llamada: Llamada = { tabla, ops: [] };
      llamadas.push(llamada);
      const res = Promise.resolve(respuestas[tabla] ?? { data: [], error: null });
      const b: Record<string, unknown> = { then: res.then.bind(res), catch: res.catch.bind(res) };
      for (const m of ["select", "eq", "in", "order", "limit"]) {
        b[m] = (...args: unknown[]) => {
          llamada.ops.push([m, args]);
          return b;
        };
      }
      return b;
    },
  };
}

vi.mock("@/lib/supabase/client", () => ({
  supabase: { from: (t: string) => clienteFalso().from(t) },
}));

const sesionFila = {
  id: SESION,
  alumno_id: ALUMNO,
  dia_id: null,
  estado: "COMPLETADA",
  fecha: "2026-12-08T12:00:00Z",
  volumen_total_kg: 2915,
  effective_volume_kg: 2915,
};
const seriesFilas = SERIES.map(([n, kg, r]) => ({
  id: `serie-${n}`,
  sesion_id: SESION,
  ejercicio_id: EJ,
  numero_serie: n,
  peso_kg: kg,
  reps_hechas: r,
  completada: true,
  set_type: "NORMAL",
  ejercicios: { nombre: "Sentadilla 1095" },
}));

describe("GOZS-1095 B1 · fetchHistorialCargasAlumno + store", () => {
  beforeEach(() => {
    llamadas.length = 0;
    respuestas = {
      registro_sesiones: { data: [sesionFila], error: null },
      registro_series: { data: seriesFilas, error: null },
    };
  });

  it("GIVEN 1 sesión con 4 series WHEN se lee el historial THEN arma 1 entrada con 4 series nombradas, filtrando por alumno y COMPLETADA", async () => {
    const { fetchHistorialCargasAlumno } = await import("@/services/alumnos-service");
    const historial = await fetchHistorialCargasAlumno(ALUMNO, clienteFalso() as never);

    expect(historial).toHaveLength(1);
    expect(historial![0]!.sesion.id).toBe(SESION);
    expect(historial![0]!.series).toHaveLength(4);
    expect(historial![0]!.series.every((s) => s.ejercicioNombre === "Sentadilla 1095")).toBe(true);
    expect(historial![0]!.series[0]).not.toHaveProperty("ejercicios");

    const ses = llamadas.find((l) => l.tabla === "registro_sesiones")!;
    expect(ses.ops).toContainEqual(["eq", ["alumno_id", ALUMNO]]);
    expect(ses.ops).toContainEqual(["eq", ["estado", "COMPLETADA"]]);
    const ser = llamadas.find((l) => l.tabla === "registro_series")!;
    expect(ser.ops).toContainEqual(["in", ["sesion_id", [SESION]]]);
    expect(ser.ops).toContainEqual(["eq", ["completada", true]]);
  });

  it("GIVEN el alumno sin sesiones WHEN se lee THEN devuelve [] sin consultar series", async () => {
    respuestas.registro_sesiones = { data: [], error: null };
    const { fetchHistorialCargasAlumno } = await import("@/services/alumnos-service");
    expect(await fetchHistorialCargasAlumno(ALUMNO, clienteFalso() as never)).toEqual([]);
    expect(llamadas.some((l) => l.tabla === "registro_series")).toBe(false);
  });

  it("GIVEN un error de RLS/red en series WHEN se lee THEN devuelve null (se conserva lo previo)", async () => {
    respuestas.registro_series = { data: null, error: { message: "permission denied" } };
    const { fetchHistorialCargasAlumno } = await import("@/services/alumnos-service");
    expect(await fetchHistorialCargasAlumno(ALUMNO, clienteFalso() as never)).toBeNull();
  });

  it("GIVEN el studio en vivo WHEN el coach abre la ficha THEN historialCargas del alumno queda con 1 sesión y 4 series", async () => {
    const { useCoachStudioStore } = await import("@/store/use-coach-studio");
    useCoachStudioStore.setState({ isLiveDatabase: true, historialCargas: {} });

    useCoachStudioStore.getState().selectAlumno(ALUMNO);
    await vi.waitFor(() => expect(useCoachStudioStore.getState().historialCargas[ALUMNO]).toBeDefined());

    const historial = useCoachStudioStore.getState().getHistorialCargasAlumno(ALUMNO);
    expect(historial).toHaveLength(1);
    expect(historial[0]!.series).toHaveLength(4);
  });

  it("GIVEN un fallo de lectura WHEN se carga THEN conserva el historial previo del alumno", async () => {
    const { useCoachStudioStore } = await import("@/store/use-coach-studio");
    const previo = [{ sesion: sesionFila, series: [] }] as never;
    useCoachStudioStore.setState({ isLiveDatabase: true, historialCargas: { [ALUMNO]: previo } });
    respuestas.registro_sesiones = { data: null, error: { message: "offline" } };

    await useCoachStudioStore.getState().cargarHistorialCargasAlumno(ALUMNO);
    expect(useCoachStudioStore.getState().historialCargas[ALUMNO]).toBe(previo);
  });

  it("GIVEN modo no en vivo WHEN se selecciona un alumno THEN no consulta Supabase", async () => {
    const { useCoachStudioStore } = await import("@/store/use-coach-studio");
    useCoachStudioStore.setState({ isLiveDatabase: false, historialCargas: {} });
    useCoachStudioStore.getState().selectAlumno(ALUMNO);
    await Promise.resolve();
    expect(llamadas).toHaveLength(0);
  });
});
