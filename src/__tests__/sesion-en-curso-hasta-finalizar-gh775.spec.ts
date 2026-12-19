import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";
import { SINT_ALUMNOS, SINT_DIAS, SINT_PLANES } from "./helpers/datos-sinteticos";
import { useAthleteStore } from "@/store/use-athlete-store";
import { resetBackoffCola, useOfflineQueueStore } from "@/store/use-offline-queue";
import type { Ejercicio, EjercicioEnRutina } from "@/types/database.types";

// GOZS-1040 (GH #775) — specs de aceptación end-to-end (QA).
// La cola offline y el store del alumno reales escriben contra una base PGlite con TODAS
// las migraciones (triggers reales de push y ultimo_entreno_at), como `authenticated`
// con el JWT del alumno (RLS activa). Decisión de negocio: una sesión con series que no
// se finalizó queda EN_CURSO (no se descarta, no se notifica al coach).

const COACH = "00000000-0000-4000-8000-0000000000c0"; // profesor_asignado_id del dataset sintético
const ALUMNO = SINT_ALUMNOS[1]!.id; // alumno sintético real (distinto de DEFAULT_ATHLETE_ID)
const PLAN = SINT_PLANES[1]!;
const DIA_SUGERIDO = SINT_DIAS.find((d) => d.plan_id === PLAN.id && d.orden === 1)!.id;
const DIA_ELEGIDO = SINT_DIAS.find((d) => d.plan_id === PLAN.id && d.orden === 2)!.id;
const EJ_A = "30000000-0000-4000-8000-000000077501";
const EJ_B = "30000000-0000-4000-8000-000000077502";

const holder = vi.hoisted(() => ({ db: null as unknown as PGlite }));

/** Cliente Supabase de test: `upsert` de registro_sesiones/registro_series va a PGlite con la semántica de PostgREST. */
vi.mock("@/lib/supabase/client", async () => {
  const { createSupabaseClientMock: crear } = await import("./helpers/supabase-client-mock");
  const base = crear({ user: { id: "00000000-0000-4000-8000-000000000002" } });
  const tablasReales = new Set(["registro_sesiones", "registro_series"]);
  const fromBase = base.from.bind(base);
  base.from = (table: string) => {
    const builder = fromBase(table);
    if (!tablasReales.has(table)) return builder;
    builder.upsert = (payload: unknown, opts?: { onConflict?: string; ignoreDuplicates?: boolean }) => {
      const p = upsertComoPostgrest(table, payload, opts?.onConflict ?? "id", opts?.ignoreDuplicates === true);
      return Object.assign(p, { select: () => p, abortSignal: () => p });
    };
    return builder;
  };
  // GOZS-1651 (OPT-06): la cola y el cierre escriben por `registrar_entrenamiento_lote`; acá corre la función real.
  const rpcBase = base.rpc?.bind(base) as ((...a: unknown[]) => unknown) | undefined;
  base.rpc = ((fn: string, args?: Record<string, unknown>) => {
    if (fn !== "registrar_entrenamiento_lote") return rpcBase?.(fn, args);
    const p = (async () => {
      try {
        const r = await holder.db.transaction(async (tx: Transaction) => {
          await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
            JSON.stringify({ sub: "00000000-0000-4000-8000-000000000002", role: "authenticated" }),
          ]);
          await tx.query(`SET LOCAL ROLE authenticated`);
          return tx.query<{ r: unknown }>(`SELECT public.registrar_entrenamiento_lote($1::jsonb) AS r`, [
            JSON.stringify(args?.p_lote ?? null),
          ]);
        });
        return { data: r.rows[0]!.r, error: null };
      } catch (e) {
        const err = e as { code?: string; message?: string };
        return { data: null, error: { code: err.code ?? "XX000", message: err.message ?? String(e) } };
      }
    })();
    return Object.assign(p, { abortSignal: () => p });
  }) as typeof base.rpc;
  async function upsertComoPostgrest(table: string, payload: unknown, onConflict: string, ignorarDuplicados: boolean) {
    const filas = (Array.isArray(payload) ? payload : [payload]) as Record<string, unknown>[];
    // supabase-js (defaultToNull): columnas = unión de claves; las ausentes viajan como NULL.
    const cols = [...new Set(filas.flatMap((f) => Object.keys(f)))];
    const conflicto = onConflict.split(",").map((c) => c.trim());
    const valores = filas.flatMap((f) => cols.map((c) => (f[c] === undefined ? null : f[c])));
    const tuplas = filas
      .map((_, i) => `(${cols.map((_, j) => `$${i * cols.length + j + 1}`).join(", ")})`)
      .join(", ");
    // ignoreDuplicates (Prefer: resolution=ignore-duplicates) => ON CONFLICT DO NOTHING.
    const sets = ignorarDuplicados
      ? []
      : cols.filter((c) => !conflicto.includes(c)).map((c) => `${c} = EXCLUDED.${c}`);
    const sql = `INSERT INTO public.${table} (${cols.join(", ")}) VALUES ${tuplas}
      ON CONFLICT (${conflicto.join(", ")}) ${sets.length ? `DO UPDATE SET ${sets.join(", ")}` : "DO NOTHING"}`;
    try {
      await holder.db.transaction(async (tx: Transaction) => {
        await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
          JSON.stringify({ sub: "00000000-0000-4000-8000-000000000002", role: "authenticated" }),
        ]);
        await tx.query(`SET LOCAL ROLE authenticated`);
        await tx.query(sql, valores);
      });
      return { data: null, error: null };
    } catch (e) {
      const err = e as { code?: string; message?: string };
      return { data: null, error: { code: err.code ?? "XX000", message: err.message ?? String(e) } };
    }
  }
  return { supabase: base };
});

