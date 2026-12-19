import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * OPT-11 (e2) (GOZS-1646): con la red lenta, la validación en vivo (`GET /auth/v1/user`) puede volver
 * más de 2 s después de que terminó el `sync_alumno` del plan. `cargarClasesAlumno` ya no espera esa
 * validación para pedir: sale con el id local y se suma al pedido en curso. Resultado: 1 solo
 * `rpc/sync_alumno` al abrir Athlete.
 */

const A = "00000000-0000-4000-8000-00000000a646";
const OTRO = "00000000-0000-4000-8000-00000000b646";

const mocks = vi.hoisted(() => ({
  rpcs: [] as string[],
  usuarioValidado: "" as string,
  liberarGetUser: null as null | (() => void),
}));

function crearCliente() {
  return {
    auth: {
      // Validación en vivo lenta: vuelve recién cuando el test la libera.
      getUser: vi.fn(
        () =>
          new Promise((resolve) => {
            mocks.liberarGetUser = () => resolve({ data: { user: { id: mocks.usuarioValidado } }, error: null });
          }),
      ),
      getSession: vi.fn(async () => ({ data: { session: { user: { id: A } } }, error: null })),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe() {} } } })),
    },
    from() {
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
    rpc: vi.fn(async (nombre: string) => {
      mocks.rpcs.push(nombre);
      if (nombre === "sync_alumno") {
        return { data: null, error: { code: "PGRST202", message: "Could not find the function public.sync_alumno" } };
      }
      return { data: [{ usadas_semana: 0, limite_semanal: 2, racha_semanas: 0, asistencias: [] }], error: null };
    }),
    channel: vi.fn(() => ({ on() { return this; }, subscribe() { return this; } })),
    removeChannel: vi.fn(),
  };
}

const clienteRef = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/lib/supabase/client", () => ({
  supabase: new Proxy({}, { get: (_t, k) => clienteRef.current?.[k as string] }),
}));

import { olvidarIdentidadAlumno } from "@/lib/identidad-alumno";
import { resetSyncAlumno, sincronizarAlumno } from "@/lib/athlete/sync-alumno";
import { setStorageUser } from "@/lib/user-storage";
import { useClasesStore } from "@/store/use-clases-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

const flush = async () => {
  for (let i = 0; i < 80; i++) await Promise.resolve();
};
const syncs = () => mocks.rpcs.filter((n) => n === "sync_alumno").length;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  mocks.rpcs.length = 0;
  mocks.usuarioValidado = A;
  mocks.liberarGetUser = null;
  clienteRef.current = crearCliente();
  olvidarIdentidadAlumno();
  resetSyncAlumno();
  setStorageUser(A);
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  useClasesStore.setState(useClasesStore.getInitialState(), true);
});

afterEach(() => {
  vi.useRealTimers();
  setStorageUser(null);
  olvidarIdentidadAlumno();
});

describe("OPT-11 (e2) · un solo sync_alumno con la red lenta", () => {
  it("GIVEN la validación vuelve 3 s después del sync del plan THEN las clases no piden un segundo sync_alumno", async () => {
    // El plan (slice-plan) pide con el id local, sin esperar la validación.
    const delPlan = sincronizarAlumno(A);
    const clases = useClasesStore.getState().cargarClasesAlumno();
    await delPlan;
    await flush();
    vi.setSystemTime(Date.now() + 3_000);
    mocks.liberarGetUser?.();
    await clases;
    expect(syncs()).toBe(1);
  });

  it("GIVEN la validación devuelve otro usuario THEN no se usa el sync del id local", async () => {
    mocks.usuarioValidado = OTRO;
    const clases = useClasesStore.getState().cargarClasesAlumno();
    await flush();
    mocks.liberarGetUser?.();
    await clases;
    // El temprano (id local) y uno propio del usuario validado.
    expect(syncs()).toBe(2);
  });
});
