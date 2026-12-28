import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Specs SSR (React 19): los hooks de Zustand leen `getState()` (AGENTS.md).
vi.mock("@/store/use-cobros-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/store/use-cobros-store")>();
  const real = actual.useCobrosStore;
  const hook = Object.assign(
    (selector?: (s: ReturnType<typeof real.getState>) => unknown) =>
      selector ? selector(real.getState()) : real.getState(),
    real,
  );
  return { ...actual, useCobrosStore: hook };
});

const cupoMock = vi.hoisted(() => ({ filas: [] as unknown[] }));
vi.mock("@/services/clases-fijas-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/clases-fijas-service")>();
  // OPT-03: el cupo llega con las clases fijas en 1 RPC (`clases_fijas_alumno`).
  return {
    ...actual,
    obtenerClasesFijasAlumno: vi.fn(async () => ({ fijas: [], cupo: cupoMock.filas })),
    listarHorariosActivosCacheados: vi.fn(async () => []),
  };
});

import {
  InviteStudentModal,
  mensajeWhatsApp,
  persistirDatosPostAlta,
  type AltaExitosa,
  type DatosPostAlta,
} from "@/components/coach/invite-student-modal";
import { EditarPerfilHoja } from "@/components/coach/student-detail/editar-perfil-hoja";
import { ClasesFijasPanel } from "@/components/coach/clases-fijas-panel";
import { useCobrosStore } from "@/store/use-cobros-store";
import { HORARIOS_FIXTURE } from "@/__tests__/fixtures/horarios-clase";
import { obtenerClasesFijasAlumno } from "@/services/clases-fijas-service";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import type { CupoClasesAlumno } from "@/services/clases-fijas-service";
import type { Perfil } from "@/types/database.types";

/**
 * GOZS-1494 (UI): alta/edición con «Sin días fijos» para Funcional/Boxeo (cupo 2x = 8, 4x = 16),
 * rutinas online sin cantidad de días, y la ficha con clases restantes y aviso de cupo agotado.
 */

const ALUMNO_ID = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f1494";
const FUNCIONAL_HORARIO = HORARIOS_FIXTURE.find((h) => h.actividad === "FUNCIONAL")!;

function abrirAlta() {
  return render(
    <InviteStudentModal isOpen onClose={vi.fn()} onInvited={vi.fn(async () => {})} horariosDisponibles={HORARIOS_FIXTURE} />,
  );
}