type FilaSesion = {
  id: string;
  dia_id: string | null;
  estado: string;
  finalizada_at: string | null;
  duracion_minutos: number | null;
  fecha: string;
};

const sesion = async (id: string): Promise<FilaSesion | undefined> =>
  (
    await holder.db.query<FilaSesion>(
      `SELECT id::text, dia_id::text, estado, finalizada_at::text, duracion_minutos, fecha::text
       FROM public.registro_sesiones WHERE id = $1`,
      [id],
    )
  ).rows[0];

const pushesSesion = async (id: string): Promise<number> =>
  (
    await holder.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.push_cola WHERE sesion_id = $1 AND tipo = 'SESION_COMPLETADA'`,
      [id],
    )
  ).rows[0]!.n;

const ultimoEntreno = async (alumnoId = ALUMNO): Promise<string | null> => {
  const v = (
    await holder.db.query<{ u: Date | string | null }>(
      `SELECT ultimo_entreno_at AS u FROM public.perfiles WHERE id = $1`,
      [alumnoId],
    )
  ).rows[0]?.u;
  return v ? new Date(v).toISOString() : null;
};

const fechaDe = async (id: string): Promise<string> =>
  new Date(
    (
      await holder.db.query<{ f: Date | string }>(
        `SELECT fecha AS f FROM public.registro_sesiones WHERE id = $1`,
        [id],
      )
    ).rows[0]!.f,
  ).toISOString();

const resetUltimoEntreno = () =>
  holder.db.query(`UPDATE public.perfiles SET ultimo_entreno_at = NULL WHERE id = $1`, [ALUMNO]);

async function comoSql<T>(sub: string, sql: string, params: unknown[] = []): Promise<T[]> {
  let rows: T[] = [];
  await holder.db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    rows = (await tx.query<T>(sql, params)).rows;
  });
  return rows;
}

/** Plan del alumno en el store con ids UUID reales (los mismos que existen en PGlite). */
function sembrarPlanReal() {
  const ejercicios = [
    { id: EJ_A, nombre: "Sentadilla 775" },
    { id: EJ_B, nombre: "Press 775" },
  ].map((e) => ({
    ...e,
    comentario: null,
    url_video: null,
    musculos_principales: ["Cuerpo completo"],
    musculos_secundarios: [],
    creado_por: COACH,
  })) as unknown as Ejercicio[];
  const ejerciciosEnRutina = [DIA_SUGERIDO, DIA_ELEGIDO].flatMap((diaId, d) =>
    ejercicios.map((e, i) => ({
      id: `40000000-0000-4000-8000-0000007750${d}${i}`,
      dia_id: diaId,
      ejercicio_id: e.id,
      orden: i + 1,
      series: 3,
      repeticiones: "5",
      descanso_segundos: 90,
      rpe_objetivo: 7,
      notas: null,
      es_superserie: false,
      grupo_superserie: null,
    })),
  ) as unknown as EjercicioEnRutina[];
  useAthleteStore.setState({
    planAlumno: {
      alumnos: [SINT_ALUMNOS[1]!],
      planes: [PLAN],
      dias: SINT_DIAS.filter((d) => d.plan_id === PLAN.id),
      ejerciciosEnRutina,
      ejercicios,
    },
  });
}

const a = (hhmm: string) => vi.setSystemTime(new Date(`2026-12-01T${hhmm}:00.000Z`));

function completarSerie(n: number) {
  const ej = useAthleteStore.getState().currentSession.ejercicios[0]!;
  useAthleteStore.getState().completeSet(ej.id, n);
}

function encolarSerie(sessionId: string, setNumber: number, ejercicioId = EJ_A, diaId = DIA_ELEGIDO) {
  useOfflineQueueStore.getState().enqueueEvent({
    id: `ev-${sessionId.slice(-6)}-${ejercicioId.slice(-2)}-${setNumber}-${Math.random()}`,
    action: "WORKOUT_SET_COMPLETED",
    payload: { sessionId, alumnoId: ALUMNO, diaId, ejercicioId, setNumber, pesoKg: 9, reps: 5 },
  });
}

function encolarFinalizacion(sessionId: string, duracionMinutos = 40, diaId = DIA_ELEGIDO) {
  useOfflineQueueStore.getState().enqueueEvent({
    id: `fin-${sessionId.slice(-6)}-${Math.random()}`,
    action: "WORKOUT_SESSION_COMPLETED",
    payload: {
      sessionId,
      alumnoId: ALUMNO,
      diaId,
      diaSugeridoId: null,
      motivoCambioDia: null,
      duracionMinutos,
      estado: "COMPLETADA",
      finalizadaAt: new Date().toISOString(),
    },
  });
}

async function reconectarYFlush() {
  useOfflineQueueStore.setState({ isOnline: true });
  await useOfflineQueueStore.getState().flushQueue();
}

beforeAll(async () => {
  holder.db = await crearDbMigrada();
  await holder.db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${COACH}', 'coach775@example.test'),
      ('${ALUMNO}', 'alumno775@example.test');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
      ('${COACH}', 'coach775@example.test', 'Coach 775', 'ENTRENADOR', NULL, 'ACTIVA'),
      ('${ALUMNO}', 'alumno775@example.test', 'Alumno 775', 'ALUMNO', '${COACH}', 'ACTIVA')
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol,
      profesor_asignado_id = EXCLUDED.profesor_asignado_id, estado_membresia = EXCLUDED.estado_membresia;
    INSERT INTO public.ejercicios (id, nombre, musculos_principales, creado_por) VALUES
      ('${EJ_A}', 'Sentadilla 775', '{PIERNAS}', '${COACH}'),
      ('${EJ_B}', 'Press 775', '{PECHO}', '${COACH}');
    INSERT INTO public.planes_entrenamiento (id, nombre, alumno_id, profesor_id)
      VALUES ('${PLAN.id}', 'Plan 775', '${ALUMNO}', '${COACH}');
    INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES
      ('${DIA_SUGERIDO}', '${PLAN.id}', 'DIA 1', 1),
      ('${DIA_ELEGIDO}', '${PLAN.id}', 'DIA 2', 2);
  `);
}, 120_000);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  resetBackoffCola();
  useAthleteStore.getState().resetSessionToDefaults();
  useOfflineQueueStore.setState({ isOnline: false, pendingEvents: [], syncError: null });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("GH #775 · contrato de base (PGlite, triggers reales)", () => {
  it("GIVEN un INSERT de registro_sesiones sin `estado` THEN queda EN_CURSO, sin push y sin tocar ultimo_entreno_at", async () => {
    await resetUltimoEntreno();
    const id = "60000000-0000-4000-8000-000000077501";
    await comoSql(ALUMNO, `INSERT INTO public.registro_sesiones (id, alumno_id, dia_id) VALUES ($1, $2, $3)`, [
      id,
      ALUMNO,
      DIA_SUGERIDO,
    ]);
    expect((await sesion(id))?.estado).toBe("EN_CURSO");
    expect(await pushesSesion(id)).toBe(0);
    expect(await ultimoEntreno()).toBeNull();
  });

  it("GIVEN EN_CURSO → COMPLETADA THEN exactamente 1 push y ultimo_entreno_at = fecha; un 2º UPDATE a COMPLETADA no duplica el push", async () => {
    await resetUltimoEntreno();
    const id = "60000000-0000-4000-8000-000000077502";
    await comoSql(
      ALUMNO,
      `INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, estado, fecha)
       VALUES ($1, $2, $3, 'EN_CURSO', '2026-11-30T19:00:00Z')`,
      [id, ALUMNO, DIA_ELEGIDO],
    );
    expect(await pushesSesion(id)).toBe(0);
    expect(await ultimoEntreno()).toBeNull();

    await comoSql(ALUMNO, `UPDATE public.registro_sesiones SET estado = 'COMPLETADA' WHERE id = $1`, [id]);
    expect(await pushesSesion(id)).toBe(1);
    expect(await ultimoEntreno()).toBe("2026-11-30T19:00:00.000Z");

    await comoSql(ALUMNO, `UPDATE public.registro_sesiones SET estado = 'COMPLETADA', duracion_minutos = 41 WHERE id = $1`, [id]);
    expect(await pushesSesion(id)).toBe(1);
  });

  it("GIVEN registrar_marca_funcional (coach) THEN la sesión de la marca queda COMPLETADA, igual que hoy", async () => {
    await holder.db.query(
      `INSERT INTO public.alumno_actividades (alumno_id, actividad, veces_por_semana) VALUES ($1, 'FUNCIONAL', 2) ON CONFLICT DO NOTHING`,
      [ALUMNO],
    );
    const [r] = await comoSql<{ id: string }>(
      COACH,
      `SELECT public.registrar_marca_funcional($1, $2, 60, 5, '2026-11-28'::date)::text AS id`,
      [ALUMNO, EJ_A],
    );
    expect(r?.id).toBeTruthy();
    expect((await sesion(r!.id))?.estado).toBe("COMPLETADA");
  });

  it("GIVEN registrar_molestia antes de la primera serie THEN la sesión sigue EN_CURSO (#770) y finalizarla por la cola da 1 solo push", async () => {
    await resetUltimoEntreno();
    const sid = "60000000-0000-4000-8000-000000077503";
    await comoSql(
      ALUMNO,
      `SELECT public.registrar_molestia($1, $2, $3, 'HOMBRO', 4, $4)`,
      ["50000000-0000-4000-8000-000000077501", sid, EJ_A, DIA_ELEGIDO],
    );
    expect((await sesion(sid))?.estado).toBe("EN_CURSO");
    expect(await pushesSesion(sid)).toBe(0);

    encolarSerie(sid, 1);
    await reconectarYFlush();
    expect((await sesion(sid))?.estado).toBe("EN_CURSO");
    expect(await pushesSesion(sid)).toBe(0);
    expect(await ultimoEntreno()).toBeNull();

    encolarFinalizacion(sid);
    await reconectarYFlush();
    expect((await sesion(sid))?.estado).toBe("COMPLETADA");
    expect(await pushesSesion(sid)).toBe(1);
    expect(await ultimoEntreno()).toBe(await fechaDe(sid));
  });
});

