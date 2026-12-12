import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1408 · Cobros arma su dataset con la foto del layout + los pagos de la página. Si el store ya
// tiene los cobros vivos (lo registrado en la sesión), la foto no los pisa: solo suma los pagos.

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/studio/cobros",
}));

import { render } from "@/test-utils/no-demo-literals";
import { CobrosPanel } from "@/components/coach/cobros-panel";
import { useCobrosStore, type CobroItem } from "@/store/use-cobros-store";
import type { CobrosSupabaseDataset } from "@/services/cobros-service";
import type { Cobro, Contratacion, Pago } from "@/types/database.types";

const ANA = "00000000-0000-4000-8000-0000000a1408";
const CONTRATO = "00000000-0000-4000-8000-0000000c1408";

const cobroFoto = {
  id: "cobro-1",
  alumno_id: ANA,
  contratacion_id: CONTRATO,
  monto: 50_000,
  estado: "PENDIENTE",
  fecha_vencimiento: "2999-12-10",
  concepto: "Funcional 3x",
  notas: null,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
} as unknown as Cobro;

const pagoViejo = {
  id: "pago-viejo",
  contratacion_id: CONTRATO,
  monto: 45_000,
  monto_cobrado: 45_000,
  monto_lista: 45_000,
  estado: "CONFIRMADO",
  medio_pago: "EFECTIVO",
  confirmado_at: "2026-11-05T12:00:00Z",
  created_at: "2026-11-05T12:00:00Z",
  nota: null,
} as unknown as Pago;

const dataset: CobrosSupabaseDataset = {
  cobros: [cobroFoto],
  contrataciones: [{ id: CONTRATO, alumno_id: ANA, actividad: "FUNCIONAL", tipo_servicio: "PRESENCIAL" } as unknown as Contratacion],
  planesMembresia: [],
  alumnoActividades: [],
  pagos: [pagoViejo],
};

const pagadoEnLaSesion: CobroItem = {
  id: "cobro-1",
  alumnoId: ANA,
  alumnoNombre: "Ana",
  alumnoEmail: "",
  alumnoTelefono: null,
  contratacionId: CONTRATO,
  servicioNombre: "Funcional 3x",
  actividad: "FUNCIONAL",
  monto: 50_000,
  diaVencimiento: 10,
  fechaVencimiento: "2999-12-10",
  estado: "PAGADO",
  ultimoPago: { id: "pago-nuevo", monto: 50_000, medioPago: "EFECTIVO", fechaPago: "2026-12-11T12:00:00Z", confirmadoPor: "Coach" },
};

describe("GOZS-1408 · Cobros con la foto del layout", () => {
  beforeEach(() => {
    useCobrosStore.setState({ cobros: [], planes: [], pagosHistorial: [], isLiveMode: false, cargando: false, error: null });
  });

  it("GIVEN un pago registrado en la sesión WHEN se vuelve a Cobros THEN sigue PAGADO (la foto del layout no lo pisa) y suma el historial de pagos", () => {
    useCobrosStore.setState({
      cobros: [pagadoEnLaSesion],
      pagosHistorial: [{ id: "pago-nuevo", monto: 50_000, fechaPago: "2026-12-11T12:00:00Z" } as any],
      isLiveMode: true,
    });

    render(<CobrosPanel initialDataset={dataset} initialPerfiles={[]} isLiveMode datasetDelLayout />);

    const { cobros, pagosHistorial } = useCobrosStore.getState();
    expect(cobros).toHaveLength(1);
    expect(cobros[0]!.estado).toBe("PAGADO");
    expect(cobros[0]!.ultimoPago?.id).toBe("pago-nuevo");
    expect((pagosHistorial ?? []).map((p) => p.id).sort()).toEqual(["pago-nuevo", "pago-viejo"]);
  });

  it("GIVEN el store todavía vacío WHEN se abre Cobros THEN arma los cobros desde la foto del layout y sus pagos", () => {
    render(<CobrosPanel initialDataset={dataset} initialPerfiles={[]} isLiveMode datasetDelLayout />);

    const { cobros, pagosHistorial } = useCobrosStore.getState();
    expect(cobros.map((c) => [c.id, c.estado])).toEqual([["cobro-1", "PENDIENTE"]]);
    expect((pagosHistorial ?? []).map((p) => p.id)).toEqual(["pago-viejo"]);
  });
});
