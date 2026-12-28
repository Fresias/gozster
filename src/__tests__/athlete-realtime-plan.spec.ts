import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GOZS-1443 (T-13, ADR-006): Realtime como señal para resincronizar el plan.
 *
 * Un canal por alumno sobre `planes_entrenamiento` (INSERT y UPDATE) filtrado por su `alumno_id`. El
 * evento solo avisa: la ráfaga de un guardado se agrupa y dispara 1 `sync_alumno` sin reuso. Con una
 * sesión en curso el plan nuevo no se aplica encima: queda pendiente hasta que termina.
 */

const A = "00000000-0000-4000-8000-00000000a443";
const B = "00000000-0000-4000-8000-00000000b443";
const PLAN_ID = "00000000-0000-4000-8000-000000001443";
const PLAN_NUEVO = "00000000-0000-4000-8000-000000002443";
const DIA_ID = "00000000-0000-4000-8000-00000000d443";
const DIA_NUEVO = "00000000-0000-4000-8000-00000000d444";
const EJ_1 = "00000000-0000-4000-8000-00000000e441";
const EJ_2 = "00000000-0000-4000-8000-00000000e442";
const ER_1 = "00000000-0000-4000-8000-00000000f441";
const ER_2 = "00000000-0000-4000-8000-00000000f442";

type Pedido = { tipo: "rpc" | "from"; nombre: string; args?: unknown };
type Handler = (payload: unknown) => void;
type CanalMock = {
  nombre: string;
  suscripciones: { event: string; schema: string; table: string; filter?: string }[];
  handlers: Handler[];
  removido: boolean;
  /** Como realtime-js: `leaving` hasta que el servidor confirma el leave; recién ahí sale de la lista. */
  estado: "joined" | "leaving" | "closed";
  api: unknown;
};

const mocks = vi.hoisted(() => ({
  pedidos: [] as Pedido[],
  usuario: "" as string,
  respuestaSync: null as null | (() => { data: unknown; error: unknown }),
  canales: [] as CanalMock[],
  fetchPlanAlumno: vi.fn(),
  fetchSesionesRecientesAlumno: vi.fn(),
  fetchSesionEnCursoAlumno: vi.fn(),
}));

function crearCliente() {
  return {
    auth: {
      getUser: vi.fn(async () => ({ data: { user: { id: mocks.usuario } }, error: null })),
      getSession: vi.fn(async () => ({ data: { session: { user: { id: mocks.usuario } } }, error: null })),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe() {} } } })),
      signOut: vi.fn(async () => ({ error: null })),
    },
    from(tabla: string) {
      mocks.pedidos.push({ tipo: "from", nombre: tabla });
      const resultado = Promise.resolve({ data: [], error: null });
      const chain: any = new Proxy(
        {},
        {
          get: (_t, k) => {
            if (k === "then") return (ok: any, ko: any) => resultado.then(ok, ko);
            if (k === "maybeSingle" || k === "single") return async () => ({ data: null, error: null });
            return () => chain;
          },
        },
      );
      return chain;
    },
    rpc: vi.fn(async (nombre: string, args?: unknown) => {
      mocks.pedidos.push({ tipo: "rpc", nombre, args });
      if (nombre === "sync_alumno" && mocks.respuestaSync) return mocks.respuestaSync();
      return { data: [], error: null };
    }),
    channel: vi.fn((nombre: string) => {
      // realtime-js 2.x deduplica por topic: devuelve el canal existente aunque esté en `leaving`.
      const existente = mocks.canales.find((c) => c.nombre === nombre && c.estado !== "closed");
      if (existente) return existente.api;
      const canal: CanalMock = { nombre, suscripciones: [], handlers: [], removido: false, estado: "joined", api: null };
      mocks.canales.push(canal);
      const api: any = {
        __canal: canal,
        on(_tipo: string, filtro: CanalMock["suscripciones"][number], cb: Handler) {
          // Sobre un canal que se está yendo, los bindings nuevos se descartan y no hay join.
          if (canal.estado !== "joined") return api;
          canal.suscripciones.push(filtro);
          canal.handlers.push(cb);
          return api;
        },
        subscribe() {
          return api;
        },
      };
      canal.api = api;
      return api;
    }),
    removeChannel: vi.fn((ch: { __canal?: CanalMock }) => {
      if (ch?.__canal) {
        ch.__canal.removido = true;
        ch.__canal.estado = "leaving";
      }
      return Promise.resolve("ok");
    }),
  };
}

