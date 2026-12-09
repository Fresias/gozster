import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1256: en la primera carga de Inicio, v_dolor_activo y la RPC obtener_kpis_negocio se pedían
// 2 veces con la misma URL y el mismo cuerpo: los efectos dependían de `store.isLiveDatabase`, que
// pasa de false a true al hidratar el store con el dataset del servidor. Se cuentan las peticiones
// del navegador montando CoachStudioView (con efectos) contra un cliente falso.

const red = vi.hoisted(() => ({ from: [] as string[], rpc: [] as Array<{ nombre: string; args: unknown }> }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));

function crearCliente() {
  const builder = (): any => {
    const b: any = { then: (ok: any, ko: any) => Promise.resolve({ data: [], error: null }).then(ok, ko) };
    for (const m of ["select", "eq", "in", "or", "order", "gte", "lte", "lt", "gt", "limit", "maybeSingle", "single"]) {
      b[m] = () => b;
    }
    return b;
  };
  return {
    auth: { getUser: async () => ({ data: { user: { id: "coach-1256" } }, error: null }) },
    from: (tabla: string) => {
      red.from.push(tabla);
      return builder();
    },
    rpc: async (nombre: string, args: unknown) => {
      red.rpc.push({ nombre, args });
      if (nombre === "obtener_kpis_negocio") {
        return { data: [{ alumnos_activos: 0, ingresos: null }], error: null };
      }
      return { data: [], error: null };
    },
    channel: () => ({ on() { return this; }, subscribe() { return this; } }),
    removeChannel: async () => "ok",
  };
}

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => crearCliente(),
  SUPABASE_URL: "http://localhost",
  SUPABASE_ANON_KEY: "x",
}));
vi.mock("@/lib/supabase/client", () => ({ supabase: crearCliente() }));

import { CoachStudioView } from "@/components/coach/coach-studio-view";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { render } from "@/test-utils/no-demo-literals";

const dataset: LiveSupabaseDataset = {
  alumnos: [],
  planes: [],
  dias: [],
  ejerciciosEnRutina: [],
  ejercicios: [],
  currentUserId: "coach-1256",
  currentUserRol: "ENTRENADOR",
};

const esperar = (ms = 20) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  red.from = [];
  red.rpc = [];
  // Primera carga en frío: el store todavía no está hidratado.
  useCoachStudioStore.setState({ isLiveDatabase: false });
});

afterEach(() => vi.restoreAllMocks());

describe("GOZS-1256: Inicio pide v_dolor_activo y obtener_kpis_negocio 1 vez por carga", () => {
  it("GIVEN un coach con sesión WHEN abre /studio en frío THEN cada una se pide 1 sola vez", async () => {
    const { unmount } = render(
      <CoachStudioView initialDataset={dataset} userRole="ENTRENADOR" userId="coach-1256" coachName="Coach" />,
    );
    // Deja correr la hidratación del store (setTimeout 0) y los efectos que dispara.
    await esperar();
    await esperar();
    expect(useCoachStudioStore.getState().isLiveDatabase).toBe(true);

    expect(red.from.filter((t) => t === "v_dolor_activo")).toHaveLength(1);
    const kpis = red.rpc.filter((r) => r.nombre === "obtener_kpis_negocio");
    expect(kpis).toHaveLength(1);
    unmount();
  });
});
