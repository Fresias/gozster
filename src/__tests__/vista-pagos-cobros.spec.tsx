import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1446 (T-21b) · Cobros recibe la primera página de pagos del servidor.
// OPT-12 (GOZS-1657): el navegador ya no pide las páginas siguientes de `vista_pagos`: el gráfico anual sale
// de `kpi_ingresos_mensuales` (agregado del servidor) y los pagos que se registran en la sesión se suman.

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
import type { IngresosMensuales } from "@/lib/kpi-anual";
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

// Página 1 (servidor): un pago de Ana, con cursor a más páginas que ya no se recorren.
const P1 = pago("pago-1", CONTRATO_ANA, ANA, 11_000, `${ANIO}-03-10T12:00:00Z`);
const C1: CursorPagos = { created_at: P1.created_at, id: P1.id };

// Agregado del servidor con todos los pagos del período (incluido el de la página 1).
const AGREGADO: IngresosMensuales = {
  desde: `${ANIO - 1}-01-01`,
  hasta: `${ANIO}-12-31`,
  anio_ultimo_pago: ANIO,
  meses: [
    { mes: `${ANIO}-01-01`, categoria: "FUNCIONAL", total: 33_000.5, cantidad: 1, cantidad_positivos: 1 },
    { mes: `${ANIO}-02-01`, categoria: "BOXEO", total: 22_000, cantidad: 2, cantidad_positivos: 1 },
    { mes: `${ANIO}-03-01`, categoria: "FUNCIONAL", total: 11_000, cantidad: 1, cantidad_positivos: 1 },
    { mes: `${ANIO - 1}-12-01`, categoria: "RUTINAS", total: 99_000, cantidad: 3, cantidad_positivos: 3 },
  ],
  dias: [],
};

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

function abrirCobros(ingresos: IngresosMensuales | null = AGREGADO) {
  return render(
    <CobrosPanel
      initialDataset={dataset}
      initialPerfiles={[]}
      isLiveMode
      datasetDelLayout
      cursorPagos={C1}
      periodoPagos={periodo}
      ingresosMensuales={ingresos ? { clave: "coach|periodo", datos: ingresos } : null}
      initialKpiAnualAbierto
    />,
  );
}

const pesos = (n: number) => `$${n.toLocaleString("es-AR")}`;

describe("OPT-12 · Cobros sin recorrer las páginas de pagos", () => {
  beforeEach(() => {
    rpc.mockReset();
    useCobrosStore.setState(useCobrosStore.getInitialState(), true);
  });

  it("GIVEN la primera página con cursor y el agregado WHEN se abre Cobros THEN no se pide ninguna página siguiente y el KPI anual muestra el total del agregado", async () => {
    const vista = abrirCobros();

    const total = await vi.waitFor(() => vista.getByTestId("kpi-anual-total"));
    // Total del año del agregado (no los $11.000 de la primera página ni el año anterior).
    expect(total.textContent).toBe(pesos(33_000.5 + 22_000 + 11_000));
    expect(vista.getByTestId("kpi-anual-titulo").textContent).toContain(String(ANIO));
    expect(vista.queryByTestId("kpi-anual-cargando")).toBeNull();
    // Ningún pedido a `vista_pagos` sin acción del usuario.
    await new Promise((r) => setTimeout(r, 0));
    expect(rpc).not.toHaveBeenCalled();
  });

  it("GIVEN el agregado WHEN se registra un pago en la sesión THEN el gráfico lo suma sin contar dos veces los pagos ya agregados", () => {
    useCobrosStore.getState().guardarIngresosMensuales("coach|periodo", AGREGADO);
    useCobrosStore.setState({
      pagosHistorial: [
        { id: "nuevo", monto: 5_000, montoCobrado: 5_000, fechaPago: `${ANIO}-03-20T15:00:00Z`, actividad: "FUNCIONAL" },
      ],
    });
    const kpi = useCobrosStore.getState().kpiIngresosAnual(undefined, "TODAS");
    expect(kpi.anio).toBe(ANIO);
    expect(kpi.totalAnual).toBe(33_000.5 + 22_000 + 11_000 + 5_000);
    expect(kpi.meses[2]!.ingresos).toBe(16_000);
    expect(kpi.meses[2]!.cantidadPagos).toBe(2);
    // El grupo de febrero tiene un pago de $0: cuenta 1 pago con monto, no 2.
    expect(kpi.meses[1]!.cantidadPagos).toBe(1);
    expect(kpi.desagregadoAnual).toEqual({ funcional: 33_000.5 + 11_000 + 5_000, boxeo: 22_000, rutinas: 0 });
  });

  it("GIVEN el agregado y una cuota PAGADA con su último pago THEN ese pago no se vuelve a sumar al gráfico", () => {
    useCobrosStore.getState().guardarIngresosMensuales("coach|periodo", AGREGADO);
    useCobrosStore.setState({
      cobros: [
        {
          id: "cobro-beto",
          alumnoId: BETO,
          alumnoNombre: "Beto",
          alumnoEmail: "",
          alumnoTelefono: null,
          contratacionId: CONTRATO_BETO,
          servicioNombre: "Boxeo",
          actividad: "BOXEO",
          monto: 22_000,
          diaVencimiento: 10,
          fechaVencimiento: `${ANIO}-02-10`,
          estado: "PAGADO",
          ultimoPago: {
            id: "pago-2",
            monto: 22_000,
            medioPago: "EFECTIVO",
            fechaPago: `${ANIO}-02-10T12:00:00Z`,
            confirmadoPor: "Coach",
          },
        },
      ],
    });
    expect(useCobrosStore.getState().kpiIngresosAnual(undefined, "TODAS").totalAnual).toBe(33_000.5 + 22_000 + 11_000);
  });

  it("GIVEN el filtro de actividad THEN el total filtra por categoría y el desagregado sigue completo", () => {
    useCobrosStore.getState().guardarIngresosMensuales("coach|periodo", AGREGADO);
    const kpi = useCobrosStore.getState().kpiIngresosAnual(undefined, "BOXEO");
    expect(kpi.totalAnual).toBe(22_000);
    expect(kpi.desagregadoAnual.funcional).toBe(33_000.5 + 11_000);
  });
});
