import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Alumno · días y calendario (ADR-007): los días de entrenamiento llegan dentro del único pedido del
 * arranque (`rpc/sync_alumno`, bloque opcional `diasEntreno`). No hay un pedido propio ni una lectura
 * de respaldo a la tabla: un servidor sin la migración deja las cosas como estaban.
 */

const ALUMNO_ID = "00000000-0000-4000-8000-00000000a269";
const PLAN_ID = "00000000-0000-4000-8000-00000000b269";
const DIA_ID = "00000000-0000-4000-8000-00000000d269";
const EJ_ID = "00000000-0000-4000-8000-00000000e269";

type Llamada = { tipo: "from" | "rpc"; nombre: string; args?: unknown };

const mocks = vi.hoisted(() => ({
  llamadas: [] as Llamada[],
  syncRespuesta: null as null | ((args: any) => unknown),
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
      mocks.llamadas.push({ tipo: "from", nombre: tabla });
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
import { setStorageUser } from "@/lib/user-storage";
import { useAthleteStore } from "@/store/use-athlete-store";
import { useChatStore } from "@/store/use-chat-store";
import { useClasesStore } from "@/store/use-clases-store";
import { GUARDAR_DIAS_ENTRENO_ACTION, useDiasEntrenoStore } from "@/store/use-dias-entreno-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

const syncs = () => mocks.llamadas.filter((l) => l.tipo === "rpc" && l.nombre === "sync_alumno");
const versiones = (i: number) => (syncs()[i]!.args as { p_versiones: Record<string, unknown> }).p_versiones;
const lecturasDeLaTabla = () => mocks.llamadas.filter((l) => l.tipo === "from" && l.nombre === "alumno_dias_entreno");

const bloquesDeSiempre = () => ({
  plan: {
    version: "vp",
    alumnos: [{ id: ALUMNO_ID, nombre_completo: "Alumno de prueba", nivel_vista_alumno: "SIMPLE", onboarding_completado: true }],
    planes: [{ id: PLAN_ID, alumno_id: ALUMNO_ID, nombre: "Plan", estado: "ACTIVO" }],
    dias: [{ id: DIA_ID, plan_id: PLAN_ID, orden: 1, nombre: "Día 1" }],
    ejerciciosEnRutina: [
      { id: "er-1", dia_id: DIA_ID, ejercicio_id: EJ_ID, orden: 1, series: 3, repeticiones: "8", descanso_segundos: 90, rpe_objetivo: 8, es_superserie: false, grupo_superserie: null, tipo_serie: "NORMAL" },
    ],
    ejercicios: [{ id: EJ_ID, nombre: "Sentadilla", musculos_principales: ["Piernas"] }],
  },
  sesiones: { version: "vs", recientes: [], enCurso: [] },
  racha: { version: "vr", diamantes: 0 },
});

/** Servidor con la migración: responde el bloque solo si el cliente mandó la clave, y `sinCambios` si la versión coincide. */
const conDias = (elegidos: { dias: number[]; hora: string } | null, version = "vd1") => (args: any) => ({
  ...bloquesDeSiempre(),
  ...("diasEntreno" in args.p_versiones
    ? { diasEntreno: args.p_versiones.diasEntreno === version ? { version, sinCambios: true } : { version, elegidos } }
    : {}),
});

async function abrir() {
  useAthleteStore.setState({ planAlumno: null });
  resetSyncAlumno();
  await activarYSincronizarAlAbrir();
  await vi.waitFor(() => expect(useAthleteStore.getState().planAlumno?.alumnos[0]?.id).toBe(ALUMNO_ID));
  await vi.waitFor(() => expect(useAthleteStore.getState().cargandoPlan).toBe(false));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.llamadas.length = 0;
  mocks.syncRespuesta = null;
  clientRef.current = buildClient();
  resetSyncAlumno();
  olvidarIdentidadAlumno();
  setStorageUser(ALUMNO_ID);
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  useClasesStore.setState(useClasesStore.getInitialState(), true);
  useChatStore.setState(useChatStore.getInitialState(), true);
  useDiasEntrenoStore.setState(useDiasEntrenoStore.getInitialState(), true);
  useAthleteStore.getState().resetSessionToDefaults();
  useAthleteStore.setState({
    planAlumno: null,
    versionesSync: null,
    sesionesCompletadas: [],
    consentimientoDatos: null,
    consentimientoDatosCargado: true,
    consentimientoDatosPendiente: null,
    molestiasPendientesFueraDeSesion: [],
    cargarLogrosRacha: vi.fn(async () => {}),
  });
});

afterEach(() => {
  setStorageUser(null);
  olvidarIdentidadAlumno();
  vi.restoreAllMocks();
});

describe("días de entrenamiento · arranque del alumno en un viaje", () => {
  it("en frío sale 1 sync_alumno que pide el bloque diasEntreno, y ninguna lectura a la tabla", async () => {
    mocks.syncRespuesta = conDias({ dias: [1, 3, 5], hora: "19:00" });
    await abrir();

    expect(syncs()).toHaveLength(1);
    expect(versiones(0)).toHaveProperty("diasEntreno", null);
    expect(lecturasDeLaTabla()).toEqual([]);
    expect(useDiasEntrenoStore.getState()).toMatchObject({
      usuario: ALUMNO_ID,
      elegidos: { dias: [1, 3, 5], hora: "19:00" },
      confirmados: { dias: [1, 3, 5], hora: "19:00" },
      version: "vd1",
    });
  });

  it("la segunda apertura manda la versión guardada y, sin cambios, conserva lo que había", async () => {
    mocks.syncRespuesta = conDias({ dias: [2, 4], hora: "07:30" });
    await abrir();
    await abrir();

    expect(syncs()).toHaveLength(2);
    expect(versiones(1).diasEntreno).toBe("vd1");
    expect(useDiasEntrenoStore.getState()).toMatchObject({ elegidos: { dias: [2, 4], hora: "07:30" }, version: "vd1" });
    expect(lecturasDeLaTabla()).toEqual([]);
  });

  it("sin días elegidos el bloque llega con null y el alumno queda identificado (la entrada se puede mostrar)", async () => {
    mocks.syncRespuesta = conDias(null);
    await abrir();

    expect(useDiasEntrenoStore.getState()).toMatchObject({ usuario: ALUMNO_ID, elegidos: null, version: "vd1" });
  });

  it("un servidor sin la migración no manda el bloque: no hay lectura de respaldo y el store queda como estaba", async () => {
    mocks.syncRespuesta = () => bloquesDeSiempre();
    await abrir();

    expect(syncs()).toHaveLength(1);
    expect(lecturasDeLaTabla()).toEqual([]);
    expect(useDiasEntrenoStore.getState()).toMatchObject({ usuario: null, elegidos: null, version: null });
  });

  it("TRAMPA: con un guardado en la cola se pide el bloque entero y lo del servidor no pisa lo del teléfono", async () => {
    mocks.syncRespuesta = conDias({ dias: [1, 3, 5], hora: "19:00" });
    await abrir();
    // El alumno cambia sus días y el envío no sale (queda en la cola).
    useDiasEntrenoStore.setState({ elegidos: { dias: [6], hora: "10:00" }, version: null });
    useOfflineQueueStore.setState({
      pendingEvents: [
        { id: "ev-dias", action: GUARDAR_DIAS_ENTRENO_ACTION, payload: { alumnoId: ALUMNO_ID, dias: [6], hora: "10:00" }, createdAt: "2027-01-04T13:00:00.000Z" },
      ],
    });
    // La cola no se toca en este pedido: no hay destino real para el evento en este cliente de prueba.
    vi.spyOn(useOfflineQueueStore.getState(), "flushQueue").mockResolvedValue();
    await abrir();

    expect(versiones(1)).toHaveProperty("diasEntreno", null);
    expect(useDiasEntrenoStore.getState()).toMatchObject({ elegidos: { dias: [6], hora: "10:00" }, version: null });
  });

  it("en un teléfono compartido, el segundo alumno no manda la versión del primero", async () => {
    useDiasEntrenoStore.setState({
      usuario: "00000000-0000-4000-8000-00000000f269",
      elegidos: { dias: [7], hora: "09:00" },
      confirmados: { dias: [7], hora: "09:00" },
      version: "de-otro",
    });
    mocks.syncRespuesta = conDias(null, "vd-propia");
    await abrir();

    expect(versiones(0)).toHaveProperty("diasEntreno", null);
    expect(useDiasEntrenoStore.getState()).toMatchObject({ usuario: ALUMNO_ID, elegidos: null, version: "vd-propia" });
  });
});
