/**
 * ADR-007 T07 (GOZS-1545) · Gherkin del alcance ampliado:
 *   GIVEN un coach con snapshot local de /studio WHEN recarga /studio
 *   THEN hay exactamente 1 rpc/sync_studio en background y 0 lecturas paralelas extra.
 *
 * Monta Inicio real (molestias, KPIs, estancados, «Clases de hoy») y las lecturas del armazón
 * (badges del chat y «también entrena») bajo `StudioLocalFirstProvider`, con snapshot en Cache API.
 * Cuenta TODAS las RPC y lecturas REST mientras `sync_studio` está en vuelo: si vuelve a salir una
 * lectura en paralelo con el arranque, este test falla.
 */
import * as React from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const COACH = "00000000-0000-4000-8000-00000000c0ac";

const red = vi.hoisted(() => {
  const pedidos: string[] = [];
  let resolverSync: ((v: { data: unknown; error: unknown }) => void) | null = null;
  const builder = (tabla: string) => {
    pedidos.push(`rest:${tabla}`);
    const b: any = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") {
            return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
              Promise.resolve({ data: [], error: null, count: 0 }).then(res, rej);
          }
          if (prop === "maybeSingle" || prop === "single") return async () => ({ data: null, error: null });
          return () => b;
        },
      },
    );
    return b;
  };
  const cliente = {
    from: (tabla: string) => builder(tabla),
    rpc: (nombre: string) => {
      pedidos.push(`rpc:${nombre}`);
      if (nombre === "sync_studio") {
        return new Promise((r) => {
          resolverSync = r;
        });
      }
      return Promise.resolve({ data: [], error: null });
    },
    auth: {
      getUser: async () => ({ data: { user: { id: "00000000-0000-4000-8000-00000000c0ac" } }, error: null }),
      getSession: async () => ({ data: { session: { user: { id: "00000000-0000-4000-8000-00000000c0ac" } } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
    channel: () => {
      const ch: any = { on: () => ch, subscribe: () => ch };
      return ch;
    },
    removeChannel: () => Promise.resolve(),
  };
  return { pedidos, cliente, resolverSync: (v: { data: unknown; error: unknown }) => resolverSync?.(v) };
});

vi.mock("@/lib/supabase/client", () => ({ supabase: red.cliente }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => red.cliente }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/session-scope", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/session-scope")>();
  return { ...actual, leerUsuarioIdDesdeCookieSupabase: vi.fn(() => "00000000-0000-4000-8000-00000000c0ac") };
});

import { render } from "@/test-utils/no-demo-literals";
import {
  correrIdlePendientes,
  desinstalarIdleManual,
  instalarIdleManual,
  precargarSupabaseDiferido,
} from "@/__tests__/helpers/supabase-diferido";
import { StudioLocalFirstProvider } from "@/components/coach/studio-local-first-provider";
import { InicioStudio } from "@/components/coach/studio-secciones";
import { ChatSincronizacion } from "@/components/coach/chat-sincronizacion";
import { useTambienEntrenaPropio } from "@/components/coach/use-tambien-entrena-propio";
import { reiniciarArranqueStudio } from "@/lib/arranque-studio";
import { guardarSnapshotStudio, type StudioSnapshotGuardado } from "@/lib/studio-snapshot-cache";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

(globalThis as any).React = React;

function crearCacheStorageMemoria() {
  const buckets = new Map<string, Map<string, Response>>();
  return {
    open: async (name: string) => {
      if (!buckets.has(name)) buckets.set(name, new Map());
      const map = buckets.get(name)!;
      return {
        match: async (k: string) => map.get(k)?.clone() ?? undefined,
        put: async (k: string, resp: Response) => {
          map.set(k, resp.clone());
        },
        delete: async (k: string) => map.delete(k),
        keys: async () => [...map.keys()].map((u) => new Request(`https://gozster.local${u}`)),
      };
    },
    delete: async (name: string) => buckets.delete(name),
    has: async (name: string) => buckets.has(name),
    keys: async () => [...buckets.keys()],
  } as unknown as CacheStorage;
}

