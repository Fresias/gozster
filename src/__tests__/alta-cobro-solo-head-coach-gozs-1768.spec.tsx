import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/reportar-error-app", () => ({ reportarErrorApp: vi.fn(async () => true) }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/studio",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));
// En la app el modal se carga diferido (next/dynamic, vacío en SSR); acá se usa el componente real.
vi.mock("@/components/coach/inicio/diferidos", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/coach/inicio/diferidos")>();
  const real = await import("@/components/coach/invite-student-modal");
  return { ...actual, InviteStudentModal: real.InviteStudentModal };
});

import { ModalesInicio } from "@/components/coach/inicio/modales-inicio";

// GOZS-1768: el coach con finanzas habilitadas las ve en solo lectura. El alta desde Inicio no le ofrece
// el cobro inicial (la base lo rechazaría: asignar_suscripcion_y_cobro es del head coach).

function altaDesdeInicio(activeRole: string, veFinanzas: boolean) {
  const props = {
    quickSwapData: { isOpen: false },
    whatsappData: { isOpen: false },
    isAssignModalOpen: false,
    assignRoutineTarget: null,
    isInviteModalOpen: true,
    setIsInviteModalOpen: vi.fn(),
    altaPendienteRef: { current: null },
    setAlumnoNuevoId: vi.fn(),
    activeRole,
    veFinanzas,
    sincronizarStudio: vi.fn(async () => {}),
    isBuilderModalVisible: false,
    nuevaRutinaPara: null,
    selectedAlumno: null,
    previewAlumno: null,
    alumnos: [],
    planes: [],
    isHistoricalLoadsOpen: false,
    historialCargas: [],
    isChatOpen: false,
    chatAlumno: null,
    isLiveInicio: false,
  };
  return renderToStaticMarkup(<ModalesInicio {...(props as unknown as React.ComponentProps<typeof ModalesInicio>)} />);
}

describe("GOZS-1768: cobro inicial del alta solo para el head coach", () => {
  it("TRAMPA: coach con finanzas habilitadas (solo lectura) no ve el bloque de cobro", () => {
    const html = altaDesdeInicio("ENTRENADOR", true);
    expect(html).toContain('data-testid="alta-cobro-sin-permiso"');
    expect(html).not.toContain('data-testid="alta-monto-suscripcion"');
  });

  it("head coach (ADMIN) con finanzas ve el bloque de cobro", () => {
    const html = altaDesdeInicio("ADMIN", true);
    expect(html).toContain('data-testid="alta-monto-suscripcion"');
    expect(html).not.toContain('data-testid="alta-cobro-sin-permiso"');
  });

  it("coach sin finanzas tampoco lo ve", () => {
    const html = altaDesdeInicio("ENTRENADOR", false);
    expect(html).not.toContain('data-testid="alta-monto-suscripcion"');
  });
});
