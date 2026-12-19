import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GOZS-1652 (OPT-01): la app del alumno arranca con 1 pedido de datos (`rpc/sync_alumno`), que trae
 * además los bloques consentimiento, dolor y chat. Lo pendiente del teléfono se envía antes de leer
 * y un bloque nunca pisa lo que sigue pendiente (escenario trampa). Sin los bloques (servidor sin la
 * migración), cada uno vuelve a su lectura de siempre.
 */

const ALUMNO_ID = "00000000-0000-4000-8000-00000000a652";
const COACH_ID = "00000000-0000-4000-8000-00000000c652";
const SESION_ID = "00000000-0000-4000-8000-000000005652";
const PLAN_ID = "00000000-0000-4000-8000-00000000b652";
const DIA_ID = "00000000-0000-4000-8000-00000000d652";
const EJ_ID = "00000000-0000-4000-8000-00000000e652";
const CONV_ID = "00000000-0000-4000-8000-00000000f652";
const TABLAS_VIEJAS = ["consentimientos_datos", "alumno_historial_dolor", "conversaciones", "mensajes"];

type Llamada = { tipo: "from" | "rpc" | "insert"; nombre: string; args?: unknown };

const mocks = vi.hoisted(() => ({
  llamadas: [] as Llamada[],
  syncRespuesta: null as null | ((args: any) => unknown),
  insertError: null as null | { message: string; code?: string },
  tableData: {} as Record<string, unknown[]>,
}));

function buildClient() {
  return {
    auth: {
      getUser: vi.fn(async () => ({ data: { user: { id: ALUMNO_ID } }, error: null })),
      getSession: vi.fn(async () => ({ data: { session: { user: { id: ALUMNO_ID } } }, error: null })),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe() {} } } })),
      signOut: vi.fn(async () => ({ error: null })),
    },
    from(tabla: string) {
      const resolve = () => Promise.resolve({ data: mocks.tableData[tabla] ?? [], error: null });
      const chain: any = {
        select() {
          mocks.llamadas.push({ tipo: "from", nombre: tabla });
          return chain;
        },
        insert: async (fila: unknown) => {
          mocks.llamadas.push({ tipo: "insert", nombre: tabla, args: fila });
          return { data: null, error: tabla === "consentimientos_datos" ? mocks.insertError : null };
        },
        eq: () => chain,
        neq: () => chain,
        gte: () => chain,
        lt: () => chain,
        in: () => chain,
        is: () => chain,
        or: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle: async () => {
          const r = await resolve();
          return { data: r.data[0] ?? null, error: null };
        },
        single: async () => {
          const r = await resolve();
          return { data: r.data[0] ?? null, error: null };
        },
        then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => resolve().then(ok, ko),
      };
      return chain;
    },
    rpc: vi.fn(async (nombre: string, args?: any) => {
      mocks.llamadas.push({ tipo: "rpc", nombre, args });
      if (nombre === "sync_alumno" && mocks.syncRespuesta) return { data: mocks.syncRespuesta(args), error: null };
      return { data: null, error: null };
    }),
    channel: vi.fn(() => ({
      on() {
        return this;
      },
      subscribe() {
        return this;
      },
    })),
    removeChannel: vi.fn(),
  };
}

