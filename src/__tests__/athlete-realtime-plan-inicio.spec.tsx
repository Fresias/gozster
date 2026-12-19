import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GOZS-1443 (T-13): el ciclo de vida del canal en `InicioMisDias`.
 *
 * Los specs corren en Node sin DOM (sin Testing Library), y `renderToStaticMarkup` no corre efectos.
 * Este spec renderiza el componente real, captura sus `useEffect` con sus cleanups y los ejecuta:
 * correrlos es montar, correr los cleanups es desmontar, y renderizar otra vez es volver a Inicio.
 */

const A = "00000000-0000-4000-8000-00000000a445";
const PLAN_ID = "00000000-0000-4000-8000-000000001445";
const DIA_ID = "00000000-0000-4000-8000-00000000d445";
const EJ_1 = "00000000-0000-4000-8000-00000000e445";
const ER_1 = "00000000-0000-4000-8000-00000000f445";

type Handler = (payload: unknown) => void;
type Canal = {
  nombre: string;
  suscripciones: { event: string; table: string; filter?: string }[];
  handlers: Handler[];
  estado: "joined" | "leaving" | "closed";
  api: unknown;
};

const efectos = vi.hoisted(() => ({
  capturados: [] as { fn: () => void | (() => void) }[],
}));

vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const useEffect = (fn: () => void | (() => void)) => {
    efectos.capturados.push({ fn });
  };
  return { ...real, default: { ...real, useEffect }, useEffect };
});

const mocks = vi.hoisted(() => ({
  pedidos: [] as { tipo: string; nombre: string }[],
  canales: [] as Canal[],
  respuestaSync: null as null | (() => { data: unknown; error: unknown }),
}));

function crearCliente() {
  const chain: any = new Proxy(
    {},
    {
      get: (_t, k) => {
        if (k === "then") return (ok: any, ko: any) => Promise.resolve({ data: [], error: null }).then(ok, ko);
        if (k === "maybeSingle" || k === "single") return async () => ({ data: null, error: null });
        return () => chain;
      },
    },
  );
  return {
    auth: {
      getUser: vi.fn(async () => ({ data: { user: { id: A } }, error: null })),
      getSession: vi.fn(async () => ({ data: { session: { user: { id: A } } }, error: null })),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe() {} } } })),
    },
    from(tabla: string) {
      mocks.pedidos.push({ tipo: "from", nombre: tabla });
      return chain;
    },
    rpc: vi.fn(async (nombre: string) => {
      mocks.pedidos.push({ tipo: "rpc", nombre });
      if (nombre === "sync_alumno" && mocks.respuestaSync) return mocks.respuestaSync();
      return { data: [], error: null };
    }),
    // Como realtime-js 2.x: deduplica por topic y un canal en `leaving` descarta bindings nuevos.
    channel: vi.fn((nombre: string) => {
      const existente = mocks.canales.find((c) => c.nombre === nombre && c.estado !== "closed");
      if (existente) return existente.api;
      const canal: Canal = { nombre, suscripciones: [], handlers: [], estado: "joined", api: null };
      mocks.canales.push(canal);
      const api: any = {
        __canal: canal,
        on(_t: string, filtro: Canal["suscripciones"][number], cb: Handler) {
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
    removeChannel: vi.fn((ch: { __canal?: Canal }) => {
      if (ch?.__canal) ch.__canal.estado = "leaving";
      return Promise.resolve("ok");
    }),
  };
}

const clienteRef = vi.hoisted(() => ({ current: null as any }));

vi.mock("@/lib/supabase/client", () => ({
  supabase: new Proxy({}, { get: (_t, k) => clienteRef.current?.[k as string] }),
}));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => clienteRef.current }));

vi.mock("@/store/use-athlete-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-athlete-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) => (sel ? sel(mod.useAthleteStore.getState()) : mod.useAthleteStore.getState()),
    mod.useAthleteStore,
  );
  return { ...mod, useAthleteStore: hook };
});
vi.mock("@/store/use-chat-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-chat-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) => (sel ? sel(mod.useChatStore.getState()) : mod.useChatStore.getState()),
    mod.useChatStore,
  );
  return { ...mod, useChatStore: hook };
});
vi.mock("@/store/use-clases-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-clases-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) => (sel ? sel(mod.useClasesStore.getState()) : mod.useClasesStore.getState()),
    mod.useClasesStore,
  );
  return { ...mod, useClasesStore: hook };
});