describe("GH #775 · flujo real de producción: series en el día sugerido → cambio de día → finaliza el otro → flush", () => {
  it("1 COMPLETADA (la finalizada) + 1 EN_CURSO, 1 solo push, ultimo_entreno_at = fecha de la finalizada, duración desde la primera serie", async () => {
    await resetUltimoEntreno();
    sembrarPlanReal();
    const store = () => useAthleteStore.getState();

    // 13:30 abre el día sugerido y registra 2 series (sin señal).
    a("13:30");
    store().empezarDia(DIA_SUGERIDO);
    const sesionAbandonada = store().currentSession.id;
    a("13:32");
    completarSerie(1);
    a("13:34");
    completarSerie(2);

    // 15:00 (< 3 h desde la última serie: GH #808 todavía no la cierra) cambia de día y entrena
    // el elegido; primera serie a las 15:05, finaliza 15:50.
    a("15:00");
    store().elegirOtroDia(DIA_ELEGIDO, null, DIA_SUGERIDO);
    store().empezarDia(DIA_ELEGIDO);
    const sesionFinalizada = store().currentSession.id;
    expect(sesionFinalizada).not.toBe(sesionAbandonada);
    a("15:05");
    completarSerie(1);
    a("15:20");
    completarSerie(2);
    a("15:50");
    store().marcarDiaCompletado(DIA_ELEGIDO, { omitirRecargaProgreso: true });

    // Reconecta: flush de toda la cola.
    await reconectarYFlush();
    expect(useOfflineQueueStore.getState().pendingEvents).toEqual([]);

    const abandonada = await sesion(sesionAbandonada);
    const finalizada = await sesion(sesionFinalizada);
    expect(abandonada).toMatchObject({ dia_id: DIA_SUGERIDO, estado: "EN_CURSO", finalizada_at: null });
    expect(finalizada).toMatchObject({ dia_id: DIA_ELEGIDO, estado: "COMPLETADA" });
    expect(finalizada?.finalizada_at).not.toBeNull();

    expect(await pushesSesion(sesionAbandonada)).toBe(0);
    expect(await pushesSesion(sesionFinalizada)).toBe(1);
    expect(await ultimoEntreno()).toBe(await fechaDe(sesionFinalizada));

    // 15:05 → 15:50: ni desde que se abrió el día (13:30) ni desde las series del día abandonado.
    expect(finalizada?.duracion_minutos).toBe(45);

    // Un segundo flush (reintento / reapertura de la PWA) no duplica nada.
    await reconectarYFlush();
    expect(await pushesSesion(sesionFinalizada)).toBe(1);
    expect((await sesion(sesionAbandonada))?.estado).toBe("EN_CURSO");
  });

  it("GIVEN el día abierto 13:30, primera serie 19:00 y finaliza 19:50 THEN duracion_minutos = 50", async () => {
    sembrarPlanReal();
    const store = () => useAthleteStore.getState();
    a("13:30");
    store().empezarDia(DIA_ELEGIDO);
    const sid = store().currentSession.id;
    a("19:00");
    completarSerie(1);
    a("19:50");
    store().marcarDiaCompletado(DIA_ELEGIDO, { omitirRecargaProgreso: true });
    await reconectarYFlush();

    expect(await sesion(sid)).toMatchObject({ estado: "COMPLETADA", duracion_minutos: 50 });
    expect(await pushesSesion(sid)).toBe(1);
  });
});