const clientRef = vi.hoisted(() => ({ current: null as any }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/athlete",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/supabase/client", () => ({
  supabase: new Proxy({}, { get: (_t, k) => clientRef.current?.[k as string] }),
}));
vi.mock("@/lib/supabase/browser", async (orig) => ({
  ...(await orig<typeof import("@/lib/supabase/browser")>()),
  createClient: () => clientRef.current,
}));
vi.mock("@/lib/supabase/perezoso", async (orig) => ({
  ...(await orig<typeof import("@/lib/supabase/perezoso")>()),
  obtenerSupabase: async () => clientRef.current,
  supabaseSiCargado: () => clientRef.current,
}));

import { activarYSincronizarAlAbrir } from "@/components/athlete/athlete-shell";
import { resetSyncAlumno } from "@/lib/athlete/sync-alumno";
import { olvidarIdentidadAlumno } from "@/lib/identidad-alumno";
import { CONSENT_VERSION } from "@/lib/legal/consentimiento-datos";
import { setStorageUser } from "@/lib/user-storage";
import { useAthleteStore } from "@/store/use-athlete-store";
import { useChatStore } from "@/store/use-chat-store";
import { useClasesStore } from "@/store/use-clases-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

const lecturasViejas = () => mocks.llamadas.filter((l) => l.tipo === "from" && TABLAS_VIEJAS.includes(l.nombre));
const syncs = () => mocks.llamadas.filter((l) => l.tipo === "rpc" && l.nombre === "sync_alumno");

function bloquePlan() {
  return {
    version: "vp",
    alumnos: [{ id: ALUMNO_ID, nombre_completo: "Atleta OPT-01", nivel_vista_alumno: "SIMPLE", onboarding_completado: true }],
    planes: [{ id: PLAN_ID, alumno_id: ALUMNO_ID, nombre: "Plan OPT-01", estado: "ACTIVO" }],
    dias: [{ id: DIA_ID, plan_id: PLAN_ID, orden: 1, nombre: "Día 1" }],
    ejerciciosEnRutina: [
      { id: "er-1", dia_id: DIA_ID, ejercicio_id: EJ_ID, orden: 1, series: 3, repeticiones: "8", descanso_segundos: 90, rpe_objetivo: 8, es_superserie: false, grupo_superserie: null, tipo_serie: "NORMAL" },
    ],
    ejercicios: [{ id: EJ_ID, nombre: "Sentadilla", musculos_principales: ["Piernas"] }],
  };
}

const msg = (i: number, de: string, leido = true) => ({
  id: `00000000-0000-4000-8000-0000000${String(700 + i).padStart(5, "0")}`,
  conversacion_id: CONV_ID,
  remitente_id: de,
  contenido: `Mensaje ${i}`,
  leido,
  requiere_lectura_inicio: false,
  created_at: new Date(Date.UTC(2026, 11, 19, 10, i)).toISOString(),
});

/** Respuesta de un servidor con la migración: los bloques nuevos con datos de la sesión que se pidió. */
function respuestaCompleta(opciones: { consentimiento?: unknown; dolorFilas?: unknown[]; mensajes?: unknown[] } = {}) {
  return (args: any) => ({
    plan: bloquePlan(),
    sesiones: { version: "vs", recientes: [], enCurso: [] },
    racha: { version: "vr", diamantes: 0 },
    consentimiento: {
      version: "vc",
      vigente:
        opciones.consentimiento !== undefined
          ? opciones.consentimiento
          : { version: CONSENT_VERSION, acepta_tratamiento: true, acepta_datos_salud: true, aceptado_at: "2026-12-01T00:00:00Z", revocado_at: null },
    },
    dolor: { version: "vd", sesionId: args.p_versiones.dolorSesionId, filas: opciones.dolorFilas ?? [] },
    chat: {
      version: "vch",
      conversacion: { id: CONV_ID, alumno_id: ALUMNO_ID, responsable_id: COACH_ID, estado: "ABIERTA", created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-19T10:00:00Z" },
      mensajes: opciones.mensajes ?? [1, 2, 3, 4, 5].map((i) => msg(i, i % 2 ? COACH_ID : ALUMNO_ID)),
      noLeidos: 0,
    },
  });
}

/** Servidor sin la migración: solo los bloques de siempre (las claves nuevas se ignoran). */
const respuestaSinMigracion = () => ({
  plan: bloquePlan(),
  sesiones: { version: "vs", recientes: [], enCurso: [] },
  racha: { version: "vr", diamantes: 0 },
});

async function abrirEnFrio() {
  await activarYSincronizarAlAbrir();
  await vi.waitFor(() => expect(useAthleteStore.getState().planAlumno?.alumnos[0]?.id).toBe(ALUMNO_ID));
  await vi.waitFor(() => expect(useAthleteStore.getState().cargandoPlan).toBe(false));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.llamadas.length = 0;
  mocks.syncRespuesta = null;
  mocks.insertError = null;
  mocks.tableData = {};
  clientRef.current = buildClient();
  resetSyncAlumno();
  olvidarIdentidadAlumno();
  setStorageUser(ALUMNO_ID);
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  useClasesStore.setState(useClasesStore.getInitialState(), true);
  useChatStore.setState(useChatStore.getInitialState(), true);
  useAthleteStore.getState().resetSessionToDefaults();
  useAthleteStore.setState((s) => ({
    planAlumno: null,
    versionesSync: null,
    sesionesCompletadas: [],
    consentimientoDatos: null,
    consentimientoDatosCargado: false,
    consentimientoDatosPendiente: null,
    molestiasPendientesFueraDeSesion: [],
    cargarLogrosRacha: vi.fn(async () => {}),
    // Sesión preparada del día (vigente): la carga del plan la conserva con el mismo id.
    sessionStartedAt: Date.now(),
    currentSession: {
      ...s.currentSession,
      id: SESION_ID,
      studentId: ALUMNO_ID,
      dia_id: DIA_ID,
      fecha: new Date().toISOString().slice(0, 10),
      molestias: [],
    },
  }));
});

afterEach(() => {
  setStorageUser(null);
  olvidarIdentidadAlumno();
  vi.restoreAllMocks();
});

describe("GOZS-1652 (OPT-01) · arranque del alumno en 1 pedido", () => {
  it("GHERKIN 1 · sin escrituras pendientes, en frío sale 1 sync_alumno y ninguna lectura a consentimiento, dolor ni chat", async () => {
    mocks.syncRespuesta = respuestaCompleta();
    await abrirEnFrio();

    expect(syncs()).toHaveLength(1);
    expect(lecturasViejas()).toEqual([]);
    const pedido = syncs()[0]!.args as { p_versiones: Record<string, unknown> };
    expect(pedido.p_versiones).toMatchObject({
      consentimiento: null,
      consentimientoTexto: CONSENT_VERSION,
      dolor: null,
      dolorSesionId: SESION_ID,
      chat: null,
    });

    // Los tres bloques quedaron aplicados en sus stores.
    const athlete = useAthleteStore.getState();
    expect(athlete.consentimientoDatosCargado).toBe(true);
    expect(athlete.consentimientoDatos?.acepta_tratamiento).toBe(true);
    expect(athlete.versionesSync).toMatchObject({ usuario: ALUMNO_ID, consentimiento: "vc", dolor: "vd" });
    expect(useChatStore.getState().versionSyncChat).toEqual({ usuario: ALUMNO_ID, version: "vch" });
  });

  it("bloque dolor · las molestias del servidor de la sesión actual se aplican sin leer la tabla", async () => {
    mocks.syncRespuesta = respuestaCompleta({
      dolorFilas: [
        {
          id: "00000000-0000-4000-8000-00000000d1d1",
          sesion_id: SESION_ID,
          ejercicio_en_rutina_id: "er-1",
          ejercicio_id: EJ_ID,
          numero_serie: 2,
          zona_articular: "HOMBRO",
          eva: 9,
          sintomas_alarma: [],
          momento_aparicion: null,
          notas_alumno: null,
          created_at: "2026-12-19T09:00:00.000Z",
        },
      ],
    });
    await abrirEnFrio();

    const athlete = useAthleteStore.getState();
    expect(athlete.currentSession.id).toBe(SESION_ID);
    expect(athlete.currentSession.molestias?.map((m) => [m.zona, m.envio])).toEqual([["HOMBRO", "enviada"]]);
    expect(lecturasViejas()).toEqual([]);
  });

  it("bloque dolor · si la carga arma una sesión nueva en el teléfono, no lee molestias (no puede tener)", async () => {
    // Sesión de ayer, no vigente: la carga del plan la reemplaza por una con uuid nuevo.
    useAthleteStore.setState((s) => ({ sessionStartedAt: null, currentSession: { ...s.currentSession, fecha: "2026-01-01" } }));
    mocks.syncRespuesta = respuestaCompleta();
    await abrirEnFrio();

    expect(useAthleteStore.getState().currentSession.id).not.toBe(SESION_ID);
    expect(lecturasViejas()).toEqual([]);
    expect(useAthleteStore.getState().versionesSync?.dolor).toBeNull();
  });

  it("decisión de Gabriel · los últimos 5 mensajes quedan en el teléfono para leerlos sin señal", async () => {
    mocks.syncRespuesta = respuestaCompleta();
    await abrirEnFrio();

    const conv = useChatStore.getState().conversations[ALUMNO_ID]!;
    expect(conv.id).toBe(CONV_ID);
    expect(conv.mensajes.map((m) => m.contenido)).toEqual(["Mensaje 1", "Mensaje 2", "Mensaje 3", "Mensaje 4", "Mensaje 5"]);
    // Al abrir el chat con señal se baja la página completa.
    expect(conv.mensajesCargados).toBe(false);
    // Lo que se persiste es lo que se lee sin señal.
    const persistido = (useChatStore as any).persist.getOptions().partialize(useChatStore.getState());
    expect(persistido.conversations[ALUMNO_ID].mensajes).toHaveLength(5);
  });

  it("GHERKIN 4 · con un mensaje nuevo del entrenador, el indicador de no leídos aparece sin bajar la lista de mensajes", async () => {
    mocks.syncRespuesta = respuestaCompleta({
      mensajes: [msg(1, ALUMNO_ID), msg(2, COACH_ID, false)],
    });
    await abrirEnFrio();

    expect(useChatStore.getState().getUnreadStaffCount(ALUMNO_ID)).toBe(1);
    expect(lecturasViejas()).toEqual([]);
  });

  it("segunda apertura · manda las versiones guardadas y con sinCambios conserva lo que tiene", async () => {
    mocks.syncRespuesta = respuestaCompleta();
    await abrirEnFrio();
    resetSyncAlumno();
    mocks.llamadas.length = 0;
    mocks.syncRespuesta = () => ({
      plan: { version: "vp", sinCambios: true },
      sesiones: { version: "vs", sinCambios: true },
      racha: { version: "vr", sinCambios: true },
      consentimiento: { version: "vc", sinCambios: true },
      dolor: { version: "vd", sinCambios: true },
      chat: { version: "vch", sinCambios: true },
    });

    await useAthleteStore.getState().cargarPlanAlumno({ forzar: true });

    expect(syncs()[0]!.args).toMatchObject({ p_versiones: { consentimiento: "vc", dolor: "vd", chat: "vch" } });
    expect(lecturasViejas()).toEqual([]);
    expect(useAthleteStore.getState().consentimientoDatos?.acepta_tratamiento).toBe(true);
    expect(useChatStore.getState().conversations[ALUMNO_ID]!.mensajes).toHaveLength(5);
  });

  describe("escenario trampa", () => {
    function consentimientoAceptadoSinSenal() {
      const pendiente = {
        version: CONSENT_VERSION,
        acepta_tratamiento: true,
        acepta_datos_salud: true,
        aceptado_at: "2026-12-19T09:00:00.000Z",
        user_agent: "vitest",
      };
      useAthleteStore.setState({
        consentimientoDatosPendiente: pendiente,
        consentimientoDatos: { ...pendiente, revocado_at: null },
      });
    }

    it("GHERKIN 5 · el consentimiento aceptado sin señal se envía antes de sync_alumno y la puerta no vuelve", async () => {
      consentimientoAceptadoSinSenal();
      // El servidor responde con la fila recién insertada (el insert salió antes).
      mocks.syncRespuesta = respuestaCompleta();
      await abrirEnFrio();

      const orden = mocks.llamadas.filter((l) => l.tipo !== "from").map((l) => `${l.tipo}:${l.nombre}`);
      expect(orden.indexOf("insert:consentimientos_datos")).toBeGreaterThanOrEqual(0);
      expect(orden.indexOf("insert:consentimientos_datos")).toBeLessThan(orden.indexOf("rpc:sync_alumno"));
      expect(syncs()).toHaveLength(1);
      expect(lecturasViejas()).toEqual([]);
      const athlete = useAthleteStore.getState();
      expect(athlete.consentimientoDatosPendiente).toBeNull();
      expect(athlete.consentimientoDatos?.acepta_tratamiento).toBe(true);
    });

    it("si el insert falla por red, el bloque con vigente null no borra el consentimiento local", async () => {
      consentimientoAceptadoSinSenal();
      mocks.insertError = { message: "Failed to fetch" };
      mocks.syncRespuesta = respuestaCompleta({ consentimiento: null });
      await abrirEnFrio();

      const athlete = useAthleteStore.getState();
      expect(athlete.consentimientoDatosPendiente).not.toBeNull();
      expect(athlete.consentimientoDatos?.acepta_tratamiento).toBe(true);
      expect(athlete.consentimientoDatosCargado).toBe(true);
      expect(syncs()).toHaveLength(1);
      expect(lecturasViejas()).toEqual([]);
    });

    it("una molestia local pendiente no se pierde aunque el bloque dolor venga vacío", async () => {
      const molestia = {
        id: "00000000-0000-4000-8000-00000000d0d0",
        sesionId: SESION_ID,
        ejercicioEnRutinaId: "er-1",
        ejercicioId: EJ_ID,
        numeroSerie: 1,
        zona: "RODILLA" as const,
        eva: 9,
        sintomas: [],
        momento: null,
        notas: null,
        nivel: "alarma" as const,
        reportadaAt: "2026-12-19T09:00:00.000Z",
        envio: "pendiente" as const,
      };
      useAthleteStore.setState((s) => ({ currentSession: { ...s.currentSession, molestias: [molestia] } }));
      // El envío falla (queda pendiente): el bloque llega sin esa fila.
      clientRef.current.rpc.mockImplementation(async (nombre: string, args?: any) => {
        mocks.llamadas.push({ tipo: "rpc", nombre, args });
        if (nombre === "sync_alumno") return { data: respuestaCompleta()(args), error: null };
        return { data: null, error: { message: "Failed to fetch" } };
      });
      await abrirEnFrio();

      const rpcs = mocks.llamadas.filter((l) => l.tipo === "rpc").map((l) => l.nombre);
      expect(rpcs.indexOf("sync_alumno")).toBeGreaterThan(0); // el envío de la molestia salió antes
      const sesion = useAthleteStore.getState().currentSession;
      expect(sesion.molestias?.find((m) => m.id === molestia.id)?.envio).toBe("pendiente");
      expect(lecturasViejas()).toEqual([]);
    });
  });

  it("GHERKIN 6 · contra un servidor sin la migración usa las lecturas de siempre para los bloques que faltan", async () => {
    mocks.syncRespuesta = respuestaSinMigracion;
    mocks.tableData.conversaciones = [
      { id: CONV_ID, alumno_id: ALUMNO_ID, responsable_id: COACH_ID, estado: "ABIERTA", created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-19T10:00:00Z", mensajes: [msg(1, COACH_ID)], no_leidos: [] },
    ];
    await abrirEnFrio();
    await vi.waitFor(() => expect(useChatStore.getState().conversations[ALUMNO_ID]?.id).toBe(CONV_ID));

    expect(syncs()).toHaveLength(1);
    const tablas = lecturasViejas().map((l) => l.nombre).sort();
    expect(tablas).toEqual(["alumno_historial_dolor", "consentimientos_datos", "conversaciones"]);
    expect(useAthleteStore.getState().consentimientoDatosCargado).toBe(true);
  });
});
