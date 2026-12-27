import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

// GOZS-1769: el rol de organización también se lee con `getState()` en SSR.
vi.mock("@/store/use-organizacion", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-organizacion")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function" ? sel(mod.useOrganizacion.getState()) : mod.useOrganizacion.getState(),
    mod.useOrganizacion,
  );
  // `usePermisosStudio` usa el hook interno del módulo: también se lee con `getState()`.
  return { ...mod, useOrganizacion: hook, usePermisosStudio: () => mod.permisosDe(mod.useOrganizacion.getState()) };
});

import { EditarPerfilHoja } from "@/components/coach/student-detail/editar-perfil-hoja";
import { DarDeBajaDialog, IMPLICANCIAS_BAJA, ubicarPanelAyuda } from "@/components/coach/student-detail/dar-de-baja";
import { StudentDetail, type StudentDetailProps } from "@/components/coach/student-detail";
import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useChatStore } from "@/store/use-chat-store";
import { useOrganizacion } from "@/store/use-organizacion";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { MOCK_ALUMNOS } from "@/__tests__/fixtures/coach-mock-data";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import type { Contratacion, Perfil, PlanEntrenamiento } from "@/types/database.types";

const COACH = "coach-1374";
const ALUMNO_ID = "alumno-1374"; // no UUID: el store no llama a Supabase

function alumnoBase(extra: Partial<Perfil> = {}): Perfil {
  return {
    ...MOCK_ALUMNOS[0]!,
    id: ALUMNO_ID,
    nombre_completo: "Juan Pérez",
    nombre_preferido: "Juan",
    email: "juan.perez@ficticio.ar",
    telefono: "+54 9 11 1111-1111",
    sexo: "M",
    peso_corporal_kg: 82.5,
    rol: "ALUMNO",
    estado_membresia: "ACTIVA",
    estado_cuenta: "ACTIVO",
    fecha_baja: null,
    profesor_asignado_id: COACH,
    profesor_apoyo_id: null,
    apoyo_acceso_financiero: false,
    created_at: "2026-07-01T10:00:00Z",
    updated_at: "2026-07-01T10:00:00Z",
    ...extra,
  } as Perfil;
}

const PLAN: PlanEntrenamiento = {
  id: "plan-1374",
  alumno_id: ALUMNO_ID,
  profesor_id: COACH,
  nombre: "Fuerza base",
  estado: "ACTIVO",
} as unknown as PlanEntrenamiento;

function fichaProps(alumno: Perfil): StudentDetailProps {
  return {
    alumno,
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
    headerMenuOpen: true,
  };
}

function hojaProps(extra: Partial<React.ComponentProps<typeof EditarPerfilHoja>> = {}) {
  return {
    open: true,
    onOpenChange: vi.fn(),
    alumno: alumnoBase(),
    actividades: [{ actividad: "FUNCIONAL", veces_por_semana: 3, pase_libre: false }],
    puedeVerFinanzas: false,
    contratacionArancel: null,
    onGuardar: vi.fn().mockResolvedValue({ ok: true }),
    ...extra,
  } satisfies React.ComponentProps<typeof EditarPerfilHoja>;
}

/** El renderer de prueba no despacha `submit` al hacer clic: se invoca el handler del form. */
function formDe(r: { container: HTMLElement }) {
  return r.container.querySelector("form") as HTMLElement;
}
function enviar(form: HTMLElement) {
  return (form as any).__reactProps.onSubmit({ preventDefault: () => {} });
}