const clienteRef = vi.hoisted(() => ({ current: null as any }));

vi.mock("@/lib/supabase/client", () => ({
  supabase: new Proxy({}, { get: (_t, k) => clienteRef.current?.[k as string] }),
}));

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => clienteRef.current,
}));

vi.mock("@/services/sesion-alumno-service", async (orig) => ({
  ...(await orig<typeof import("@/services/sesion-alumno-service")>()),
  fetchSesionesRecientesAlumno: (...args: unknown[]) => mocks.fetchSesionesRecientesAlumno(...args),
  fetchSesionEnCursoAlumno: (...args: unknown[]) => mocks.fetchSesionEnCursoAlumno(...args),
}));

vi.mock("@/services/plan-alumno-service", async (orig) => {
  const real = await orig<typeof import("@/services/plan-alumno-service")>();
  return {
    ...real,
    fetchPlanAlumno: (...args: unknown[]) => mocks.fetchPlanAlumno(...args),
  };
});

import { olvidarIdentidadAlumno } from "@/lib/identidad-alumno";
import { setStorageUser } from "@/lib/user-storage";
import { useAthleteStore } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { resetSyncAlumno } from "@/lib/athlete/sync-alumno";
import { SENAL_PLAN_RETARDO_MS, cerrarSenalPlan, suscribirSenalPlan } from "@/lib/athlete/senal-plan";
import { cerrarSesion } from "@/lib/session-scope";

function plan(opts: { series?: number; planId?: string; diaId?: string } = {}) {
  const planId = opts.planId ?? PLAN_ID;
  const diaId = opts.diaId ?? DIA_ID;
  return {
    alumnos: [{ id: mocks.usuario, nombre_completo: "Alumna", nivel_vista_alumno: "SIMPLE", onboarding_completado: true }],
    planes: [{ id: planId, alumno_id: mocks.usuario, nombre: "Plan", estado: "ACTIVO" }],
    dias: [{ id: diaId, plan_id: planId, orden: 1, nombre: "Día 1" }],
    ejerciciosEnRutina: [
      { id: ER_1, dia_id: diaId, ejercicio_id: EJ_1, orden: 1, series: opts.series ?? 3, repeticiones: "8", descanso_segundos: 90, rpe_objetivo: "8", es_superserie: false, grupo_superserie: null, tipo_serie: "NORMAL" },
      { id: ER_2, dia_id: diaId, ejercicio_id: EJ_2, orden: 2, series: 3, repeticiones: "10", descanso_segundos: 90, rpe_objetivo: "8", es_superserie: false, grupo_superserie: null, tipo_serie: "NORMAL" },
    ],
    ejercicios: [
      { id: EJ_1, nombre: "Sentadilla", musculos_principales: ["Piernas"] },
      { id: EJ_2, nombre: "Press", musculos_principales: ["Pecho"] },
    ],
  };
}

const sinCambios = (v: string) => ({ version: v, sinCambios: true });
const respuesta = (bloquePlan: Record<string, unknown>) => ({
  data: { plan: bloquePlan, sesiones: { version: "s1", recientes: [], enCurso: [] }, racha: sinCambios("r1"), clases: sinCambios("c1") },
  error: null,
});

const llamadasSync = () => mocks.pedidos.filter((p) => p.tipo === "rpc" && p.nombre === "sync_alumno").length;
const seriesER1 = () => useAthleteStore.getState().planAlumno?.ejerciciosEnRutina.find((e) => e.id === ER_1)?.series;
/** Último canal de la señal abierto para el alumno (el topic lleva un sufijo por suscripción). */
const canalDe = (alumnoId: string) =>
  [...mocks.canales].reverse().find((c) => c.nombre.startsWith(`plan-alumno-${alumnoId}-`));