import { InicioMisDias } from "@/components/athlete/inicio-mis-dias";
import { useAthleteStore } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { setStorageUser } from "@/lib/user-storage";
import { olvidarIdentidadAlumno } from "@/lib/identidad-alumno";
import { resetSyncAlumno } from "@/lib/athlete/sync-alumno";
import { SENAL_PLAN_RETARDO_MS } from "@/lib/athlete/senal-plan";
import { CANAL_ALUMNO_GRACIA_MS, cerrarCanalesAlumno } from "@/lib/athlete/canales-realtime";

function plan(series: number) {
  return {
    alumnos: [{ id: A, nombre_completo: "Alumna", nivel_vista_alumno: "SIMPLE", onboarding_completado: true }],
    planes: [{ id: PLAN_ID, alumno_id: A, nombre: "Plan", estado: "ACTIVO" }],
    dias: [{ id: DIA_ID, plan_id: PLAN_ID, orden: 1, nombre: "Día 1" }],
    ejerciciosEnRutina: [
      { id: ER_1, dia_id: DIA_ID, ejercicio_id: EJ_1, orden: 1, series, repeticiones: "8", descanso_segundos: 90, rpe_objetivo: "8", es_superserie: false, grupo_superserie: null, tipo_serie: "NORMAL" },
    ],
    ejercicios: [{ id: EJ_1, nombre: "Sentadilla", musculos_principales: ["Piernas"] }],
  };
}

const respuesta = (version: string, series: number) => ({
  data: {
    plan: { version, ...plan(series) },
    sesiones: { version: "s1", recientes: [], enCurso: [] },
    racha: { version: "r1", sinCambios: true },
  },
  error: null,
});

let cleanups: (() => void)[] = [];

/** Monta Inicio: render real y ejecución de sus efectos (guardando los cleanups). */
function montar() {
  efectos.capturados.length = 0;
  renderToStaticMarkup(<InicioMisDias />);
  conNavegador(() => {
    for (const { fn } of efectos.capturados) {
      const cleanup = fn();
      if (typeof cleanup === "function") cleanups.push(cleanup);
    }
  });
}

/** Sale de Inicio: corre los cleanups de sus efectos. */
function desmontar() {
  conNavegador(() => {
    for (const c of cleanups.splice(0)) c();
  });
}

/**
 * Lo mínimo del navegador que usan los efectos de Inicio y sus hijos (visibilidad, foco, media
 * queries). Solo mientras corren los efectos: el render sigue siendo el de servidor.
 */
function conNavegador(correr: () => void) {
  const escucha = { addEventListener() {}, removeEventListener() {} };
  vi.stubGlobal("document", { ...escucha, visibilityState: "visible" });
  vi.stubGlobal("window", {
    ...escucha,
    matchMedia: () => ({ matches: false, ...escucha }),
    navigator: { standalone: false },
  });
  try {
    correr();
  } finally {
    vi.unstubAllGlobals();
  }
}

const canalesPlan = () => mocks.canales.filter((c) => c.nombre.startsWith(`plan-alumno-${A}-`));
const llamadasSync = () => mocks.pedidos.filter((p) => p.nombre === "sync_alumno").length;
const seriesER1 = () => useAthleteStore.getState().planAlumno?.ejerciciosEnRutina.find((e) => e.id === ER_1)?.series;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  mocks.pedidos.length = 0;
  mocks.canales.length = 0;
  mocks.respuestaSync = () => respuesta("p1", 3);
  clienteRef.current = crearCliente();
  cleanups = [];
  cerrarCanalesAlumno();
  olvidarIdentidadAlumno();
  resetSyncAlumno();
  setStorageUser(A);
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  useAthleteStore.getState().resetSessionToDefaults();
  useAthleteStore.setState({ planAlumno: plan(3) as any, versionesSync: null, sesionesCompletadas: [] });
});

