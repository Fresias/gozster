import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase/client";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import { fetchPlanAlumno } from "@/services/plan-alumno-service";
import { useAthleteStore, type LiveWorkoutSession } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import type { DiaRutina, Ejercicio, EjercicioEnRutina, Perfil, PlanEntrenamiento } from "@/types/database.types";
import { clientePlanFalso, type TablasPlan } from "./helpers/plan-alumno-postgrest-falso";

// GOZS-1255: el plan del alumno en 1 lectura y "la última vez" del día en 1 lectura.
// Datos inventados.

/** Versión anterior de fetchPlanAlumno (6 peticiones en fila), copiada tal cual para comparar la salida. */
async function fetchPlanAlumnoAnterior(client: SupabaseClient): Promise<LiveSupabaseDataset | null> {
  const { data: auth } = await client.auth.getUser();
  if (!auth?.user) return null;
  const perfilRes = await client.from("perfiles").select("*").eq("id", auth.user.id).maybeSingle();
  if (perfilRes.error || !perfilRes.data) return null;
  const alumno = perfilRes.data as Perfil;
  const vacio = { alumnos: [alumno], planes: [], dias: [], ejerciciosEnRutina: [], ejercicios: [] };
  const planesRes = await client
    .from("planes_entrenamiento")
    .select("*")
    .eq("alumno_id", alumno.id)
    .order("created_at", { ascending: false });
  if (planesRes.error) return null;
  const planes = (planesRes.data as PlanEntrenamiento[]) ?? [];
  const plan = planes.find((p) => p.estado === "ACTIVO") ?? planes[0];
  if (!plan) return vacio;
  const diasRes = await client.from("dias_rutina").select("*").eq("plan_id", plan.id).order("orden", { ascending: true });
  if (diasRes.error) return null;
  const dias = (diasRes.data as DiaRutina[]) ?? [];
  if (dias.length === 0) return { ...vacio, planes: [plan] };
  const ejRutinaRes = await client
    .from("ejercicios_en_rutina")
    .select("*")
    .in("dia_id", dias.map((d) => d.id))
    .order("orden", { ascending: true });
  if (ejRutinaRes.error) return null;
  const ejerciciosEnRutina = (ejRutinaRes.data as EjercicioEnRutina[]) ?? [];
  const ejerciciosRes = await client
    .from("ejercicios")
    .select("*")
    .in("id", [...new Set(ejerciciosEnRutina.map((e) => e.ejercicio_id))]);
  if (ejerciciosRes.error) return null;
  return { alumnos: [alumno], planes: [plan], dias, ejerciciosEnRutina, ejercicios: (ejerciciosRes.data as Ejercicio[]) ?? [] };
}

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const ej = (id: string, nombre: string) => ({ id, nombre, comentario: null, url_video: null, musculos_principales: ["piernas"], musculos_secundarios: [], usa_barra: true });
const er = (id: string, dia_id: string, ejercicio_id: string, orden: number, extra: Record<string, unknown> = {}) => ({
  id, dia_id, ejercicio_id, orden, series: 3, repeticiones: "8-10", descanso_segundos: 90, rpe_objetivo: 8, notas: null,
  es_superserie: false, grupo_superserie: null, tempo: null, force_rpe_required: false, tempo_activo: false,
  tipo_serie: "NORMAL", tipo_medicion: "REPS", tiempo_objetivo_segundos: null, es_unilateral: false, ...extra,
});
const plan = (id: string, alumno_id: string, estado: string, created_at: string) => ({
  id, profesor_id: null, alumno_id, nombre: `Plan ${id}`, estado, comentarios: null, created_at, updated_at: created_at,
  fecha_inicio: null, fecha_fin: null, tipo: "PERSONALIZADO", etiqueta: null, plan_origen_id: null, tags: [],
});