/** El servidor confirma los leave pendientes: esos canales se cierran y salen de la lista. */
const confirmarLeaves = () => mocks.canales.forEach((c) => c.estado === "leaving" && (c.estado = "closed"));

/** Emite un evento de Realtime en el canal (como lo haría el servidor con el filtro ya aplicado). */
function emitir(canal: CanalMock | undefined, evento: "INSERT" | "UPDATE", fila: Record<string, unknown>) {
  if (!canal) throw new Error("no hay canal");
  if (canal.estado !== "joined") return;
  canal.suscripciones.forEach((s, i) => {
    if (s.event === evento) canal.handlers[i]!({ eventType: evento, new: fila, old: {} });
  });
}

/** Abre Inicio con el plan v1 y su señal conectada al store, como lo hace `InicioMisDias`. */
async function abrirInicio() {
  mocks.respuestaSync = () => respuesta({ version: "p1", ...plan() });
  await useAthleteStore.getState().cargarPlanAlumno({ cooldownMs: 30_000 });
  return suscribirSenalPlan(A, () => void useAthleteStore.getState().atenderSenalPlan());
}

/** Vence la ventana de agrupado y espera a que termine la resincronización disparada. */
async function vencerRetardo() {
  await vi.advanceTimersByTimeAsync(SENAL_PLAN_RETARDO_MS);
  await vi.runAllTimersAsync();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.clearAllMocks();
  mocks.pedidos.length = 0;
  mocks.canales.length = 0;
  mocks.usuario = A;
  mocks.respuestaSync = null;
  mocks.fetchPlanAlumno.mockImplementation(async () => plan());
  mocks.fetchSesionesRecientesAlumno.mockResolvedValue([]);
  mocks.fetchSesionEnCursoAlumno.mockResolvedValue(null);
  clienteRef.current = crearCliente();
  olvidarIdentidadAlumno();
  resetSyncAlumno();
  setStorageUser(A);
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  useAthleteStore.getState().resetSessionToDefaults();
  useAthleteStore.setState({ planAlumno: null, sesionesCompletadas: [], fechasSesionesServidor: [], diamantesRacha: 0, versionesSync: null });
});

afterEach(() => {
  cerrarSenalPlan();
  vi.useRealTimers();
  setStorageUser(null);
  olvidarIdentidadAlumno();
});

