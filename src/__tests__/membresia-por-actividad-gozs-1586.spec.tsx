import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(""),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

// Specs SSR (React 19): los hooks de Zustand leen `getState()` (AGENTS.md).
vi.mock("@/store/use-coach-studio", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-coach-studio")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function" ? sel(mod.useCoachStudioStore.getState()) : mod.useCoachStudioStore.getState(),
    mod.useCoachStudioStore,
  );
  return { ...mod, useCoachStudioStore: hook };
});
vi.mock("@/store/use-cobros-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-cobros-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function" ? sel(mod.useCobrosStore.getState()) : mod.useCobrosStore.getState(),
    mod.useCobrosStore,
  );
  return { ...mod, useCobrosStore: hook };
});

import { StudentDetail, type StudentDetailProps } from "@/components/coach/student-detail";
import { IslaAdministrativa } from "@/components/coach/student-detail/islas";
import { AgregarActividadModal } from "@/components/coach/agregar-actividad-modal";
import { InviteStudentModal } from "@/components/coach/invite-student-modal";
import { derivarMembresiaPorActividad } from "@/lib/membresia-por-actividad";
import type { PlanMembresiaConVigencia } from "@/lib/planes";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useCobrosStore, type CobroItem } from "@/store/use-cobros-store";
import { useChatStore } from "@/store/use-chat-store";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { MOCK_ALUMNOS } from "@/__tests__/fixtures/coach-mock-data";
import type { Contratacion, Perfil } from "@/types/database.types";

const COACH = "coach-1586";
const ALUMNO_ID = "alumno-1586"; // no UUID: el store no llama a Supabase

const plan = (p: Partial<PlanMembresiaConVigencia>): PlanMembresiaConVigencia =>
  ({ activo: true, duracion_meses: 1, notas: null, ...p }) as PlanMembresiaConVigencia;

const PLANES: PlanMembresiaConVigencia[] = [
  plan({ id: "plan-func-2", nombre: "Funcional x2", precio: 30000, limite_semanal: 2, actividad_tipo: "FUNCIONAL" }),
  plan({ id: "plan-box-2", nombre: "Boxeo x2", precio: 22000, limite_semanal: 2, actividad_tipo: "BOXEO" }),
  plan({ id: "plan-box-4", nombre: "Boxeo x4", precio: 35000, limite_semanal: 4, actividad_tipo: "BOXEO" }),
];

const contratacion = (c: Partial<Contratacion>): Contratacion =>
  ({
    alumno_id: ALUMNO_ID,
    tipo_servicio: "PRESENCIAL",
    estado: "VIGENTE",
    dia_vencimiento: 10,
    dias_aviso_previo: 5,
    fecha_inicio: "2026-12-10",
    created_at: "2026-12-10T10:00:00Z",
    updated_at: "2026-12-10T10:00:00Z",
    ...c,
  }) as Contratacion;

const FUNCIONAL = contratacion({
  id: "contr-func",
  actividad: "FUNCIONAL",
  plan_membresia_id: "plan-func-2",
  precio_pactado: 30000,
  fecha_fin: "2027-01-10",
});
const BOXEO = contratacion({
  id: "contr-box",
  actividad: "BOXEO",
  plan_membresia_id: "plan-box-2",
  precio_pactado: 22000,
  fecha_fin: "2027-01-25",
});

function alumnoBase(): Perfil {
  return {
    ...MOCK_ALUMNOS[0]!,
    id: ALUMNO_ID,
    nombre_completo: "Ana Ruiz",
    email: "ana.ruiz@ficticio.ar",
    rol: "ALUMNO",
    estado_membresia: "ACTIVA",
    estado_cuenta: "ACTIVO",
    fecha_baja: null,
    profesor_asignado_id: COACH,
    profesor_apoyo_id: null,
    created_at: "2026-07-01T10:00:00Z",
    updated_at: "2026-07-01T10:00:00Z",
  } as Perfil;
}

function fichaProps(): StudentDetailProps {
  return {
    alumno: alumnoBase(),
    activeTab: "rutina_actual",
    onTabChange: vi.fn(),
    onBack: vi.fn(),
    rutinaActiva: null,
    historialPlanes: [],
    dias: [],
    ejerciciosEnRutina: [],
    ejerciciosCatalogo: [],
    onOpenHistoricalLoads: vi.fn(),
    onClonarUltimaRutina: vi.fn().mockResolvedValue(null),
    isOffline: false,
    currentUserId: COACH,
    currentUserRole: "ENTRENADOR",
    currentUserAccesoFinanciero: true,
  };
}