describe("GOZS-1494 · Alta: sin días fijos y rutinas online", () => {
  beforeEach(() => {
    useCobrosStore.setState({ planes: [], isLiveMode: true });
  });

  it("Funcional: «Sin días fijos» muestra el cupo mensual (2x = 8, 4x = 16) y quita sus clases fijas", () => {
    const r = abrirAlta();
    expect(r.queryByTestId(`alta-clase-fija-${FUNCIONAL_HORARIO.id}`)).not.toBeNull();
    expect(r.queryByTestId("alta-cupo-mensual-FUNCIONAL")).toBeNull();

    fireEvent.click(r.getByTestId("alta-sin-dias-fijos-FUNCIONAL"));
    expect(r.getByTestId("alta-cupo-mensual-FUNCIONAL").textContent).toContain("8 clases por mes");
    // Los días fijos siguen disponibles para quien los use, pero no para esta actividad sin días fijos.
    expect(r.queryByTestId(`alta-clase-fija-${FUNCIONAL_HORARIO.id}`)).toBeNull();

    fireEvent.click(r.getByTestId("alta-frecuencia-veces-FUNCIONAL-4"));
    expect(r.getByTestId("alta-cupo-mensual-FUNCIONAL").textContent).toContain("16 clases por mes");

    // Pase libre: sin cupo, la opción no aplica.
    fireEvent.click(r.getByTestId("alta-frecuencia-paselibre-FUNCIONAL"));
    expect(r.queryByTestId("alta-sin-dias-fijos-FUNCIONAL")).toBeNull();
  });

  it("GIVEN doy de alta un alumno de rutinas online THEN no se me pide cantidad de días", () => {
    const r = abrirAlta();
    fireEvent.change(r.getByTestId("alta-actividad-RUTINAS"), { target: { value: "on", checked: true } });
    const card = r.getByTestId("card-actividad-RUTINAS");
    expect(card.textContent).toContain("Precio fijo mensual");
    expect(r.queryByTestId("alta-frecuencia-paselibre-RUTINAS")).toBeNull();
    expect(r.queryByTestId("alta-frecuencia-veces-RUTINAS-1")).toBeNull();
    expect(r.queryByTestId("alta-sin-dias-fijos-RUTINAS")).toBeNull();
    // Funcional (habilitada por defecto) sigue pidiendo frecuencia.
    expect(r.queryByTestId("alta-frecuencia-veces-FUNCIONAL-2")).not.toBeNull();
  });

  it("persiste sin_dias_fijos y rutinas online sin cantidad de días en alumno_actividades", async () => {
    // GOZS-1656 (OPT-08): las actividades del alta viajan en la RPC `actualizar_perfil_alumno`.
    const rpc = vi.fn(async (_n: string, _a: Record<string, unknown>) => ({ data: {}, error: null }));
    const supabase = { rpc, from: vi.fn(() => ({ update: () => ({ eq: async () => ({ error: null }) }) })) } as any;
    const datos: DatosPostAlta = {
      alumnoId: ALUMNO_ID,
      alumnoNombre: "Alumno 1494",
      alumnoEmail: "a1494@test.local",
      alumnoTelefono: null,
      sexo: "F",
      pesoNum: undefined,
      actividades: [
        { actividad: "FUNCIONAL", veces_por_semana: 2, pase_libre: false, sin_dias_fijos: true },
        { actividad: "RUTINAS", veces_por_semana: null, pase_libre: false, sin_dias_fijos: false },
      ],
      clasesFijas: [],
      monto: 0,
      pagado: false,
      medioPago: "TRANSFERENCIA",
      nota: null,
      planId: null,
      planNombre: null,
    };
    await persistirDatosPostAlta(supabase, { ...datos, monto: 0 }).catch(() => undefined);
    const llamada = rpc.mock.calls.find((c) => c[0] === "actualizar_perfil_alumno");
    expect(llamada).toBeDefined();
    expect(llamada![1].p_alumno_id).toBe(ALUMNO_ID);
    expect((llamada![1].p_cambios as { actividades: unknown }).actividades).toEqual([
      { actividad: "FUNCIONAL", veces_por_semana: 2, pase_libre: false, sin_dias_fijos: true },
      { actividad: "RUTINAS", veces_por_semana: null, pase_libre: false, sin_dias_fijos: false },
    ]);
  });

  it("el mensaje de WhatsApp explica el cupo mensual y que rutinas online es precio fijo", () => {
    const alta: AltaExitosa = {
      alumno_id: ALUMNO_ID,
      email: "a1494@test.local",
      password_temporal: "Temp-1494",
      email_enviado: false,
      mensaje: "Alumno creado.",
    };
    const texto = mensajeWhatsApp(alta, "Ana", [
      { actividad: "FUNCIONAL", veces_por_semana: 2, pase_libre: false, sin_dias_fijos: true },
      { actividad: "RUTINAS", veces_por_semana: null, pase_libre: false },
    ]);
    expect(texto).toContain("• Funcional: 2x por semana · 8 clases por mes, sin días fijos");
    expect(texto).toContain("• Rutina online: Precio fijo mensual");
    expect(texto).not.toContain("nullx");
  });
});

describe("GOZS-1494 · Edición del alumno", () => {
  const alumno = {
    id: ALUMNO_ID,
    nombre_completo: "Alumno 1494",
    email: "a1494@test.local",
    rol: "ALUMNO",
  } as Perfil;

  function hoja(actividades: React.ComponentProps<typeof EditarPerfilHoja>["actividades"], onGuardar = vi.fn().mockResolvedValue({ ok: true })) {
    const r = render(
      <EditarPerfilHoja
        open
        onOpenChange={vi.fn()}
        alumno={alumno}
        actividades={actividades}
        puedeVerFinanzas={false}
        contratacionArancel={null}
        onGuardar={onGuardar}
      />,
    );
    return { r, onGuardar };
  }

  it("activar «Sin días fijos» en Funcional guarda sin_dias_fijos con la frecuencia como cupo", async () => {
    const { r, onGuardar } = hoja([{ actividad: "FUNCIONAL", veces_por_semana: 2, pase_libre: false }]);
    fireEvent.click(r.getByTestId("editar-sin-dias-fijos-FUNCIONAL"));
    expect(r.container.textContent).toContain("8 clases por mes");
    await (r.container.querySelector("form") as any).__reactProps.onSubmit({ preventDefault: () => {} });
    expect(onGuardar).toHaveBeenCalledWith({
      actividades: [{ actividad: "FUNCIONAL", veces_por_semana: 2, pase_libre: false, sin_dias_fijos: true }],
    });
  });

  it("rutinas online no muestra cantidad de días y se guarda sin frecuencia", async () => {
    const { r, onGuardar } = hoja([
      { actividad: "FUNCIONAL", veces_por_semana: 4, pase_libre: false, sin_dias_fijos: true },
      { actividad: "RUTINAS", veces_por_semana: 3, pase_libre: false },
    ]);
    expect(r.container.textContent).toContain("Precio fijo mensual");
    expect(r.container.textContent).toContain("16 clases por mes");
    expect(r.queryByTestId("editar-sin-dias-fijos-RUTINAS")).toBeNull();
    // Quitar Funcional y guardar: rutinas sale sin cantidad de días.
    fireEvent.change(r.getByTestId("editar-actividad-FUNCIONAL"), { target: { value: "on", checked: false } });
    await (r.container.querySelector("form") as any).__reactProps.onSubmit({ preventDefault: () => {} });
    expect(onGuardar).toHaveBeenCalledWith({
      actividades: [{ actividad: "RUTINAS", veces_por_semana: null, pase_libre: false, sin_dias_fijos: false }],
    });
  });
});