describe("GOZS-1443 · el canal de la señal", () => {
  it("un solo canal por alumno: INSERT y UPDATE de planes_entrenamiento filtrados por su alumno_id", () => {
    const cerrar = suscribirSenalPlan(A, () => {});
    expect(mocks.canales).toHaveLength(1);
    expect(mocks.canales[0]!.nombre).toMatch(new RegExp(`^plan-alumno-${A}-\\d+$`));
    expect(canalDe(A)!.suscripciones).toEqual([
      { event: "INSERT", schema: "public", table: "planes_entrenamiento", filter: `alumno_id=eq.${A}` },
      { event: "UPDATE", schema: "public", table: "planes_entrenamiento", filter: `alumno_id=eq.${A}` },
    ]);
    // Ninguna tabla del árbol (días, ejercicios en rutina) tiene canal propio.
    expect(mocks.canales.flatMap((c) => c.suscripciones.map((s) => s.table))).not.toContain("dias_rutina");
    expect(mocks.canales.flatMap((c) => c.suscripciones.map((s) => s.table))).not.toContain("ejercicios_en_rutina");
    cerrar();
    expect(canalDe(A)!.removido).toBe(true);
  });

  it("una ráfaga de eventos de un mismo guardado produce un solo aviso", async () => {
    const aviso = vi.fn();
    suscribirSenalPlan(A, aviso);
    emitir(canalDe(A), "UPDATE", { id: PLAN_ID, alumno_id: A });
    emitir(canalDe(A), "INSERT", { id: PLAN_NUEVO, alumno_id: A });
    emitir(canalDe(A), "UPDATE", { id: PLAN_NUEVO, alumno_id: A });
    expect(aviso).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(SENAL_PLAN_RETARDO_MS);
    expect(aviso).toHaveBeenCalledTimes(1);
  });

  it("GIVEN el coach edita la rutina de otro alumno THEN el canal de este alumno no avisa", async () => {
    const aviso = vi.fn();
    suscribirSenalPlan(A, aviso);
    // El servidor filtra por alumno_id; si igual llegara una fila ajena, se descarta.
    emitir(canalDe(A), "UPDATE", { id: PLAN_NUEVO, alumno_id: B });
    await vi.advanceTimersByTimeAsync(SENAL_PLAN_RETARDO_MS * 2);
    expect(aviso).not.toHaveBeenCalled();
    expect(canalDe(B)).toBeUndefined();
  });

  it("salir de Inicio cierra el canal y un aviso pendiente ya no se dispara", async () => {
    const aviso = vi.fn();
    const cerrar = suscribirSenalPlan(A, aviso);
    emitir(canalDe(A), "UPDATE", { id: PLAN_ID, alumno_id: A });
    cerrar();
    await vi.advanceTimersByTimeAsync(SENAL_PLAN_RETARDO_MS * 2);
    expect(aviso).not.toHaveBeenCalled();
    expect(canalDe(A)!.removido).toBe(true);
  });

  it("volver a Inicio antes de que el servidor confirme el leave deja un canal nuevo que recibe la señal", async () => {
    const avisoViejo = vi.fn();
    const avisoNuevo = vi.fn();
    const cerrar = suscribirSenalPlan(A, avisoViejo);
    const viejo = canalDe(A)!;
    cerrar();
    expect(viejo.estado).toBe("leaving");
    // Remonta Inicio con el leave todavía sin ack (1 RTT, hasta 10 s con mala señal).
    suscribirSenalPlan(A, avisoNuevo);
    const nuevo = canalDe(A)!;
    expect(nuevo).not.toBe(viejo);
    expect(nuevo.suscripciones.map((s) => s.event)).toEqual(["INSERT", "UPDATE"]);
    confirmarLeaves();
    emitir(nuevo, "UPDATE", { id: PLAN_ID, alumno_id: A });
    await vi.advanceTimersByTimeAsync(SENAL_PLAN_RETARDO_MS);
    expect(avisoNuevo).toHaveBeenCalledTimes(1);
    expect(avisoViejo).not.toHaveBeenCalled();
  });

  it("cerrar sesión cierra el canal abierto", async () => {
    suscribirSenalPlan(A, () => {});
    await cerrarSesion();
    expect(canalDe(A)!.removido).toBe(true);
  });
});

describe("GOZS-1443 · la señal resincroniza el plan", () => {
  it("GIVEN Inicio abierto WHEN el coach guarda un cambio THEN el alumno lo ve sin recargar, con 1 llamada a sync_alumno", async () => {
    await abrirInicio();
    expect(seriesER1()).toBe(3);
    mocks.pedidos.length = 0;

    // Recién abierto (dentro del reuso de 2 s y del cooldown de 30 s): la señal pide de nuevo igual.
    mocks.respuestaSync = () => respuesta({ version: "p2", ...plan({ series: 5 }) });
    emitir(canalDe(A), "UPDATE", { id: PLAN_ID, alumno_id: A });
    emitir(canalDe(A), "UPDATE", { id: PLAN_ID, alumno_id: A });
    await vencerRetardo();

    expect(llamadasSync()).toBe(1);
    expect(seriesER1()).toBe(5);
    expect(useAthleteStore.getState().versionesSync?.plan).toBe("p2");
    // Manda la versión que tenía: el servidor devuelve solo el bloque que cambió.
    const args = mocks.pedidos.find((p) => p.nombre === "sync_alumno")?.args as { p_versiones?: { plan?: string } };
    expect(args?.p_versiones?.plan).toBe("p1");
  });

  it("GIVEN el alumno sin señal WHEN el coach edita THEN no hay errores, y al volver la señal la apertura siguiente trae el cambio", async () => {
    await abrirInicio();
    mocks.pedidos.length = 0;
    useOfflineQueueStore.setState({ isOnline: false });
    const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", { value: { onLine: false }, configurable: true });
    try {
      mocks.respuestaSync = () => respuesta({ version: "p2", ...plan({ series: 5 }) });
      emitir(canalDe(A), "UPDATE", { id: PLAN_ID, alumno_id: A });
      await expect(vencerRetardo()).resolves.toBeUndefined();
      expect(llamadasSync()).toBe(0);
      expect(useAthleteStore.getState().errorPlan).toBe(false);
      expect(seriesER1()).toBe(3);
    } finally {
      if (original) Object.defineProperty(globalThis, "navigator", original);
      else delete (globalThis as { navigator?: unknown }).navigator;
    }

    // Vuelve la señal: la apertura siguiente (T-12) trae el cambio.
    useOfflineQueueStore.setState({ isOnline: true });
    vi.setSystemTime(Date.now() + 120_000);
    await useAthleteStore.getState().cargarPlanAlumno({ cooldownMs: 30_000 });
    expect(seriesER1()).toBe(5);
  });
});