const islaBase = { isCollapsed: false, onToggleCollapse: vi.fn() };

/** El renderer de prueba no despacha `submit` al hacer clic: se invoca el handler del form. */
const enviar = (r: { container: HTMLElement }) =>
  (r.container.querySelector("form") as any).__reactProps.onSubmit({ preventDefault: () => {} });

beforeEach(() => {
  useChatStore.getState().resetToDefaults();
  useCoachStudioStore.setState({
    alumnos: [alumnoBase()],
    alumnoActividades: [],
    contrataciones: [FUNCIONAL, BOXEO],
    isLiveDatabase: false,
    toast: null,
  });
  useCobrosStore.setState({ planes: PLANES, cobros: [] });
});

describe("GOZS-1586 · Membresía por actividad con vencimientos", () => {
  it("GIVEN un alumno con Funcional y Boxeo WHEN abro Membresía THEN veo cada actividad con su fecha de vencimiento", () => {
    const html = renderToStaticMarkup(<StudentDetail {...fichaProps()} />);
    const isla = html.slice(html.indexOf('data-testid="isla-administrativa"'));

    const filaFuncional = isla.slice(isla.indexOf('data-testid="membresia-actividad-FUNCIONAL"'));
    const filaBoxeo = isla.slice(isla.indexOf('data-testid="membresia-actividad-BOXEO"'));
    expect(isla).toContain('data-testid="membresia-actividad-FUNCIONAL"');
    expect(isla).toContain('data-testid="membresia-actividad-BOXEO"');
    expect(filaFuncional.slice(0, filaFuncional.indexOf("</li>"))).toMatch(/Vence 10 (de )?ene\.? (de )?2027/);
    expect(filaBoxeo.slice(0, filaBoxeo.indexOf("</li>"))).toMatch(/Vence 25 (de )?ene\.? (de )?2027/);
  });

  it("el vencimiento de cada actividad sale de su propia cuota: la impaga más vieja o, si está paga, su vigencia", () => {
    const cuota = (c: Partial<CobroItem>) => ({ estado: "PENDIENTE", fechaVencimiento: "", ...c }) as CobroItem;
    const filas = derivarMembresiaPorActividad(
      [FUNCIONAL, BOXEO],
      [
        cuota({ contratacionId: "contr-func", estado: "PENDIENTE", fechaVencimiento: "2027-02-10" }),
        cuota({ contratacionId: "contr-func", estado: "VENCIDO", fechaVencimiento: "2026-12-01" }),
        cuota({ contratacionId: "contr-box", estado: "PAGADO", fechaVencimiento: "2026-12-05", vigenciaHasta: "2027-01-05" }),
      ],
      PLANES,
    );
    expect(filas).toEqual([
      { id: "contr-func", actividad: "FUNCIONAL", nombre: "Funcional", vencimientoIso: "2026-12-01" },
      { id: "contr-box", actividad: "BOXEO", nombre: "Boxeo", vencimientoIso: "2027-01-05" },
    ]);
  });

  it.each([
    ["AL_DIA", "Al día"],
    ["VENCIDO", "Vencida"],
    ["PENDIENTE", "Por vencer"],
  ])(
    "GIVEN el encabezado (estado %s) WHEN se renderiza THEN los badges de cada actividad van a la derecha de la píldora «%s»",
    (estadoCobro, pildora) => {
      const html = renderToStaticMarkup(
        <IslaAdministrativa
          {...islaBase}
          planActivo="Funcional x2"
          estadoCobro={estadoCobro}
          actividadesMembresia={[
            { id: "a", actividad: "FUNCIONAL", nombre: "Funcional", vencimiento: "10 ene 2027" },
            { id: "b", actividad: "BOXEO", nombre: "Boxeo", vencimiento: "25 ene 2027" },
          ]}
        />,
      );
      const enc = html.slice(html.indexOf('data-testid="membresia-encabezado-badges"'));
      const iEstado = enc.indexOf('data-testid="badge-estado-cobro"');
      const iFuncional = enc.indexOf('data-testid="badge-actividad-FUNCIONAL"');
      const iBoxeo = enc.indexOf('data-testid="badge-actividad-BOXEO"');
      expect(iEstado).toBeGreaterThanOrEqual(0);
      expect(enc.slice(iEstado, iFuncional)).toContain(pildora);
      expect(iFuncional).toBeGreaterThan(iEstado);
      expect(iBoxeo).toBeGreaterThan(iFuncional);
      expect(enc.slice(iFuncional, iBoxeo)).toContain(">Funcional<");
    },
  );

  it("GIVEN un alumno con Funcional WHEN toco «Agregar actividad» y elijo Boxeo 2x THEN se crea una segunda suscripción con el plan sugerido", async () => {
    useCoachStudioStore.setState({ contrataciones: [FUNCIONAL] });

    const r = render(<StudentDetail {...fichaProps()} />);
    fireEvent.click(r.getByTestId("btn-agregar-actividad"));

    // Mismo selector del alta: Funcional (ya contratada) no se ofrece.
    expect(r.queryByTestId("card-actividad-FUNCIONAL")).toBeNull();
    fireEvent.change(r.getByTestId("alta-actividad-BOXEO"), { target: { value: "on", checked: true } });
    fireEvent.click(r.getByTestId("alta-frecuencia-veces-BOXEO-2"));
    expect(r.getByTestId("agregar-actividad-plan-sugerido-BOXEO").textContent).toContain("Boxeo x2");
    expect((r.getByTestId("agregar-actividad-monto-BOXEO") as HTMLInputElement).value).toBe("22000");

    await enviar({ container: r.getByTestId("modal-agregar-actividad") });

    const delAlumno = useCoachStudioStore.getState().contrataciones.filter((c) => c.alumno_id === ALUMNO_ID);
    expect(delAlumno).toHaveLength(2);
    expect(delAlumno.find((c) => c.id === "contr-func")).toBeTruthy();
    const nueva = delAlumno.find((c) => c.actividad === "BOXEO")!;
    expect(nueva.plan_membresia_id).toBe("plan-box-2");
    expect(nueva.precio_pactado).toBe(22000);
  });

  it("plan sugerido del alta: Boxeo 3x sugiere el inmediato superior (x4) y el arancel es editable", async () => {
    const onConfirmar = vi.fn().mockResolvedValue(undefined);
    const r = render(
      <AgregarActividadModal
        abierto
        onCerrar={vi.fn()}
        alumnoNombre="Ana Ruiz"
        planes={PLANES}
        actividadesActuales={["FUNCIONAL"]}
        onConfirmar={onConfirmar}
      />,
    );
    fireEvent.change(r.getByTestId("alta-actividad-BOXEO"), { target: { value: "on", checked: true } });
    fireEvent.click(r.getByTestId("alta-frecuencia-veces-BOXEO-3"));
    expect(r.getByTestId("agregar-actividad-plan-sugerido-BOXEO").textContent).toContain("Boxeo x4");
    fireEvent.change(r.getByTestId("agregar-actividad-monto-BOXEO"), { target: { value: "33000" } });

    await enviar(r);
    expect(onConfirmar).toHaveBeenCalledWith([
      { actividad: "BOXEO", planId: "plan-box-4", planNombre: "Boxeo x4", monto: 33000, vecesPorSemana: 3, paseLibre: false },
    ]);
  });

  it("un arancel vacío no es $0: sin monto no se puede confirmar", async () => {
    const onConfirmar = vi.fn().mockResolvedValue(undefined);
    const r = render(
      <AgregarActividadModal
        abierto
        onCerrar={vi.fn()}
        alumnoNombre="Ana Ruiz"
        planes={[]}
        actividadesActuales={["FUNCIONAL"]}
        onConfirmar={onConfirmar}
      />,
    );
    fireEvent.change(r.getByTestId("alta-actividad-BOXEO"), { target: { value: "on", checked: true } });
    expect((r.getByTestId("agregar-actividad-monto-BOXEO") as HTMLInputElement).value).toBe("");
    expect(r.getByTestId("btn-confirmar-agregar-actividad").hasAttribute("disabled")).toBe(true);
    await enviar(r);
    expect(onConfirmar).not.toHaveBeenCalled();
  });

  it("el alta sigue mostrando las mismas tarjetas de actividad (componente compartido, mismos data-testid)", () => {
    const html = renderToStaticMarkup(<InviteStudentModal isOpen onClose={vi.fn()} onInvited={vi.fn()} />);
    for (const id of [
      "card-actividad-FUNCIONAL",
      "alta-actividad-BOXEO",
      "alta-frecuencia-paselibre-FUNCIONAL",
      "alta-frecuencia-veces-FUNCIONAL-6",
      "alta-sin-dias-fijos-FUNCIONAL",
      "card-actividad-RUTINAS",
    ]) {
      expect(html).toContain(`data-testid="${id}"`);
    }
  });
});
