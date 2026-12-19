import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * OPT-18 (GOZS-1660): Realtime con alcance en Athlete.
 *
 * - Administrador de canales del alumno (`canales-realtime.ts`): conteo de referencias, gracia,
 *   cierre con la pestaña oculta y aislamiento por usuario.
 * - Store de clases: topic único por suscripción (escenario trampa), filtro `inicio=gte.` y ráfagas
 *   de `clases` aplicadas en un solo `set`.
 * - `AthleteShell`: perder y recuperar la conexión no cierra el canal del chat.
 *
 * El doble de Supabase imita realtime-js 2.x: deduplica por topic y un canal en `leaving` descarta
 * los `.on()` nuevos.
 */

const A = "00000000-0000-4000-8000-0000000a1660";
const B = "00000000-0000-4000-8000-0000000b1660";

type Handler = (payload: unknown) => void;
type Binding = { event: string; schema: string; table: string; filter?: string };
type Canal = { nombre: string; bindings: { cfg: Binding; cb: Handler }[]; estado: "joined" | "leaving"; api: any };

const red = vi.hoisted(() => ({ canales: [] as Canal[], removidos: [] as string[], log: [] as string[] }));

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
    from: () => chain,
    rpc: vi.fn(async () => ({ data: [], error: null })),
    channel: vi.fn((nombre: string) => {
      const existente = red.canales.find((c) => c.nombre === nombre);
      if (existente) return existente.api;
      const canal: Canal = { nombre, bindings: [], estado: "joined", api: null };
      red.canales.push(canal);
      red.log.push(`abre:${nombre}`);
      const api: any = {
        __canal: canal,
        on(_t: string, cfg: Binding, cb: Handler) {
          if (canal.estado === "joined") canal.bindings.push({ cfg, cb });
          return api;
        },
        subscribe: () => api,
      };
      canal.api = api;
      return api;
    }),
    removeChannel: vi.fn((ch: { __canal?: Canal }) => {
      if (ch?.__canal) {
        ch.__canal.estado = "leaving";
        red.removidos.push(ch.__canal.nombre);
        red.log.push(`cierra:${ch.__canal.nombre}`);
      }
      return Promise.resolve("ok");
    }),
  };
}

const clienteRef = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/lib/supabase/client", () => ({
  supabase: new Proxy({}, { get: (_t, k) => clienteRef.current?.[k as string] }),
}));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => clienteRef.current }));