describe("GOZS-1443 · TRAMPA: sesión en curso", () => {
  it("GIVEN un entrenamiento en curso (series cargadas) WHEN llega la señal de que el coach cambió ese día THEN la sesión no se reinicia ni pierde series, y el cambio se aplica al terminar", async () => {
    await abrirInicio();
    const st = useAthleteStore.getState();
    st.empezarDia(DIA_ID);
    const sesion = useAthleteStore.getState().currentSession;
    const conSeries = {
      ...sesion,
      ejercicios: sesion.ejercicios.map((ej, i) =>
        i === 0
          ? { ...ej, series: ej.series.map((s, j) => (j < 2 ? { ...s, completada: true, peso_kg: 80 + j, reps_hechas: 8, completedAt: new Date().toISOString() } : s)) }
          : ej,
      ),
    };
    useAthleteStore.setState({ currentSession: conSeries, sessionStartedAt: Date.now() });
    // Vuelve a Inicio a mitad del entrenamiento (la sesión sigue EN_CURSO).
    useAthleteStore.getState().volverAlInicio();
    const antes = useAthleteStore.getState().currentSession;
    const seriesAntes = antes.ejercicios[0]!.series.map((s) => [s.completada, s.peso_kg]);
    expect(seriesAntes.filter(([c]) => c)).toHaveLength(2);
    mocks.pedidos.length = 0;

    // El coach guarda una versión nueva: el día de hoy cambia de id (otro plan, otro día): aplicado ahora, el
    // cierre de la EN_CURSO huérfana de Inicio terminaría la sesión.
    mocks.respuestaSync = () =>
      respuesta({ version: "p2", ...plan({ series: 5, planId: PLAN_NUEVO, diaId: DIA_NUEVO }) });
    emitir(canalDe(A), "UPDATE", { id: PLAN_ID, alumno_id: A });
    emitir(canalDe(A), "INSERT", { id: PLAN_NUEVO, alumno_id: A });
    await vencerRetardo();

    const durante = useAthleteStore.getState();
    expect(durante.currentSession.id).toBe(antes.id);
    expect(durante.currentSession.dia_id).toBe(DIA_ID);
    expect(durante.currentSession.ejercicios[0]!.series.map((s) => [s.completada, s.peso_kg])).toEqual(seriesAntes);
    expect(durante.sesionesCompletadas.some((s) => s.id === antes.id)).toBe(false);
    // El plan nuevo no se aplicó sobre la sesión abierta.
    expect(durante.planAlumno?.dias.map((d) => d.id)).toEqual([DIA_ID]);

    // Termina el entrenamiento y vuelve a Inicio: ahí se aplica el cambio, aun dentro del cooldown.
    useAthleteStore.getState().marcarDiaCompletado(DIA_ID, { omitirRecargaProgreso: true });
    expect(useAthleteStore.getState().sesionesCompletadas.some((s) => s.id === antes.id)).toBe(true);
    mocks.pedidos.length = 0;
    await useAthleteStore.getState().cargarPlanAlumno({ cooldownMs: 30_000 });
    expect(llamadasSync()).toBe(1);
    expect(useAthleteStore.getState().planAlumno?.dias.map((d) => d.id)).toEqual([DIA_NUEVO]);
    expect(seriesER1()).toBe(5);
  });
});
