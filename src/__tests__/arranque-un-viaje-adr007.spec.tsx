/**
 * ADR-007 T07 (GOZS-1545, alcance ampliado · desvío 1 de T06): el arranque de `/studio` hace un solo
 * viaje, `sync_studio`, en background. Las lecturas secundarias (acá, la real de estancados de Inicio)
 * esperan a que termine y salen después, en idle.
 *
 * Escenario trampa: sin la puerta de arranque, `obtener_alumnos_estancados` (y molestias, KPIs,
 * clases de hoy, badges del chat…) salía en paralelo con `sync_studio`: 7 pedidos por carga en Nano.
 */
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@/test-utils/no-demo-literals";

const mocks = vi.hoisted(() => {
  const rpcs: string[] = [];
  let resolverSync: ((v: { data: unknown; error: unknown }) => void) | null = null;
  const client = {
    auth: {
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
      getUser: vi.fn(async () => ({ data: { user: { id: "11111111-1111-4111-8111-111111111111" } }, error: null })),
      getSession: vi.fn(async () => ({ data: { session: null }, error: null })),
    },
    rpc: vi.fn((nombre: string) => {
      rpcs.push(nombre);
      if (nombre === "sync_studio") {
        return new Promise((r) => {
          resolverSync = r;
        });
      }
      return Promise.resolve({ data: [], error: null });
    }),
    from: vi.fn(() => {
      throw new Error("no se esperaban lecturas de tablas en el arranque");
    }),
  };
  return {
    client,
    rpcs,
    resolverSync: (v: { data: unknown; error: unknown }) => resolverSync?.(v),
  };
});

vi.mock("@/lib/supabase/client", () => ({ supabase: mocks.client }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => mocks.client }));
vi.mock("@/lib/session-scope", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/session-scope")>();
  return { ...actual, leerUsuarioIdDesdeCookieSupabase: vi.fn(() => "11111111-1111-4111-8111-111111111111") };
});

import { correrIdlePendientes, desinstalarIdleManual, instalarIdleManual, precargarSupabaseDiferido } from "@/__tests__/helpers/supabase-diferido";
import {
  abrirArranqueStudio,
  armarArranqueStudio,
  arranqueStudioEnCurso,
  despuesDelArranqueStudio,
  reiniciarArranqueStudio,
} from "@/lib/arranque-studio";
import { StudioLocalFirstProvider } from "@/components/coach/studio-local-first-provider";
import { useAlumnosEstancados } from "@/components/coach/use-alumnos-estancados";

const COACH = "11111111-1111-4111-8111-111111111111";

function InicioMinimo() {
  useAlumnosEstancados(COACH);
  return <p>inicio</p>;
}

const vaciar = async () => {
  await vi.dynamicImportSettled();
  for (let i = 0; i < 30; i++) await Promise.resolve();
};

beforeEach(async () => {
  await precargarSupabaseDiferido();
  instalarIdleManual();
  reiniciarArranqueStudio();
  mocks.rpcs.length = 0;
});

afterEach(() => {
  reiniciarArranqueStudio();
  desinstalarIdleManual();
  vi.useRealTimers();
});

describe("GOZS-1545 · un solo sync_studio en el arranque", () => {
  it("GIVEN una carga de /studio WHEN sync_studio sigue en vuelo THEN no sale ninguna otra lectura; al terminar, las secundarias salen en idle", async () => {
    const vista = render(
      <StudioLocalFirstProvider>
        <InicioMinimo />
      </StudioLocalFirstProvider>,
    );
    await vaciar();
    await correrIdlePendientes(); // aunque el navegador quede ocioso, la puerta sigue cerrada
    expect(mocks.rpcs).toEqual(["sync_studio"]);
    expect(arranqueStudioEnCurso()).toBe(true);

    mocks.resolverSync({ data: null, error: { message: "sin red" } }); // también abre ante error
    await vaciar();
    expect(arranqueStudioEnCurso()).toBe(false);
    expect(mocks.rpcs).toEqual(["sync_studio"]); // todavía no: esperan al idle

    await correrIdlePendientes();
    await vaciar();
    // GOZS-1565: sin `versiones.catalogo` (sync_studio falló), la precarga del catálogo en idle pide
    // la versión por RPC (`version_catalogo_ejercicios`); antes era una lectura de tabla con conteo.
    expect(mocks.rpcs).toEqual(["sync_studio", "obtener_alumnos_estancados", "version_catalogo_ejercicios"]);
    vista.unmount();
  });

  it("GIVEN la puerta abierta (otra ruta o vuelta a Inicio) THEN la lectura sale en el acto", () => {
    const tarea = vi.fn();
    despuesDelArranqueStudio(tarea);
    expect(tarea).toHaveBeenCalledTimes(1);
  });

  it("GIVEN la puerta cerrada WHEN se desmonta antes de abrir THEN la tarea cancelada no corre", async () => {
    armarArranqueStudio();
    const tarea = vi.fn();
    const cancelar = despuesDelArranqueStudio(tarea);
    cancelar();
    abrirArranqueStudio();
    await correrIdlePendientes();
    expect(tarea).not.toHaveBeenCalled();
  });

  it("GIVEN un sync_studio que nunca responde THEN el tope de seguridad abre la puerta", async () => {
    vi.useFakeTimers();
    armarArranqueStudio();
    const tarea = vi.fn();
    despuesDelArranqueStudio(tarea);
    await vi.advanceTimersByTimeAsync(7_999);
    expect(arranqueStudioEnCurso()).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    await correrIdlePendientes();
    expect(tarea).toHaveBeenCalledTimes(1);
  });
});