describe("GOZS-1494 · Ficha: clases del ciclo", () => {
  const fila = (extra: Partial<CupoClasesAlumno>): CupoClasesAlumno => ({
    actividad: "FUNCIONAL",
    pase_libre: false,
    cupo_mensual: 8,
    clases_usadas: 3,
    clases_restantes: 5,
    ciclo_inicio: "2026-11-24",
    ciclo_fin: "2026-12-24",
    ...extra,
  });

  async function panel(filas: CupoClasesAlumno[]) {
    cupoMock.filas = filas;
    const r = render(<ClasesFijasPanel alumnoId={ALUMNO_ID} />);
    // Espera la carga que pidió el panel (la respuesta mockeada del servicio).
    await vi.mocked(obtenerClasesFijasAlumno).mock.results.at(-1)?.value;
    for (let i = 0; i < 20; i++) await Promise.resolve();
    r.rerender(<ClasesFijasPanel alumnoId={ALUMNO_ID} />);
    return r;
  }

  it("GIVEN 2x sin días fijos con 3 asistencias THEN la ficha muestra 5 clases restantes de 8, sin aviso", async () => {
    const r = await panel([fila({})]);
    expect(r.getByTestId("cupo-restantes-FUNCIONAL").textContent).toBe("5 clases restantes de 8");
    expect(r.container.textContent).toContain("3 asistencias · Ciclo del 24 nov al 24 dic 2026");
    expect(r.queryByTestId("cupo-agotado-FUNCIONAL")).toBeNull();
  });

  it("GIVEN le quedan 0 y se registra otra asistencia THEN el coach ve el aviso de cupo agotado (sin bloqueo)", async () => {
    const r = await panel([fila({ clases_usadas: 9, clases_restantes: -1 })]);
    expect(r.getByTestId("cupo-restantes-FUNCIONAL").textContent).toBe("0 clases restantes de 8");
    const aviso = r.getByTestId("cupo-agotado-FUNCIONAL").textContent ?? "";
    expect(aviso).toContain("Cupo agotado");
    expect(aviso).toContain("Usó 9 de 8 clases: 1 clase por encima del cupo.");
    expect(aviso).toContain("Las asistencias se siguen registrando.");
  });

  it("al llegar exactamente a 0 ya avisa", async () => {
    const r = await panel([fila({ clases_usadas: 8, clases_restantes: 0 })]);
    expect(r.getByTestId("cupo-agotado-FUNCIONAL").textContent).toContain("Usó las 8 clases del ciclo.");
  });

  it("GIVEN pase libre THEN no se muestra contador, solo asistencias", async () => {
    const r = await panel([fila({ pase_libre: true, cupo_mensual: null, clases_restantes: null, clases_usadas: 2 })]);
    expect(r.queryByTestId("cupo-restantes-FUNCIONAL")).toBeNull();
    expect(r.queryByTestId("cupo-agotado-FUNCIONAL")).toBeNull();
    expect(r.getByTestId("cupo-asistencias-FUNCIONAL").textContent).toBe("2 asistencias en el ciclo");
  });

  it("con días fijos (sin filas) no ocupa lugar en la ficha", async () => {
    const r = await panel([]);
    expect(r.queryByTestId("cupo-clases-panel")).toBeNull();
  });
});