const snapshot: StudioSnapshotGuardado = {
  esquema: 1,
  userId: COACH,
  guardadoEn: 1_700_000_000_000,
  versiones: { perfil: "vp-1", staff: "vs-1", planes_membresia: "vpm-1", directorio: "vd-1", catalogo: "vcat-1" },
  perfil: { user_id: COACH, rol: "ENTRENADOR", nombre_completo: "Coach Snapshot", acceso_financiero: true },
  staff: [{ id: COACH, nombre_completo: "Coach Snapshot" }],
  planes_membresia: [],
  contadores: { todos: 1, activos: 1, nuevos: 0, al_dia: 1, pendiente: 0, debe: 0, inactivos: 0, baja: 0 },
  directorio_p1: {
    filas: [
      {
        id: "11111111-1111-4111-8111-111111111101",
        nombre_completo: "Ana Snapshot",
        email: "ana@correo.test",
        rol: "ALUMNO",
        estado_membresia: "ACTIVA",
        estado_cuenta: "ACTIVO",
        profesor_asignado_id: COACH,
        cuota: "AL_DIA",
      },
    ],
    siguiente: null,
  },
} as unknown as StudioSnapshotGuardado;

/** Las lecturas que el armazón hace por su cuenta (badges del chat y «también entrena»). */
function LecturasDelArmazon() {
  useTambienEntrenaPropio();
  const [, setNoLeidos] = React.useState(0);
  return <ChatSincronizacion isChatOpen={false} isOnline onNoLeidos={setNoLeidos} />;
}

const vaciar = async () => {
  for (let v = 0; v < 3; v++) {
    await vi.dynamicImportSettled();
    for (let i = 0; i < 30; i++) await Promise.resolve();
  }
};

beforeAll(async () => {
  await precargarSupabaseDiferido();
  await import("@/components/coach/clases-hoy-atajos-chat");
});

beforeEach(async () => {
  (globalThis as unknown as { caches: CacheStorage }).caches = crearCacheStorageMemoria();
  await guardarSnapshotStudio(snapshot);
  instalarIdleManual();
  reiniciarArranqueStudio();
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  // El entorno de test no define `navigator.onLine`; el armazón solo sincroniza el chat con red.
  Object.defineProperty(globalThis.navigator, "onLine", { value: true, configurable: true });
  red.pedidos.length = 0;
});

afterEach(() => {
  reiniciarArranqueStudio();
  desinstalarIdleManual();
});

describe("GOZS-1545 · recarga de /studio con snapshot: un solo viaje en el arranque", () => {
  it("GIVEN snapshot local WHEN recarga /studio THEN la UI sale del snapshot y el único pedido en vuelo es sync_studio; lo demás sale después", async () => {
    const vista = render(
      <StudioLocalFirstProvider>
        <LecturasDelArmazon />
        <InicioStudio />
      </StudioLocalFirstProvider>,
    );

    await vi.waitFor(() => expect(vista.container.textContent).toContain("Ana Snapshot"));
    // Aunque el navegador quede ocioso varias veces, nada sale mientras sync_studio sigue en vuelo.
    await correrIdlePendientes();
    await vaciar();
    await correrIdlePendientes();
    expect(red.pedidos).toEqual(["rpc:sync_studio"]);

    // Termina el arranque: recién ahí, y en idle, salen las lecturas secundarias.
    red.resolverSync({ data: { sin_cambios: true, versiones: snapshot.versiones, bloques: {} }, error: null });
    await vaciar();
    expect(red.pedidos).toEqual(["rpc:sync_studio"]);
    await correrIdlePendientes();
    await vaciar();
    await correrIdlePendientes();
    await vaciar();

    const despues = red.pedidos.slice(1);
    expect(red.pedidos.filter((p) => p === "rpc:sync_studio")).toHaveLength(1);
    expect(despues).toEqual(
      expect.arrayContaining([
        "rest:v_dolor_activo",
        "rpc:obtener_kpis_negocio",
        "rpc:obtener_alumnos_estancados",
        "rest:clases",
        "rest:perfiles",
        "rpc:listar_conversaciones_resumen",
      ]),
    );
    vista.unmount();
  });
});