describe("GH #775 · casos borde de la cola offline", () => {
  it("GIVEN solo series sincronizadas tarde (sin finalizar) THEN la sesión queda EN_CURSO, sin push y sin tocar ultimo_entreno_at", async () => {
    await resetUltimoEntreno();
    const sid = "60000000-0000-4000-8000-000000077511";
    encolarSerie(sid, 1);
    encolarSerie(sid, 2);
    encolarSerie(sid, 1, EJ_B);
    await reconectarYFlush();

    expect(await sesion(sid)).toMatchObject({ estado: "EN_CURSO", finalizada_at: null });
    expect(await pushesSesion(sid)).toBe(0);
    expect(await ultimoEntreno()).toBeNull();
    const series = await holder.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.registro_series WHERE sesion_id = $1`,
      [sid],
    );
    expect(series.rows[0]!.n).toBe(3);
  });

  it("GIVEN series y finalización en el mismo lote offline (aunque una serie quede después de la finalización) THEN COMPLETADA con 1 solo push", async () => {
    await resetUltimoEntreno();
    const sid = "60000000-0000-4000-8000-000000077512";
    encolarSerie(sid, 1);
    encolarFinalizacion(sid, 35);
    encolarSerie(sid, 2);
    await reconectarYFlush();

    expect(await sesion(sid)).toMatchObject({ estado: "COMPLETADA", duracion_minutos: 35 });
    expect(await pushesSesion(sid)).toBe(1);
    expect(await ultimoEntreno()).toBe(await fechaDe(sid));
  });

  it("GIVEN series ya sincronizadas (EN_CURSO) y la finalización en un flush posterior THEN pasa a COMPLETADA con 1 solo push", async () => {
    await resetUltimoEntreno();
    const sid = "60000000-0000-4000-8000-000000077513";
    encolarSerie(sid, 1);
    await reconectarYFlush();
    expect((await sesion(sid))?.estado).toBe("EN_CURSO");
    expect(await pushesSesion(sid)).toBe(0);

    useOfflineQueueStore.setState({ isOnline: false });
    encolarFinalizacion(sid);
    await reconectarYFlush();
    expect((await sesion(sid))?.estado).toBe("COMPLETADA");
    expect(await pushesSesion(sid)).toBe(1);
    expect(await ultimoEntreno()).toBe(await fechaDe(sid));
  });

  it("GIVEN una sesión ya COMPLETADA WHEN llegan series tardías THEN sigue COMPLETADA, conserva finalizada_at y no hay 2º push", async () => {
    const sid = "60000000-0000-4000-8000-000000077514";
    encolarSerie(sid, 1);
    encolarFinalizacion(sid);
    await reconectarYFlush();
    const antes = await sesion(sid);
    expect(antes?.estado).toBe("COMPLETADA");
    expect(antes?.finalizada_at).not.toBeNull();

    useOfflineQueueStore.setState({ isOnline: false });
    encolarSerie(sid, 2);
    encolarSerie(sid, 1, EJ_B);
    await reconectarYFlush();

    const despues = await sesion(sid);
    expect(despues).toMatchObject({ estado: "COMPLETADA", finalizada_at: antes!.finalizada_at });
    expect(await pushesSesion(sid)).toBe(1);
    const series = await holder.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.registro_series WHERE sesion_id = $1`,
      [sid],
    );
    expect(series.rows[0]!.n).toBe(3);
  });
});

