import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const asignarSuscripcionYCobroMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/reportar-error-app", () => ({ reportarErrorApp: vi.fn(async () => true) }));
vi.mock("@/services/cobros-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/cobros-service")>();
  return { ...actual, asignarSuscripcionYCobro: asignarSuscripcionYCobroMock };
});
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

import {
  InviteStudentModal,
  esFechaPagoAltaValida,
  obtenerCamposFaltantesAlta,
  persistirDatosPostAlta,
  type DatosPostAlta,
} from "@/components/coach/invite-student-modal";
import { getHoyFechaString } from "@/lib/planes";
import { useCobrosStore } from "@/store/use-cobros-store";

// GOZS-1493: el alta carga la fecha del PAGO (por defecto hoy, máximo hoy) y la manda a la RPC.

const ALUMNO_ID = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f1493";

function inputFechaPago(html: string): string {
  const m = html.match(/<input[^>]*data-testid="alta-fecha-pago"[^>]*>/);
  expect(m, "el alta muestra el campo Fecha de pago").not.toBeNull();
  return m![0];
}

describe("GOZS-1493: Fecha de pago en el alta", () => {
  beforeEach(() => {
    asignarSuscripcionYCobroMock.mockReset();
  });

  it("el formulario muestra «Fecha de pago» como fecha, por defecto hoy y con máximo hoy", () => {
    const hoy = getHoyFechaString();
    const html = renderToStaticMarkup(<InviteStudentModal isOpen={true} onClose={vi.fn()} onInvited={vi.fn()} />);
    expect(html).toContain("Fecha de pago");
    const input = inputFechaPago(html);
    expect(input).toContain('type="date"');
    expect(input).toContain(`value="${hoy}"`);
    expect(input).toContain(`max="${hoy}"`);
    expect(input).toContain("required");
  });

  it("GIVEN una fecha de pago futura THEN no es válida y bloquea el alta (falta «Fecha de pago»); pasada u hoy sí", () => {
    const hoy = "2026-12-14";
    expect(esFechaPagoAltaValida("2026-12-15", hoy)).toBe(false);
    expect(esFechaPagoAltaValida("2027-01-01", hoy)).toBe(false);
    expect(esFechaPagoAltaValida("", hoy)).toBe(false);
    expect(esFechaPagoAltaValida("2026-13-40", hoy)).toBe(false);
    expect(esFechaPagoAltaValida(hoy, hoy)).toBe(true);
    expect(esFechaPagoAltaValida("2026-11-20", hoy)).toBe(true);

    expect(obtenerCamposFaltantesAlta(true, true, false)).toEqual([{ id: "alta-fecha-pago", label: "Fecha de pago" }]);
    expect(obtenerCamposFaltantesAlta(true, true, true)).toEqual([]);
  });

  it("la fecha de pago elegida viaja a asignar_suscripcion_y_cobro", async () => {
    asignarSuscripcionYCobroMock.mockResolvedValue({ cobro_id: "c1", contratacion_id: "k1" });
    vi.spyOn(useCobrosStore.getState(), "cargarCobros").mockResolvedValue(undefined as never);
    const datos: DatosPostAlta = {
      alumnoId: ALUMNO_ID,
      alumnoNombre: "Alumno",
      alumnoEmail: "a@b.test",
      alumnoTelefono: null,
      actividades: [{ actividad: "FUNCIONAL", veces_por_semana: 2, pase_libre: false }],
      clasesFijas: [],
      monto: 50000,
      pagado: true,
      medioPago: "EFECTIVO",
      nota: null,
      fechaPago: "2026-11-20",
      planId: null,
      planNombre: null,
    };
    const supabase = { from: vi.fn(() => ({ upsert: vi.fn(async () => ({ error: null })) })) } as never;
    const r = await persistirDatosPostAlta(supabase, datos);
    expect(r.cobroRegistrado).toBe(true);
    expect(asignarSuscripcionYCobroMock).toHaveBeenCalledTimes(1);
    expect(asignarSuscripcionYCobroMock.mock.calls[0]![0]).toMatchObject({ fechaPago: "2026-11-20", pagado: true });
  });
});