function tablas(): TablasPlan {
  return {
    perfiles: [
      { id: A, email: "a@t", nombre_completo: "Alumno A", rol: "ALUMNO", nombre_preferido: "A", onboarding_completado: true },
      { id: B, email: "b@t", nombre_completo: "Alumno B", rol: "ALUMNO", nombre_preferido: null, onboarding_completado: false },
    ],
    planes_entrenamiento: [
      plan("p-viejo", A, "ARCHIVADO", "2026-09-01T10:00:00Z"),
      plan("p-activo", A, "ACTIVO", "2026-10-01T10:00:00Z"),
      plan("p-borrador", A, "BORRADOR", "2026-11-01T10:00:00Z"),
      plan("p-b", B, "ACTIVO", "2026-10-05T10:00:00Z"),
    ],
    dias_rutina: [
      { id: "d-2", plan_id: "p-activo", nombre: "Día 2", orden: 2 },
      { id: "d-1", plan_id: "p-activo", nombre: "Día 1", orden: 1 },
      { id: "d-viejo", plan_id: "p-viejo", nombre: "Viejo", orden: 1 },
      { id: "d-borrador", plan_id: "p-borrador", nombre: "Borrador", orden: 1 },
      { id: "d-b", plan_id: "p-b", nombre: "Día de B", orden: 1 },
    ],
    // En orden de día y de `orden` (la lectura anterior no fija el desempate entre días).
    ejercicios_en_rutina: [
      er("er-1", "d-1", "e-sentadilla", 1),
      er("er-2", "d-1", "e-remo", 2, { es_superserie: true, grupo_superserie: 1 }),
      er("er-3", "d-1", "e-press", 3, { es_superserie: true, grupo_superserie: 1 }),
      er("er-4", "d-2", "e-sentadilla", 1, { tipo_serie: "WARMUP" }),
      er("er-5", "d-2", "e-dominadas", 2),
      er("er-viejo", "d-viejo", "e-curl", 1),
      er("er-borrador", "d-borrador", "e-curl", 1),
      er("er-b", "d-b", "e-curl", 1),
    ],
    // Catálogo con ejercicios que no están en el plan (no deben aparecer).
    ejercicios: [
      ej("e-sentadilla", "Sentadilla"), ej("e-remo", "Remo"), ej("e-press", "Press"),
      ej("e-dominadas", "Dominadas"), ej("e-curl", "Curl"), ej("e-sin-plan", "Plancha"),
    ],
  };
}

const porId = <T extends { id: string }>(xs: T[]) => [...xs].sort((a, b) => a.id.localeCompare(b.id));

async function comparar(datos: TablasPlan, alumnoId: string) {
  const anterior = clientePlanFalso(datos, { userId: alumnoId });
  const nuevo = clientePlanFalso(datos);
  const antes = await fetchPlanAlumnoAnterior(anterior.client);
  const despues = await fetchPlanAlumno(alumnoId, nuevo.client);
  expect(despues).not.toBeNull();
  expect(despues!.alumnos).toEqual(antes!.alumnos);
  expect(despues!.planes).toEqual(antes!.planes);
  expect(despues!.dias).toEqual(antes!.dias);
  expect(despues!.ejerciciosEnRutina).toEqual(antes!.ejerciciosEnRutina);
  // La lectura anterior no ordenaba el catálogo: se compara como conjunto.
  expect(porId(despues!.ejercicios)).toEqual(porId(antes!.ejercicios));
  return { antes: anterior.peticiones, despues: nuevo.peticiones, plan: despues! };
}