beforeEach(() => {
  useChatStore.getState().resetToDefaults();
  useCoachStudioStore.setState({
    alumnos: [alumnoBase()],
    planes: [PLAN],
    alumnoActividades: [],
    contrataciones: [],
    isLiveDatabase: false,
    toast: null,
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("GOZS-1374 · Editar perfil", () => {
  it("Gherkin: cambia el teléfono, guarda y la ficha muestra el nuevo; el email sigue sin poder editarse", async () => {
    const onOpenChange = vi.fn();
    const r = render(
      <EditarPerfilHoja
        {...hojaProps({
          onOpenChange,
          onGuardar: (c) => useCoachStudioStore.getState().actualizarPerfilAlumno(ALUMNO_ID, c),
        })}
      />,
    );

    const email = r.getByTestId("editar-email");
    expect(email.getAttribute("readonly")).not.toBeNull();
    expect(email.getAttribute("aria-readonly")).toBe("true");
    expect(r.getByText("El alumno lo cambia desde su cuenta")).toBeTruthy();

    fireEvent.change(r.getByTestId("editar-telefono"), { target: { value: "+54 9 11 2222-3333" } });
    await enviar(formDe(r));

    expect(onOpenChange).toHaveBeenCalledWith(false);
    const actualizado = useCoachStudioStore.getState().alumnos.find((a) => a.id === ALUMNO_ID)!;
    expect(actualizado.telefono).toBe("+54 9 11 2222-3333");
    expect(actualizado.email).toBe("juan.perez@ficticio.ar");

    const html = renderToStaticMarkup(<StudentDetail {...fichaProps(actualizado)} />);
    expect(html).toContain("+54 9 11 2222-3333");
    expect(html).not.toContain("+54 9 11 1111-1111");
  });

  it("solo manda lo que cambió y un peso vacío se guarda como null (no 0)", async () => {
    const onGuardar = vi.fn().mockResolvedValue({ ok: true });
    const r = render(<EditarPerfilHoja {...hojaProps({ onGuardar })} />);
    fireEvent.change(r.getByTestId("editar-peso"), { target: { value: "" } });
    await enviar(formDe(r));
    expect(onGuardar).toHaveBeenCalledWith({ perfil: { peso_corporal_kg: null } });
  });

  it("nombre vacío y peso fuera de rango muestran el error y no guardan", async () => {
    const onGuardar = vi.fn();
    const r = render(<EditarPerfilHoja {...hojaProps({ onGuardar })} />);
    fireEvent.change(r.getByTestId("editar-nombre"), { target: { value: "  " } });
    fireEvent.change(r.getByTestId("editar-peso"), { target: { value: "500" } });
    await enviar(formDe(r));
    expect(onGuardar).not.toHaveBeenCalled();
    expect(r.getByText("Poné un nombre para identificarlo")).toBeTruthy();
    expect(r.getByText("Ingresá un peso entre 20 y 300 kg")).toBeTruthy();
  });

  it("isSaving atómico: mientras guarda, Guardar queda deshabilitado y un segundo envío no duplica", async () => {
    let resolver: (v: { ok: true }) => void = () => {};
    const onGuardar = vi.fn(() => new Promise<{ ok: true }>((res) => (resolver = res)));
    const r = render(<EditarPerfilHoja {...hojaProps({ onGuardar })} />);
    fireEvent.change(r.getByTestId("editar-telefono"), { target: { value: "123" } });
    const form = formDe(r);
    const primero = enviar(form);
    void enviar(form);
    expect(onGuardar).toHaveBeenCalledTimes(1);
    expect(r.getByTestId("editar-perfil-guardar").hasAttribute("disabled")).toBe(true);
    expect(r.getByText("Guardando…")).toBeTruthy();
    resolver({ ok: true });
    await primero;
  });

  it("error de RLS: muestra el banner y conserva lo tipeado", async () => {
    const onGuardar = vi.fn().mockResolvedValue({ ok: false, error: "permiso" });
    const r = render(<EditarPerfilHoja {...hojaProps({ onGuardar })} />);
    fireEvent.change(r.getByTestId("editar-telefono"), { target: { value: "999" } });
    await enviar(formDe(r));
    expect(r.getByTestId("editar-perfil-error").textContent).toContain("No tenés permiso para editar a este alumno.");
    expect((r.getByTestId("editar-telefono") as HTMLInputElement).value).toBe("999");
  });

  it("arancel: no existe en el DOM sin permiso financiero; con permiso edita el precio pactado", async () => {
    const sin = render(<EditarPerfilHoja {...hojaProps({ contratacionArancel: { id: "c1", precio_pactado: 45000 } })} />);
    expect(sin.queryByTestId("editar-arancel")).toBeNull();

    const onGuardar = vi.fn().mockResolvedValue({ ok: true });
    const con = render(
      <EditarPerfilHoja
        {...hojaProps({ puedeVerFinanzas: true, contratacionArancel: { id: "c1", precio_pactado: 45000 }, onGuardar })}
      />,
    );
    const arancel = con.getByTestId("editar-arancel") as HTMLInputElement;
    expect(arancel.value).toBe("45000");
    fireEvent.change(arancel, { target: { value: "50000" } });
    await enviar(formDe(con));
    expect(onGuardar).toHaveBeenCalledWith({ arancel: { contratacionId: "c1", precio: 50000 } });
  });

  it("actividades: destildar Funcional y tildar Boxeo manda la lista completa nueva", async () => {
    const onGuardar = vi.fn().mockResolvedValue({ ok: true });
    const r = render(<EditarPerfilHoja {...hojaProps({ onGuardar })} />);
    fireEvent.change(r.getByTestId("editar-actividad-FUNCIONAL"), { target: { value: "" } });
    fireEvent.change(r.getByTestId("editar-actividad-BOXEO"), { target: { value: "" } });
    await enviar(formDe(r));
    expect(onGuardar).toHaveBeenCalledWith({
      actividades: [{ actividad: "BOXEO", veces_por_semana: 2, pase_libre: false, sin_dias_fijos: false }],
    });
  });
});

describe("GOZS-1374 · Diálogo «¿Dar de baja a Juan?» con el «?»", () => {
  const abrir = (onOpenChange = vi.fn()) =>
    render(
      <DarDeBajaDialog open onOpenChange={onOpenChange} nombre="Juan" onConfirmar={vi.fn().mockResolvedValue({ ok: true })} />,
    );

  it("el cuerpo visible es solo el título y los botones: las implicancias no están", () => {
    const r = abrir();
    expect(r.getByText("¿Dar de baja a Juan?")).toBeTruthy();
    expect(r.getByTestId("dar-baja-cancelar")).toBeTruthy();
    expect(r.getByTestId("dar-baja-confirmar").textContent).toContain("Dar de baja");
    for (const t of IMPLICANCIAS_BAJA) expect(r.queryByText(t)).toBeNull();
    const info = r.getByTestId("dar-baja-info");
    expect(info.getAttribute("aria-label")).toBe("Qué implica dar de baja");
    expect(info.getAttribute("class")).toContain("h-11 w-11");
  });

  it("Gherkin: con el mouse encima (200 ms) ve las 4 implicancias", () => {
    vi.useFakeTimers();
    const r = abrir();
    fireEvent.mouseEnter(r.getByTestId("dar-baja-info").parentElement as HTMLElement);
    vi.advanceTimersByTime(200);
    const ayuda = r.getByTestId("dar-baja-ayuda");
    expect(ayuda.getAttribute("role")).toBe("tooltip");
    for (const t of IMPLICANCIAS_BAJA) expect(ayuda.textContent).toContain(t);
    fireEvent.mouseLeave(r.getByTestId("dar-baja-info").parentElement as HTMLElement);
    expect(r.queryByTestId("dar-baja-ayuda")).toBeNull();
  });

  it("Gherkin: con el foco de teclado también se abre; Esc cierra solo el panel, no el diálogo", () => {
    const onOpenChange = vi.fn();
    const r = abrir(onOpenChange);
    const info = r.getByTestId("dar-baja-info");
    fireEvent.focus(info);
    expect(r.getByTestId("dar-baja-ayuda").textContent).toContain(IMPLICANCIAS_BAJA[1]);
    expect(r.getByTestId("dar-baja-info").getAttribute("aria-expanded")).toBe("true");
    const stop = vi.fn();
    fireEvent.keyDown(r.getByTestId("dar-baja-info"), { key: "Escape", stopPropagation: stop });
    expect(stop).toHaveBeenCalled();
    expect(r.queryByTestId("dar-baja-ayuda")).toBeNull();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("Gherkin: con un toque queda fijado (popover) y otro toque lo cierra", () => {
    const r = abrir();
    const info = r.getByTestId("dar-baja-info");
    (info as any).__reactProps.onTouchStart();
    fireEvent.click(info);
    for (const t of IMPLICANCIAS_BAJA) expect(r.getByTestId("dar-baja-ayuda").textContent).toContain(t);
    fireEvent.click(r.getByTestId("dar-baja-info"));
    expect(r.queryByTestId("dar-baja-ayuda")).toBeNull();
  });

  it("error al confirmar: lo dice sobre los botones y no cierra", async () => {
    const onOpenChange = vi.fn();
    const r = render(
      <DarDeBajaDialog
        open
        onOpenChange={onOpenChange}
        nombre="Juan"
        onConfirmar={vi.fn().mockResolvedValue({ ok: false, error: "red" })}
      />,
    );
    await fireEvent.click(r.getByTestId("dar-baja-confirmar"));
    expect(r.getByTestId("dar-baja-error").textContent).toBe("No pudimos dar de baja a Juan. Intentá de nuevo.");
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });
});

describe("GOZS-1769 · ficha con rol COACH", () => {
  afterEach(() => useOrganizacion.setState(useOrganizacion.getInitialState(), true));

  it("Gherkin: un COACH abre la ficha → no ve «Dar de baja» ni «Editar perfil» (el head coach sí)", () => {
    const contexto = { esSuperadmin: false, veFinanzas: false, organizacionId: "org-gozs", organizacionNombre: "GOZS" };
    useOrganizacion.setState({ estado: "listo", contexto: { ...contexto, rol: "HEAD_COACH" } });
    const head = renderToStaticMarkup(<StudentDetail {...fichaProps(alumnoBase())} />);
    expect(head).toContain('data-testid="student-menu-dar-de-baja"');
    expect(head).toContain('data-testid="student-menu-editar-perfil"');
    useOrganizacion.setState({ contexto: { ...contexto, rol: "COACH" } });
    const coach = renderToStaticMarkup(<StudentDetail {...fichaProps(alumnoBase())} />);
    expect(coach).not.toContain('data-testid="student-menu-dar-de-baja"');
    expect(coach).not.toContain('data-testid="student-menu-editar-perfil"');
    expect(coach).toContain('data-testid="student-header-menu-trigger"');
  });
});

describe("GOZS-1374 · Baja y reactivación", () => {
  it("Gherkin: confirmar la baja → «De baja desde» con «Reactivar», sin «Dar de baja» en el menú y con el historial intacto", async () => {
    const htmlActivo = renderToStaticMarkup(<StudentDetail {...fichaProps(alumnoBase())} />);
    expect(htmlActivo).toContain('data-testid="student-menu-dar-de-baja"');
    expect(htmlActivo).not.toContain('data-testid="aviso-baja"');

    const res = await useCoachStudioStore.getState().cambiarEstadoCuentaAlumno(ALUMNO_ID, "BAJA_ADMINISTRATIVA");
    expect(res).toEqual({ ok: true });
    const deBaja = useCoachStudioStore.getState().alumnos.find((a) => a.id === ALUMNO_ID)!;
    expect(deBaja.estado_cuenta).toBe("BAJA_ADMINISTRATIVA");
    expect(deBaja.estado_membresia).toBe("BAJA");
    expect(deBaja.fecha_baja).not.toBeNull();
    expect(useCoachStudioStore.getState().planes).toEqual([PLAN]);

    const html = renderToStaticMarkup(<StudentDetail {...fichaProps(deBaja)} />);
    expect(html).toContain('data-testid="aviso-baja"');
    expect(html).toMatch(/De baja desde \d{1,2} [a-z]{3} \d{4}/);
    expect(html).toContain('data-testid="btn-reactivar"');
    expect(html).not.toContain('data-testid="student-menu-dar-de-baja"');

    // AND al tocar «Reactivar» vuelve a «Activos» sin fecha de baja.
    const r = render(<StudentDetail {...fichaProps(deBaja)} />);
    await fireEvent.click(r.getByTestId("btn-reactivar"));
    const reactivado = useCoachStudioStore.getState().alumnos.find((a) => a.id === ALUMNO_ID)!;
    expect(reactivado.estado_cuenta).toBe("ACTIVO");
    expect(reactivado.fecha_baja).toBeNull();
    expect(renderToStaticMarkup(<StudentDetail {...fichaProps(reactivado)} />)).not.toContain('data-testid="aviso-baja"');
  });

  // GOZS-1412 (decisión de Gabriel, 2026-12-12): el permiso financiero controla visibilidad, no operación.
  it("apoyo sin permiso financiero: igual ofrece «Dar de baja» y «Reactivar», con los montos en ***", () => {
    const apoyo = { profesor_apoyo_id: "apoyo-1374" };
    const viewer = { currentUserId: "apoyo-1374", currentUserRole: "ENTRENADOR", currentUserAccesoFinanciero: false };
    const activo = renderToStaticMarkup(<StudentDetail {...{ ...fichaProps(alumnoBase(apoyo)), ...viewer }} />);
    expect(activo).toContain('data-testid="student-menu-dar-de-baja"');
    expect(activo).toContain('data-testid="membresia-monto-oculto"');
    const deBaja = alumnoBase({ ...apoyo, estado_cuenta: "BAJA_ADMINISTRATIVA", fecha_baja: "2026-12-03T12:00:00Z" });
    const html = renderToStaticMarkup(<StudentDetail {...{ ...fichaProps(deBaja), ...viewer }} />);
    expect(html).toContain('data-testid="aviso-baja"');
    expect(html).toContain('data-testid="btn-reactivar"');
  });

  it("el propio alumno no se ofrece «Reactivar»", () => {
    const deBaja = alumnoBase({ estado_cuenta: "BAJA_ADMINISTRATIVA", fecha_baja: "2026-12-03T12:00:00Z" });
    const html = renderToStaticMarkup(
      <StudentDetail {...{ ...fichaProps(deBaja), currentUserId: ALUMNO_ID, currentUserRole: "ALUMNO" }} />,
    );
    expect(html).not.toContain('data-testid="btn-reactivar"');
    expect(html).not.toContain('data-testid="student-menu-dar-de-baja"');
  });

  it("sin conexión no da de baja ni toca el estado local (Studio no encola escrituras)", async () => {
    vi.stubGlobal("navigator", { onLine: false });
    try {
      const res = await useCoachStudioStore.getState().cambiarEstadoCuentaAlumno(ALUMNO_ID, "BAJA_ADMINISTRATIVA");
      expect(res).toEqual({ ok: false, error: "offline" });
      expect(useCoachStudioStore.getState().alumnos[0]!.estado_cuenta).toBe("ACTIVO");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("Directorio: el alumno de baja no está en Inicio ni en su cuenta; se ve en Alumnos, pestaña «Bajas»", () => {
    const otro = alumnoBase({ id: "alumno-1374-b", nombre_completo: "Ana Activa", email: "ana@ficticio.ar" });
    const deBaja = alumnoBase({ estado_cuenta: "BAJA_ADMINISTRATIVA", estado_membresia: "BAJA", fecha_baja: "2026-12-03T12:00:00Z" });
    const dataset = {
      alumnos: [otro, deBaja],
      planes: [],
      dias: [],
      ejerciciosEnRutina: [],
      ejercicios: [],
      contrataciones: [] as Contratacion[],
    } as unknown as LiveSupabaseDataset;
    const html = renderToStaticMarkup(<CoachStudioView initialDataset={dataset} coachName="Coach" />);
    const texto = (id: string) =>
      (html.match(new RegExp(`data-testid="${id}"[^>]*>([\\s\\S]*?)</button>`))?.[1] ?? "").replace(/<[^>]+>/g, "").trim();
    expect(texto("chip-filtro-todos")).toBe("Todos 1");
    const cuerpo = html.slice(html.indexOf('id="directorio-alumnos-body"'));
    expect(cuerpo).toContain("Ana Activa");
    expect(cuerpo).not.toContain("Juan Pérez");
    expect(cuerpo).toContain("Mostrando 1 de 1");
    // La salida a Alumnos está a la vista (la lista de Bajas y su cuenta: gestion-alumnos-gozs-1502.spec.tsx).
    expect(texto("directorio-ver-todos")).toBe("Ver todos los alumnos");
  });
});

describe("GOZS-1374 · ubicarPanelAyuda (colisiones del panel del «?»)", () => {
  it("390 px: con el «?» a la derecha, el panel se corre a la izquierda para no salirse", () => {
    const r = ubicarPanelAyuda({ top: 300, bottom: 344, left: 330 }, 160, { ancho: 390, alto: 844 });
    expect(r.width).toBe(352);
    expect(r.left).toBe(22);
    expect(r.left + r.width).toBeLessThanOrEqual(390 - 16);
    expect(r.top).toBe(350);
  });

  it("320 px: el panel se achica al viewport menos 16 px por lado", () => {
    const r = ubicarPanelAyuda({ top: 300, bottom: 344, left: 200 }, 160, { ancho: 320, alto: 640 });
    expect(r).toMatchObject({ width: 288, left: 16 });
  });

  it("1440 px con el «?» cerca del borde derecho: se alinea para terminar a 16 px del borde", () => {
    const r = ubicarPanelAyuda({ top: 400, bottom: 444, left: 1300 }, 160, { ancho: 1440, alto: 900 });
    expect(r.left + r.width).toBe(1440 - 16);
  });

  it("sin lugar abajo se abre arriba del botón", () => {
    const r = ubicarPanelAyuda({ top: 700, bottom: 744, left: 100 }, 160, { ancho: 768, alto: 800 });
    expect(r.top).toBe(700 - 6 - 160);
  });
});