// Efectos con dependencias: el render es el de servidor (sin efectos); este registro guarda los
// `useEffect` de cada render para correrlos como React (montar, re-render si cambian deps, desmontar).
const efectos = vi.hoisted(() => ({ activo: false, render: [] as { fn: () => void | (() => void); deps?: unknown[] }[] }));
vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const useEffect = (fn: () => void | (() => void), deps?: unknown[]) => {
    if (efectos.activo) efectos.render.push({ fn, deps });
  };
  return { ...real, default: { ...real, useEffect }, useEffect };
});
vi.mock("next/navigation", () => ({
  usePathname: () => "/athlete",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
for (const [ruta, nombre] of [
  ["@/store/use-athlete-store", "useAthleteStore"],
  ["@/store/use-offline-queue", "useOfflineQueueStore"],
  ["@/store/use-chat-store", "useChatStore"],
] as const) {
  vi.doMock(ruta, async (importOriginal) => {
    const mod = (await importOriginal()) as Record<string, any>;
    const store = mod[nombre];
    const hook = Object.assign((sel?: (s: any) => unknown) => (sel ? sel(store.getState()) : store.getState()), store);
    return { ...mod, [nombre]: hook };
  });
}

import {
  abrirRealtimeDiferido,
  desinstalarIdleManual,
  instalarIdleManual,
  precargarSupabaseDiferido,
} from "@/__tests__/helpers/supabase-diferido";
import {
  CANAL_ALUMNO_GRACIA_MS,
  CANAL_ALUMNO_OCULTO_MS,
  cerrarCanalesAlumno,
  usarCanalAlumno,
} from "@/lib/athlete/canales-realtime";
import { cancelarRealtimeDiferido } from "@/lib/realtime-lazy";
import { rangoClasesAlumno } from "@/lib/clases";
import { CLASES_REALTIME_AGRUPAR_MS, resetCachesClasesStore, useClasesStore } from "@/store/use-clases-store";

const canalesDe = (prefijo: string) => red.canales.filter((c) => c.nombre.startsWith(prefijo));
const handlersDe = (canal: Canal, tabla: string) => canal.bindings.filter((b) => b.cfg.table === tabla);

beforeAll(async () => {
  clienteRef.current = crearCliente();
  await precargarSupabaseDiferido();
});

beforeEach(() => {
  red.canales.length = 0;
  red.removidos.length = 0;
  red.log.length = 0;
  clienteRef.current = crearCliente();
  instalarIdleManual();
  cerrarCanalesAlumno();
  resetCachesClasesStore();
  useClasesStore.setState({ clases: [], misReservas: [], agendaReservas: [], testAhora: null });
});

afterEach(() => {
  cerrarCanalesAlumno();
  desinstalarIdleManual();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("OPT-18 · administrador de canales del alumno", () => {
  it("GIVEN un canal pedido 3 veces (volver a Inicio) THEN se abre 1 vez y no se cierra hasta pasar la gracia", () => {
    vi.useFakeTimers();
    const abrir = vi.fn(() => vi.fn());
    for (let i = 0; i < 3; i++) usarCanalAlumno(A, "clases", abrir)();
    expect(abrir).toHaveBeenCalledTimes(1);
    const cerrar = abrir.mock.results[0]!.value as ReturnType<typeof vi.fn>;
    vi.advanceTimersByTime(CANAL_ALUMNO_GRACIA_MS - 1);
    expect(cerrar).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(cerrar).toHaveBeenCalledTimes(1);
  });

  it("GIVEN el alumno 1 con canales abiertos WHEN inicia el alumno 2 THEN se cierran todos los del 1 antes de abrir los del 2", () => {
    const log: string[] = [];
    const abrirPara = (quien: string, tema: string) => () => {
      log.push(`abre:${quien}:${tema}`);
      return () => log.push(`cierra:${quien}:${tema}`);
    };
    usarCanalAlumno(A, "clases", abrirPara("A", "clases"));
    usarCanalAlumno(A, "plan", abrirPara("A", "plan"));
    usarCanalAlumno(A, "chat", abrirPara("A", "chat"));
    usarCanalAlumno(B, "clases", abrirPara("B", "clases"));
    expect(log).toEqual([
      "abre:A:clases",
      "abre:A:plan",
      "abre:A:chat",
      "cierra:A:clases",
      "cierra:A:plan",
      "cierra:A:chat",
      "abre:B:clases",
    ]);
  });

  it("GIVEN canales abiertos WHEN se cierra la sesión (cancelarRealtimeDiferido) THEN se cierran todos", () => {
    const cerrar = vi.fn();
    usarCanalAlumno(A, "plan", () => cerrar);
    usarCanalAlumno(A, "chat", () => cerrar);
    cancelarRealtimeDiferido();
    expect(cerrar).toHaveBeenCalledTimes(2);
  });

  it("GIVEN la pestaña oculta más de 5 min THEN cierra los canales y al volver los reabre con reapertura", () => {
    vi.useFakeTimers();
    const oyentes: Array<() => void> = [];
    const doc = {
      visibilityState: "visible",
      addEventListener: (_t: string, cb: () => void) => oyentes.push(cb),
      removeEventListener() {},
    };
    vi.stubGlobal("document", doc);
    const cerrar = vi.fn();
    const abrir = vi.fn((_reapertura: boolean) => cerrar);
    usarCanalAlumno(A, "chat", abrir);
    expect(abrir).toHaveBeenLastCalledWith(false);

    doc.visibilityState = "hidden";
    oyentes.forEach((cb) => cb());
    vi.advanceTimersByTime(CANAL_ALUMNO_OCULTO_MS - 1);
    expect(cerrar).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(cerrar).toHaveBeenCalledTimes(1);

    doc.visibilityState = "visible";
    oyentes.forEach((cb) => cb());
    expect(abrir).toHaveBeenCalledTimes(2);
    expect(abrir).toHaveBeenLastCalledWith(true);
  });

  it("GIVEN la pestaña oculta menos de 5 min THEN el canal sigue abierto", () => {
    vi.useFakeTimers();
    const oyentes: Array<() => void> = [];
    const doc = { visibilityState: "visible", addEventListener: (_t: string, cb: () => void) => oyentes.push(cb), removeEventListener() {} };
    vi.stubGlobal("document", doc);
    const cerrar = vi.fn();
    const abrir = vi.fn(() => cerrar);
    usarCanalAlumno(A, "plan", abrir);
    doc.visibilityState = "hidden";
    oyentes.forEach((cb) => cb());
    vi.advanceTimersByTime(CANAL_ALUMNO_OCULTO_MS / 2);
    doc.visibilityState = "visible";
    oyentes.forEach((cb) => cb());
    vi.advanceTimersByTime(CANAL_ALUMNO_OCULTO_MS);
    expect(cerrar).not.toHaveBeenCalled();
    expect(abrir).toHaveBeenCalledTimes(1);
  });
});

describe("OPT-18 · canal de clases del alumno", () => {
  it("escenario trampa: cerrar y reabrir en el mismo tick entrega el evento siguiente", async () => {
    const off = useClasesStore.getState().subscribeToRealtime(A);
    await abrirRealtimeDiferido();
    off(); // el leave queda sin ack: el canal viejo está en `leaving`
    useClasesStore.getState().subscribeToRealtime(A);
    await abrirRealtimeDiferido();

    const canales = canalesDe(`clases-reservas-${A}`);
    expect(canales).toHaveLength(2);
    const nuevo = canales[1]!;
    expect(nuevo.estado).toBe("joined");
    const reservas = handlersDe(nuevo, "reservas");
    expect(reservas).toHaveLength(1);

    useClasesStore.setState({ clases: [{ id: "c-1", inicio: "2026-12-20T12:00:00Z" } as any] });
    reservas[0]!.cb({
      eventType: "INSERT",
      new: { id: "r-1", clase_id: "c-1", alumno_id: A, estado: "CONFIRMADA" },
      old: {},
    });
    expect(useClasesStore.getState().misReservas.map((r) => r.id)).toEqual(["r-1"]);
  });

  it("filtra altas y cambios de clases desde el inicio del rango del alumno; las bajas van sin filtro", async () => {
    const ahora = "2026-12-19T15:00:00.000Z";
    useClasesStore.setState({ testAhora: ahora });
    const off = useClasesStore.getState().subscribeToRealtime(A);
    await abrirRealtimeDiferido();
    const desde = rangoClasesAlumno(new Date(ahora)).desde.toISOString().replace(/\.\d{3}Z$/, "Z");
    const canal = canalesDe(`clases-reservas-${A}`)[0]!;
    expect(handlersDe(canal, "clases").map((b) => b.cfg)).toEqual([
      { event: "INSERT", schema: "public", table: "clases", filter: `inicio=gte.${desde}` },
      { event: "UPDATE", schema: "public", table: "clases", filter: `inicio=gte.${desde}` },
      { event: "DELETE", schema: "public", table: "clases" },
    ]);
    off();
  });

  it("GIVEN Inicio abierto WHEN llegan 100 INSERT de clases en 200 ms THEN el estado se actualiza 1 vez con las 100", async () => {
    const off = useClasesStore.getState().subscribeToRealtime(A);
    await abrirRealtimeDiferido();
    const insert = handlersDe(canalesDe(`clases-reservas-${A}`)[0]!, "clases").find((b) => b.cfg.event === "INSERT")!;

    vi.useFakeTimers();
    let actualizaciones = 0;
    const dejar = useClasesStore.subscribe((s, prev) => {
      if (s.clases !== prev.clases) actualizaciones += 1;
    });
    for (let i = 0; i < 100; i++) {
      insert.cb({ eventType: "INSERT", new: { id: `c-${i}`, inicio: "2026-12-22T12:00:00Z", duracion_minutos: 60 }, old: {} });
      if (i % 10 === 9) vi.advanceTimersByTime(20);
    }
    expect(actualizaciones).toBe(0);
    vi.advanceTimersByTime(CLASES_REALTIME_AGRUPAR_MS);
    expect(actualizaciones).toBe(1);
    expect(useClasesStore.getState().clases).toHaveLength(100);

    // Una baja y un cambio de la misma ráfaga se aplican juntos, también en una sola actualización.
    insert.cb({ eventType: "UPDATE", new: { id: "c-1", inicio: "2026-12-23T12:00:00Z", duracion_minutos: 60 }, old: {} });
    const baja = handlersDe(canalesDe(`clases-reservas-${A}`)[0]!, "clases").find((b) => b.cfg.event === "DELETE")!;
    baja.cb({ eventType: "DELETE", new: {}, old: { id: "c-2" } });
    vi.advanceTimersByTime(CLASES_REALTIME_AGRUPAR_MS);
    expect(actualizaciones).toBe(2);
    const clases = useClasesStore.getState().clases;
    expect(clases).toHaveLength(99);
    expect(clases.find((c) => c.id === "c-1")?.inicio).toBe("2026-12-23T12:00:00Z");
    dejar();
    off();
  });

  it("desuscribirse descarta la ráfaga pendiente", async () => {
    const off = useClasesStore.getState().subscribeToRealtime(A);
    await abrirRealtimeDiferido();
    const insert = handlersDe(canalesDe(`clases-reservas-${A}`)[0]!, "clases").find((b) => b.cfg.event === "INSERT")!;
    vi.useFakeTimers();
    insert.cb({ eventType: "INSERT", new: { id: "c-x", inicio: "2026-12-22T12:00:00Z" }, old: {} });
    off();
    vi.advanceTimersByTime(CLASES_REALTIME_AGRUPAR_MS);
    expect(useClasesStore.getState().clases).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// AthleteShell: efectos reales con dependencias (montar, re-render con otro `isOnline`, desmontar).
// ---------------------------------------------------------------------------------------------

type Montado = { fn: () => void | (() => void); deps?: unknown[]; cleanup?: void | (() => void) };

function conNavegador(correr: () => void) {
  const escucha = { addEventListener() {}, removeEventListener() {} };
  const nodo = () => ({
    ...escucha,
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    style: { setProperty() {}, removeProperty() {} },
    setAttribute() {},
    removeAttribute() {},
    getAttribute: () => null,
    dataset: {},
  });
  vi.stubGlobal("document", {
    ...escucha,
    visibilityState: "visible",
    documentElement: nodo(),
    body: nodo(),
    querySelector: () => null,
    querySelectorAll: () => [],
  });
  vi.stubGlobal("window", {
    ...escucha,
    matchMedia: () => ({ matches: false, ...escucha }),
    navigator: { standalone: false, onLine: true },
    setTimeout,
    clearTimeout,
  });
  try {
    correr();
  } finally {
    vi.unstubAllGlobals();
  }
}

function renderConEfectos(elemento: () => React.ReactElement) {
  let montados: Montado[] = [];
  const render = () => {
    efectos.render.length = 0;
    efectos.activo = true;
    try {
      renderToStaticMarkup(elemento());
    } finally {
      efectos.activo = false;
    }
    const nuevos = [...efectos.render];
    conNavegador(() => {
      montados = nuevos.map((ef, i) => {
        const previo = montados[i];
        const cambio =
          !previo || !ef.deps || !previo.deps || ef.deps.length !== previo.deps.length || ef.deps.some((d, j) => !Object.is(d, previo.deps![j]));
        if (!cambio) return { ...ef, cleanup: previo.cleanup };
        if (typeof previo?.cleanup === "function") previo.cleanup();
        return { ...ef, cleanup: ef.fn() };
      });
    });
  };
  render();
  return {
    rerender: render,
    desmontar: () =>
      conNavegador(() => {
        for (const m of montados) if (typeof m.cleanup === "function") m.cleanup();
        montados = [];
      }),
  };
}

describe("OPT-18 · AthleteShell y el canal del chat", () => {
  it("GIVEN el canal de chat abierto WHEN isOnline pasa a false y vuelve a true THEN no se cierra y syncWithSupabase corre 1 vez al volver", async () => {
    const { AthleteShell } = await import("@/components/athlete/athlete-shell");
    const { useChatStore } = await import("@/store/use-chat-store");
    const { useOfflineQueueStore } = await import("@/store/use-offline-queue");
    const { setStorageUser } = await import("@/lib/user-storage");
    setStorageUser(A);

    const cerrarChat = vi.fn();
    const subscribe = vi.spyOn(useChatStore.getState(), "subscribeToRealtime").mockImplementation(() => cerrarChat);
    const sync = vi.spyOn(useChatStore.getState(), "syncWithSupabase").mockResolvedValue(undefined);
    const syncDeA = () => sync.mock.calls.filter(([id]) => id === A).length;

    useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [] });
    const shell = renderConEfectos(() => <AthleteShell>{null}</AthleteShell>);
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(subscribe).toHaveBeenCalledWith(A);
    // OPT-01 (GOZS-1652): en el montaje el chat llega en el bloque `chat` de sync_alumno, no se relee.
    expect(syncDeA()).toBe(0);

    useOfflineQueueStore.setState({ isOnline: false });
    shell.rerender();
    expect(syncDeA()).toBe(0);
    useOfflineQueueStore.setState({ isOnline: true });
    shell.rerender();

    expect(cerrarChat).not.toHaveBeenCalled();
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(syncDeA()).toBe(1); // 1 al recuperar la conexión

    shell.desmontar();
    setStorageUser(null);
  });
});

// GOZS-1666 (nota de QA en #1183): la resincronización concreta de cada tema al reabrir tras la pestaña
// oculta no tenía test. Se monta el Shell (chat) e Inicio (clases y plan) con sus efectos reales.
describe("OPT-18 · reabrir tras la pestaña oculta resincroniza cada tema una vez", () => {
  it("GIVEN chat, clases y plan abiertos WHEN la pestaña queda oculta más de 5 min y vuelve THEN corre syncWithSupabase, cargarClasesAlumno({ forzar }) y atenderSenalPlan 1 vez cada uno", async () => {
    const { AthleteShell } = await import("@/components/athlete/athlete-shell");
    const { InicioMisDias } = await import("@/components/athlete/inicio-mis-dias");
    const { useChatStore } = await import("@/store/use-chat-store");
    const { useAthleteStore } = await import("@/store/use-athlete-store");
    const { useOfflineQueueStore } = await import("@/store/use-offline-queue");
    const { setStorageUser } = await import("@/lib/user-storage");
    setStorageUser(A);

    vi.spyOn(useChatStore.getState(), "subscribeToRealtime").mockImplementation(() => () => {});
    const syncChat = vi.spyOn(useChatStore.getState(), "syncWithSupabase").mockResolvedValue(undefined);
    const cargarClases = vi.spyOn(useClasesStore.getState(), "cargarClasesAlumno").mockResolvedValue(undefined as never);
    vi.spyOn(useClasesStore.getState(), "subscribeToRealtime").mockImplementation(() => () => {});
    const senalPlan = vi.spyOn(useAthleteStore.getState(), "atenderSenalPlan").mockResolvedValue(undefined as never);
    useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [] });

    const shell = renderConEfectos(() => <AthleteShell>{null}</AthleteShell>);
    const inicio = renderConEfectos(() => <InicioMisDias />);
    const contar = () => ({
      chat: syncChat.mock.calls.filter(([id]) => id === A).length,
      clases: cargarClases.mock.calls.filter(([o]) => (o as { forzar?: boolean } | undefined)?.forzar === true).length,
      plan: senalPlan.mock.calls.length,
    });
    const antes = contar();

    // El administrador vigila el `document` vigente: se lo cambia por uno que deja disparar la visibilidad.
    vi.useFakeTimers();
    const oyentes: Array<() => void> = [];
    const doc = { visibilityState: "visible", addEventListener: (_t: string, cb: () => void) => oyentes.push(cb), removeEventListener() {} };
    vi.stubGlobal("document", doc);
    // Enganchar el oyente con un pedido extra reemplaza el `abrir` del chat; un segundo Shell lo vuelve a poner
    // (`conNavegador` deshace los stubs al terminar, por eso se vuelve a instalar el documento).
    usarCanalAlumno(A, "chat", () => () => {})();
    const shell2 = renderConEfectos(() => <AthleteShell>{null}</AthleteShell>);
    vi.stubGlobal("document", doc);

    doc.visibilityState = "hidden";
    oyentes.forEach((cb) => cb());
    vi.advanceTimersByTime(CANAL_ALUMNO_OCULTO_MS);
    expect(contar()).toEqual(antes); // cerrar no resincroniza

    doc.visibilityState = "visible";
    oyentes.forEach((cb) => cb());
    const despues = contar();
    expect({ chat: despues.chat - antes.chat, clases: despues.clases - antes.clases, plan: despues.plan - antes.plan }).toEqual({
      chat: 1,
      clases: 1,
      plan: 1,
    });

    vi.useRealTimers();
    shell2.desmontar();
    shell.desmontar();
    inicio.desmontar();
    setStorageUser(null);
  });
});