describe("GOZS-1255: fetchPlanAlumno en una sola lectura", () => {
  it("plan ACTIVO con superseries: misma salida, campo por campo, en 1 petición (antes 6)", async () => {
    const { antes, despues, plan } = await comparar(tablas(), A);
    expect(antes).toHaveLength(6);
    expect(despues).toEqual(["perfiles"]);
    expect(plan.planes.map((p) => p.id)).toEqual(["p-activo"]);
    expect(plan.dias.map((d) => d.id)).toEqual(["d-1", "d-2"]);
    expect(plan.ejerciciosEnRutina.filter((e) => e.es_superserie).map((e) => e.id)).toEqual(["er-2", "er-3"]);
    expect(plan.ejercicios.map((e) => e.id)).not.toContain("e-sin-plan");
    // Los objetos devueltos no arrastran las relaciones anidadas.
    expect(plan.alumnos[0]).not.toHaveProperty("planes");
    expect(plan.alumnos[0]).not.toHaveProperty("activo");
    expect(plan.dias[0]).not.toHaveProperty("ejercicios_en_rutina");
    expect(plan.ejerciciosEnRutina[0]).not.toHaveProperty("ejercicios");
  });

  it("sin plan ACTIVO usa el más reciente igual que antes, con 2 peticiones como máximo", async () => {
    const datos = tablas();
    datos.planes_entrenamiento = datos.planes_entrenamiento!.map((p) => (p.id === "p-activo" ? { ...p, estado: "ARCHIVADO" } : p));
    const { despues, plan } = await comparar(datos, A);
    expect(despues).toEqual(["perfiles", "dias_rutina"]);
    expect(plan.planes.map((p) => p.id)).toEqual(["p-borrador"]);
  });

  it("plan ACTIVO sin días: mismo dataset con el plan y sin días, en 1 petición", async () => {
    const datos = tablas();
    datos.dias_rutina = datos.dias_rutina!.filter((d) => d.plan_id !== "p-activo");
    const { despues, plan } = await comparar(datos, A);
    expect(despues).toEqual(["perfiles"]);
    expect(plan.dias).toEqual([]);
  });

  it("escenario trampa: alumno sin plan ve el mismo estado vacío (sin datos de demostración)", async () => {
    const datos = tablas();
    datos.planes_entrenamiento = datos.planes_entrenamiento!.filter((p) => p.alumno_id !== A);
    const { plan } = await comparar(datos, A);
    expect(plan).toEqual({ alumnos: [expect.objectContaining({ id: A })], planes: [], dias: [], ejerciciosEnRutina: [], ejercicios: [] });
  });

  it("escenario trampa: con el id de otro alumno sin perfil visible (RLS) devuelve null y no 'arma' un plan", async () => {
    const datos = tablas();
    // RLS de perfiles oculta a B para A: la lectura anidada no trae ni el perfil ni sus planes.
    datos.perfiles = datos.perfiles!.filter((p) => p.id !== B);
    expect(await fetchPlanAlumno(B, clientePlanFalso(datos).client)).toBeNull();
  });

  it("arma la lectura anidada con el filtro, el orden y el límite de las tablas anidadas", async () => {
    const { client, consultas } = clientePlanFalso(tablas());
    await fetchPlanAlumno(A, client);
    expect(consultas).toHaveLength(1);
    const [c] = consultas;
    expect(c!.tabla).toBe("perfiles");
    expect(c!.select).toBe(
      "*, planes:planes_entrenamiento!alumno_id(*), activo:planes_entrenamiento!alumno_id(id, dias_rutina(*, ejercicios_en_rutina(*, ejercicios(*))))",
    );
    expect(c!.eq).toEqual([
      ["id", A],
      ["activo.estado", "ACTIVO"],
    ]);
    expect(c!.order).toEqual([
      { col: "created_at", asc: false, tabla: "planes" },
      { col: "created_at", asc: false, tabla: "activo" },
      { col: "orden", asc: true, tabla: "activo.dias_rutina" },
    ]);
    expect(c!.limit).toEqual([{ n: 1, tabla: "activo" }]);
  });

  it("ordena días y ejercicios por `orden` aunque PostgREST los devuelva desordenados", async () => {
    const datos = tablas();
    // El fixture ya tiene d-2 antes que d-1; un cliente que ignora los order anidados los devuelve así.
    datos.ejercicios_en_rutina = [...datos.ejercicios_en_rutina!].reverse();
    const { client } = clientePlanFalso(datos);
    const sinOrdenAnidado = { ...client, from: (tabla: string) => {
      const q = client.from(tabla);
      const order = q.order;
      q.order = (col: string, o?: { referencedTable?: string }) => (o?.referencedTable === "activo.dias_rutina" ? q : order(col, o));
      return q;
    } };
    const plan = await fetchPlanAlumno(A, sinOrdenAnidado);
    expect(plan!.dias.map((d) => d.id)).toEqual(["d-1", "d-2"]);
    expect(plan!.ejerciciosEnRutina.map((e) => e.orden)).toEqual([1, 1, 2, 2, 3]);
  });

  it("no llama a auth.getUser(): la identidad la resuelve el que llama", async () => {
    const { client, peticiones } = clientePlanFalso(tablas());
    const getUser = vi.spyOn(client.auth, "getUser");
    await fetchPlanAlumno(A, client);
    expect(getUser).not.toHaveBeenCalled();
    expect(peticiones).not.toContain("auth.getUser");
  });
});