afterEach(() => {
  desmontar();
  cerrarCanalesAlumno();
  vi.useRealTimers();
  setStorageUser(null);
  olvidarIdentidadAlumno();
});

describe("GOZS-1443 · InicioMisDias y el canal de la señal del plan", () => {
  it("abre el canal del alumno al montar y lo cierra al salir de Inicio, pasada la gracia (OPT-18)", async () => {
    montar();
    expect(canalesPlan()).toHaveLength(1);
    expect(canalesPlan()[0]!.suscripciones).toEqual([
      { event: "INSERT", schema: "public", table: "planes_entrenamiento", filter: `alumno_id=eq.${A}` },
      { event: "UPDATE", schema: "public", table: "planes_entrenamiento", filter: `alumno_id=eq.${A}` },
    ]);
    expect(canalesPlan()[0]!.estado).toBe("joined");

    desmontar();
    // OPT-18: el canal es de la sesión; sigue abierto durante la gracia por si el alumno vuelve.
    expect(canalesPlan()[0]!.estado).toBe("joined");
    await vi.advanceTimersByTimeAsync(CANAL_ALUMNO_GRACIA_MS);
    expect(canalesPlan()[0]!.estado).toBe("leaving");
  });

  it("OPT-18: montar y desmontar Inicio 3 veces crea 1 canal por tabla y no cierra ninguno", async () => {
    montar();
    desmontar();
    montar();
    desmontar();
    montar();
    await vi.runAllTimersAsync(); // el canal de clases se abre en idle (ADR-007 T07)
    await vi.dynamicImportSettled();
    await vi.runAllTimersAsync();
    expect(canalesPlan()).toHaveLength(1);
    expect(mocks.canales.filter((c) => c.nombre.startsWith(`clases-reservas-${A}-`))).toHaveLength(1);
    expect(clienteRef.current.channel).toHaveBeenCalledTimes(2);
    expect(clienteRef.current.removeChannel).not.toHaveBeenCalled();
  });

  it("GIVEN Inicio abierto WHEN llega la señal THEN el plan cambia sin recargar, con 1 sync_alumno", async () => {
    montar();
    await vi.runAllTimersAsync();
    expect(seriesER1()).toBe(3);
    mocks.pedidos.length = 0;
    mocks.respuestaSync = () => respuesta("p2", 5);

    const canal = canalesPlan()[0]!;
    canal.handlers.forEach((h) => h({ eventType: "UPDATE", new: { id: PLAN_ID, alumno_id: A }, old: {} }));
    await vi.advanceTimersByTimeAsync(SENAL_PLAN_RETARDO_MS);
    await vi.runAllTimersAsync();

    expect(llamadasSync()).toBe(1);
    expect(seriesER1()).toBe(5);
  });

  it("al volver a Inicio antes del ack del leave, el canal nuevo recibe la señal", async () => {
    montar();
    await vi.runAllTimersAsync();
    desmontar();
    // OPT-18: pasada la gracia el canal se cierra; el leave queda sin ack y el alumno vuelve enseguida.
    await vi.advanceTimersByTimeAsync(CANAL_ALUMNO_GRACIA_MS);
    montar();
    await vi.runAllTimersAsync();

    const [viejo, nuevo] = canalesPlan();
    expect(viejo!.estado).toBe("leaving");
    expect(nuevo?.estado).toBe("joined");
    expect(nuevo!.handlers).toHaveLength(2);

    mocks.pedidos.length = 0;
    mocks.respuestaSync = () => respuesta("p2", 5);
    nuevo!.handlers.forEach((h) => h({ eventType: "UPDATE", new: { id: PLAN_ID, alumno_id: A }, old: {} }));
    await vi.advanceTimersByTimeAsync(SENAL_PLAN_RETARDO_MS);
    await vi.runAllTimersAsync();
    expect(llamadasSync()).toBe(1);
    expect(seriesER1()).toBe(5);
  });
});
