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
  persistirDatosPostAlta,
  type DatosPostAlta,
} from "@/components/coach/invite-student-modal";
import { useCobrosStore } from "@/store/use-cobros-store";

// GOZS-1575 (B2): sin acceso financiero el alta no ofrece el cobro inicial ni llama a la RPC de cobro.

const ALUMNO_ID = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f1575";

const DATOS: DatosPostAlta = {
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
  planId: null,
  planNombre: null,
};

// GOZS-1656 (OPT-08): perfil y actividades viajan en la RPC `actualizar_perfil_alumno`.
const supabase = () =>
  ({
    from: vi.fn(() => ({ upsert: vi.fn(async () => ({ error: null })) })),
    rpc: vi.fn(async () => ({ data: {}, error: null })),
  }) as never;

describe("GOZS-1575: cobro inicial del alta según acceso financiero", () => {
  beforeEach(() => {
    asignarSuscripcionYCobroMock.mockReset();
  });

  it("sin acceso financiero: no muestra el bloque de cobro y explica quién lo registra", () => {
    const html = renderToStaticMarkup(
      <InviteStudentModal isOpen onClose={vi.fn()} onInvited={vi.fn()} puedeRegistrarCobro={false} />,
    );
    expect(html).not.toContain('data-testid="seccion-cobro-inicial"');
    expect(html).not.toContain('data-testid="alta-monto-suscripcion"');
    expect(html).not.toContain("Cobro Inicial &amp; Suscripción");
    expect(html).toContain('data-testid="alta-cobro-sin-permiso"');
    expect(html).toContain("El cobro inicial lo registra quien tiene acceso financiero.");
  });

  it("con acceso financiero: muestra el bloque de cobro y no el aviso", () => {
    const html = renderToStaticMarkup(
      <InviteStudentModal isOpen onClose={vi.fn()} onInvited={vi.fn()} puedeRegistrarCobro />,
    );
    expect(html).toContain('data-testid="seccion-cobro-inicial"');
    expect(html).toContain('data-testid="alta-monto-suscripcion"');
    expect(html).not.toContain('data-testid="alta-cobro-sin-permiso"');
  });

  it("sin acceso financiero: persistir el alta no llama a asignar_suscripcion_y_cobro ni deja advertencias", async () => {
    const r = await persistirDatosPostAlta(supabase(), { ...DATOS, registrarCobro: false });
    expect(asignarSuscripcionYCobroMock).not.toHaveBeenCalled();
    expect(r.cobroRegistrado).toBe(false);
    expect(r.advertencias).toEqual([]);
    expect(r.actividadesGuardadas).toBe(true);
  });

  it("TRAMPA: con acceso financiero el cobro inicial se registra como hoy", async () => {
    asignarSuscripcionYCobroMock.mockResolvedValue({ cobro_id: "c1", contratacion_id: "k1" });
    vi.spyOn(useCobrosStore.getState(), "cargarCobros").mockResolvedValue(undefined as never);
    const r = await persistirDatosPostAlta(supabase(), { ...DATOS, registrarCobro: true });
    expect(asignarSuscripcionYCobroMock).toHaveBeenCalledTimes(1);
    expect(asignarSuscripcionYCobroMock.mock.calls[0]![0]).toMatchObject({ alumnoId: ALUMNO_ID, monto: 50000, pagado: true });
    expect(r.cobroRegistrado).toBe(true);
    expect(r.advertencias).toEqual([]);
  });
});