describe("GOZS-1255: «la última vez» del día en una sola lectura", () => {
  const ids = ["e1", "e2", "e3", "e4", "e5", "e6"].map((n, i) => `${String(i + 1).repeat(8)}-1111-4111-8111-111111111111`);
  const sesion: LiveWorkoutSession = {
    id: "sesion-hoy",
    nombre_rutina: "Día 1",
    fecha: "2026-12-07",
    studentId: A,
    ejercicios: ids.map((id, i) => ({
      id: `er-${i}`, ejercicio_id: id, nombre: `Ejercicio ${i}`, musculos_principales: [], descanso_segundos: 90,
      rpe_objetivo: 8, repeticiones_objetivo: "8", series: [],
    })),
  };

  beforeEach(() => {
    useAthleteStore.setState({ currentSession: sesion, ultimaVez: {}, marcas: {} });
    useOfflineQueueStore.setState({ isOnline: true });
  });
  afterEach(() => vi.restoreAllMocks());

  it("un día con 6 ejercicios hace 1 lectura (RPC) y 0 lecturas por ejercicio a registro_series", async () => {
    const from = vi.spyOn(supabase, "from");
    const rpc = vi.spyOn(supabase, "rpc").mockImplementation((async () => ({
      data: [
        { ejercicio_id: ids[0], sesion_id: "s-1", numero_serie: 1, peso_kg: 80, reps_hechas: 6, rpe_real: null, completada: true, set_type: "NORMAL", fecha: "2026-12-01T10:00:00Z" },
        { ejercicio_id: ids[3], sesion_id: "s-1", numero_serie: 1, peso_kg: 40, reps_hechas: 10, rpe_real: 8, completada: true, set_type: "NORMAL", fecha: "2026-12-01T10:00:00Z" },
      ],
      error: null,
    })) as never);

    await useAthleteStore.getState().cargarUltimaVez();

    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("series_recientes_por_ejercicio", { p_ejercicio_ids: ids, p_alumno_id: A, p_limite: 50 });
    expect(from).not.toHaveBeenCalled();
    const { ultimaVez, marcas } = useAthleteStore.getState();
    expect(ultimaVez[ids[0]!]?.series).toEqual([{ numero_serie: 1, peso_kg: 80, reps_hechas: 6, rpe_real: null }]);
    expect(ultimaVez[ids[3]!]?.series).toEqual([{ numero_serie: 1, peso_kg: 40, reps_hechas: 10, rpe_real: 8 }]);
    expect(ultimaVez[ids[1]!]).toBeNull();
    expect(marcas[ids[0]!]?.max_peso_kg).toBe(80);
    expect(marcas[ids[5]!]).toBeNull();
  });
});
