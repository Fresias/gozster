import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1446 (T-21b) · Cobros recibe la primera página de pagos del servidor; el navegador pide las
// siguientes por `vista_pagos` con el cursor, las suma al store y no las vuelve a pedir al volver.
// Mientras falta una página, el KPI anual no muestra un total parcial (R-06).

const rpc = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/studio/cobros",
}));

vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    rpc: (...a: unknown[]) => rpc(...a),
    auth: { getUser: async () => ({ data: { user: null }, error: null }) },
  },
}));

import { render } from "@/test-utils/no-demo-literals";
import { CobrosPanel } from "@/components/coach/cobros-panel";
import { useCobrosStore } from "@/store/use-cobros-store";
import { periodoPagosCobros, type CobrosSupabaseDataset, type CursorPagos } from "@/services/cobros-service";
import type { Cobro, Contratacion, Pago } from "@/types/database.types";

const ANIO = new Date().getFullYear();
const ANA = "00000000-0000-4000-8000-0000000a1446";
const BETO = "00000000-0000-4000-8000-0000000b1446";
const CONTRATO_ANA = "00000000-0000-4000-8000-0000000c1446";
const CONTRATO_BETO = "00000000-0000-4000-8000-0000000d1446";

function pago(id: string, contrato: string, alumno: string, monto: number, fecha: string): Pago {
  return {
    id,
    contratacion_id: contrato,
    alumno_id: alumno,
    monto,
    monto_cobrado: monto,
    monto_lista: monto,
    estado: "CONFIRMADO",
    medio_pago: "EFECTIVO",
    confirmado_at: fecha,
    created_at: fecha,
    nota: null,
  } as unknown as Pago;
}

// Página 1 (servidor): un pago de Ana. Página 2: el pago de la cuota de Beto (PAGADA). Página 3: uno viejo.
const P1 = pago("pago-1", CONTRATO_ANA, ANA, 11_000, `${ANIO}-03-10T12:00:00Z`);
const P2 = pago("pago-2", CONTRATO_BETO, BETO, 22_000, `${ANIO}-02-10T12:00:00Z`);
const P3 = pago("pago-3", CONTRATO_ANA, ANA, 33_000, `${ANIO}-01-10T12:00:00Z`);
const C1: CursorPagos = { created_at: P1.created_at, id: P1.id };
const C2: CursorPagos = { created_at: P2.created_at, id: P2.id };

const cuota = (id: string, alumno: string, contrato: string, estado: string) =>
  ({
    id,
    alumno_id: alumno,
    contratacion_id: contrato,
    monto: 22_000,
    estado,
    fecha_vencimiento: "2999-12-10",
    concepto: "Funcional",
    notas: null,
    created_at: `${ANIO}-01-01T00:00:00Z`,
    updated_at: `${ANIO}-01-01T00:00:00Z`,
  }) as unknown as Cobro;

const dataset: CobrosSupabaseDataset = {
  cobros: [cuota("cobro-ana", ANA, CONTRATO_ANA, "PENDIENTE"), cuota("cobro-beto", BETO, CONTRATO_BETO, "PAGADO")],
  contrataciones: [
    { id: CONTRATO_ANA, alumno_id: ANA, actividad: "FUNCIONAL", tipo_servicio: "PRESENCIAL" } as unknown as Contratacion,
    { id: CONTRATO_BETO, alumno_id: BETO, actividad: "FUNCIONAL", tipo_servicio: "PRESENCIAL" } as unknown as Contratacion,
  ],
  planesMembresia: [],
  alumnoActividades: [],
  pagos: [P1],
};

const periodo = periodoPagosCobros();

function respuestas(fallaEnLaSegunda = false) {
  let resolverSegunda: () => void = () => {};
  const segunda = new Promise<void>((r) => {
    resolverSegunda = r;
  });
  rpc.mockImplementation(async (nombre: string, args: { p_cursor?: CursorPagos }) => {
    expect(nombre).toBe("vista_pagos");
    if (args.p_cursor?.id === C1.id) {
      await segunda;
      if (fallaEnLaSegunda) return { data: null, error: { message: "red caída" } };
      return { data: { filas: [P2], cursor: C2 }, error: null };
    }
    if (args.p_cursor?.id === C2.id) return { data: { filas: [P3], cursor: null }, error: null };
    throw new Error(`cursor inesperado ${JSON.stringify(args.p_cursor)}`);
  });
  return resolverSegunda;
}

function abrirCobros() {
  return render(
    <CobrosPanel
      initialDataset={dataset}
      initialPerfiles={[]}
      isLiveMode
      datasetDelLayout
      cursorPagos={C1}
      periodoPagos={periodo}
      initialKpiAnualAbierto
    />,
  );
}

describe("GOZS-1446 · Pagos de Cobros por páginas (keyset)", () => {
  beforeEach(() => {
    rpc.mockReset();
    useCobrosStore.setState(useCobrosStore.getInitialState(), true);
  });

  it("GIVEN la primera página con cursor WHEN se abre Cobros THEN el navegador pide las siguientes con el cursor y el KPI anual muestra el total recién al completar el período", async () => {
    const soltarSegunda = respuestas();
    const vista = abrirCobros();

    // Falta la página 2: el KPI anual no muestra un total parcial ($11.000).
    expect(vista.getByTestId("kpi-anual-cargando").textContent).toContain("Cargando los pagos del año");
    expect(vista.queryByTestId("kpi-anual-total")).toBeNull();

    soltarSegunda();
    const total = await vi.waitFor(() => vista.getByTestId("kpi-anual-total"));
    expect(total.textContent).toBe(`$${(11_000 + 22_000 + 33_000).toLocaleString("es-AR")}`);
    expect(rpc.mock.calls.map(([, a]) => (a as { p_cursor?: CursorPagos }).p_cursor)).toEqual([C1, C2]);
    for (const [, a] of rpc.mock.calls) {
      expect(a).toMatchObject({ p_desde: periodo.desde, p_hasta: periodo.hasta });
    }
  });

  it("GIVEN la cuota PAGADA cuyo pago llega en la página 2 THEN su último pago se completa al llegar (sin repetir pagos en el historial)", async () => {
    const soltarSegunda = respuestas();
    abrirCobros();
    expect(useCobrosStore.getState().cobros.find((c) => c.id === "cobro-beto")!.ultimoPago).toBeUndefined();
    soltarSegunda();
    await vi.waitFor(() => expect(useCobrosStore.getState().pagosIncompletos).toBe(false));
    const { cobros, pagosHistorial } = useCobrosStore.getState();
    expect(cobros.find((c) => c.id === "cobro-beto")!.ultimoPago?.id).toBe("pago-2");
    expect((pagosHistorial ?? []).map((p) => p.id)).toEqual(["pago-1", "pago-2", "pago-3"]);
  });

  it("GIVEN se vuelve a Cobros con el período ya recorrido THEN no se vuelven a pedir las páginas siguientes", async () => {
    const soltarSegunda = respuestas();
    soltarSegunda();
    const primera = abrirCobros();
    await vi.waitFor(() => expect(useCobrosStore.getState().pagosPeriodoCompleto).not.toBeNull());
    primera.unmount();
    rpc.mockClear();

    const vuelta = abrirCobros();
    expect(vuelta.getByTestId("kpi-anual-total").textContent).toBe(`$${(66_000).toLocaleString("es-AR")}`);
    expect(rpc).not.toHaveBeenCalled();
    expect((useCobrosStore.getState().pagosHistorial ?? []).map((p) => p.id).sort()).toEqual(["pago-1", "pago-2", "pago-3"]);
  });

  it("GIVEN falla una página THEN se avisa el error y el KPI anual sigue sin total parcial", async () => {
    const soltarSegunda = respuestas(true);
    const vista = abrirCobros();
    soltarSegunda();
    await vi.waitFor(() => expect(useCobrosStore.getState().error).toContain("No se pudieron cargar todos los pagos: red caída"));
    expect(vista.getByTestId("kpi-anual-cargando")).toBeTruthy();
    expect(vista.queryByTestId("kpi-anual-total")).toBeNull();
  });

  it("GIVEN la primera página trae todo el período (sin cursor) THEN no se pide nada más y el KPI se muestra", async () => {
    const vista = render(
      <CobrosPanel initialDataset={dataset} initialPerfiles={[]} isLiveMode datasetDelLayout cursorPagos={null} periodoPagos={periodo} initialKpiAnualAbierto />,
    );
    expect(vista.getByTestId("kpi-anual-total").textContent).toBe(`$${(11_000).toLocaleString("es-AR")}`);
    expect(rpc).not.toHaveBeenCalled();
  });
});
