import * as React from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, within } from "@/test-utils/no-demo-literals";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import type { PlanEntrenamiento, Perfil } from "@/types/database.types";

// GOZS-1591: Rutinas sin la pestaña "Biblioteca de Ejercicios", sin subtítulo redundante, sin pedir el
// catálogo y con la tarjeta que abre la rutina.

const red = vi.hoisted(() => ({
  catalogo: vi.fn(),
  version: vi.fn(),
  planes: vi.fn(),
}));

vi.mock("@/services/alumnos-service", async (original) => {
  const real = await original<typeof import("@/services/alumnos-service")>();
  return {
    ...real,
    fetchCatalogoEjercicios: red.catalogo,
    fetchVersionCatalogoEjercicios: red.version,
    fetchPlanesYCompartidosLazy: red.planes,
    fetchArbolRutinas: vi.fn().mockResolvedValue(null),
  };
});

vi.mock("@/components/coach/ejercicios-library-tab", async () => {
  const React = await import("react");
  return {
    EjerciciosLibraryTab: () => React.createElement("div", { "data-testid": "ejercicios-library-tab" }),
  };
});

// El constructor real es pesado: el doble muestra qué rutina abrió y si quedó en solo lectura.
vi.mock("@/components/coach/routine-builder/routine-builder-modal", async () => {
  const React = await import("react");
  return {
    RoutineBuilderModal: ({
      planInicial,
      soloLectura,
    }: {
      planInicial: PlanEntrenamiento | null;
      soloLectura?: boolean;
    }) =>
      React.createElement(
        "div",
        { "data-testid": "constructor-doble", "data-solo-lectura": String(Boolean(soloLectura)) },
        planInicial?.nombre ?? "nueva",
      ),
  };
});

import { RutinasLibrary } from "@/components/coach/rutinas-library";

const fecha = "2026-10-01T00:00:00Z";
const coach: Perfil = {
  id: "coach-1",
  nombre_completo: "Entrenadora Uno",
  email: "coach@example.com",
  rol: "ENTRENADOR",
  estado_membresia: "ACTIVA",
  profesor_asignado_id: null,
  fecha_baja: null,
  created_at: fecha,
  updated_at: fecha,
};
const alumno: Perfil = { ...coach, id: "alumno-1", nombre_completo: "Alumna Dos", rol: "ALUMNO" };

const plan = (p: Partial<PlanEntrenamiento> & { id: string; nombre: string }): PlanEntrenamiento => ({
  profesor_id: "coach-1",
  alumno_id: null,
  tipo: "PLANTILLA",
  estado: "ACTIVO",
  comentarios: null,
  fecha_inicio: fecha,
  fecha_fin: null,
  tags: [],
  created_at: fecha,
  updated_at: fecha,
  ...p,
});

const plantilla = plan({ id: "plan-plantilla", nombre: "Fuerza base" });
const deAlumno = plan({ id: "plan-alumno", nombre: "Hipertrofia de Alumna", tipo: "DE_ALUMNO", alumno_id: "alumno-1" });
const archivada = plan({
  id: "plan-archivada",
  nombre: "Bloque viejo",
  tipo: "DE_ALUMNO",
  alumno_id: "alumno-1",
  estado: "INACTIVO",
  fecha_fin: fecha,
});

const dataset = (extra: Partial<LiveSupabaseDataset> = {}): LiveSupabaseDataset => ({
  alumnos: [alumno],
  planes: [plantilla, deAlumno, archivada],
  dias: [],
  ejerciciosEnRutina: [],
  ejercicios: [],
  currentUserId: "coach-1",
  currentUserRol: "ENTRENADOR",
  ...extra,
});

beforeEach(() => {
  red.catalogo.mockReset().mockResolvedValue({ ejercicios: [], error: null });
  red.version.mockReset().mockResolvedValue("v1");
  red.planes.mockReset().mockResolvedValue({ planes: [plantilla], planesCompartidos: [], planesError: null });
});

const tarjetaDe = (v: ReturnType<typeof render>, nombre: string) =>
  v.getAllByTestId("rutina-item").find((li) => (li.textContent ?? "").includes(nombre))!;

describe("GOZS-1591 · Rutinas sin Biblioteca de Ejercicios", () => {
  it("GIVEN /studio/rutinas WHEN se abre THEN solo están las pestañas 'Rutinas y Plantillas' y 'Constructor visual'", () => {
    const v = render(<RutinasLibrary initialDataset={dataset()} />);
    expect(v.queryByTestId("tab-biblioteca-ejercicios")).toBeNull();
    expect(v.queryByText("Biblioteca de Ejercicios")).toBeNull();
    for (const tira of v.getAllByTestId("rutinas-main-nav-tabs")) {
      const nombres = within(tira)
        .getAllByRole("tab")
        .map((t) => (t.textContent ?? "").replace("(Biblioteca & Plantillas)", "").trim());
      expect(nombres).toEqual(["Rutinas y Plantillas", "Constructor visual"]);
    }
  });

  it("GIVEN la sección Rutinas WHEN se carga THEN no pide el catálogo ni renderiza la biblioteca ni su carga", () => {
    const v = render(<RutinasLibrary initialDataset={dataset({ catalogoPendiente: true })} />);
    expect(v.queryByTestId("ejercicios-library-tab")).toBeNull();
    expect(v.queryByText(/cargando ejercicios/i)).toBeNull();
    expect(red.catalogo).not.toHaveBeenCalled();
    expect(red.version).not.toHaveBeenCalled();
  });

  it("GIVEN un error al cargar las rutinas WHEN el entrenador toca Reintentar THEN relee las rutinas sin pedir el catálogo", async () => {
    const v = render(<RutinasLibrary initialDataset={dataset({ planes: [], planesError: "Sin red." })} />);
    fireEvent.click(v.getAllByTestId("btn-reintentar-carga-rutinas")[0]!);
    await vi.waitFor(() => expect(red.planes).toHaveBeenCalledTimes(1));
    expect(red.catalogo).not.toHaveBeenCalled();
    expect(red.version).not.toHaveBeenCalled();
  });

  it("GIVEN el encabezado WHEN se renderiza THEN no hay subtítulo que repita las pestañas", () => {
    const v = render(<RutinasLibrary initialDataset={dataset()} />);
    expect(v.getByRole("heading", { name: "Rutinas" })).toBeTruthy();
    expect(v.container.querySelector(".s-pag-cab__desc")).toBeNull();
    expect(v.queryByText(/Catálogo maestro de ejercicios/)).toBeNull();
    expect(v.queryByText(/Plantillas reutilizables/)).toBeNull();
  });
});

describe("GOZS-1591 · Click en la tarjeta abre la rutina", () => {
  it("GIVEN una plantilla WHEN el entrenador hace click en el cuerpo de la tarjeta THEN se abre esa rutina en el constructor", async () => {
    const v = render(<RutinasLibrary initialDataset={dataset()} />);
    expect(v.queryByTestId("constructor-doble")).toBeNull();
    const tarjeta = tarjetaDe(v, "Fuerza base");
    // El click en el texto de la tarjeta llega al `li` con ese texto como destino (burbujeo).
    const texto = within(tarjeta).getByText(/ejercicios?$/);
    fireEvent.click(tarjeta, { target: texto });
    const constructor = await vi.waitFor(() => v.getByTestId("constructor-doble"));
    expect(constructor.textContent).toBe("Fuerza base");
    expect(constructor.getAttribute("data-solo-lectura")).toBe("false");
  });

  it("GIVEN una rutina de alumno WHEN el entrenador hace click en el nombre THEN se abre esa rutina editable", async () => {
    const v = render(<RutinasLibrary initialDataset={dataset()} defaultSubTab="alumnos" />);
    fireEvent.click(v.getByTestId("rutina-abrir-plan-alumno"));
    const constructor = await vi.waitFor(() => v.getByTestId("constructor-doble"));
    expect(constructor.textContent).toBe("Hipertrofia de Alumna");
    expect(constructor.getAttribute("data-solo-lectura")).toBe("false");
  });

  it("GIVEN una rutina archivada WHEN el entrenador hace click en la tarjeta THEN se abre en solo lectura", async () => {
    const v = render(<RutinasLibrary initialDataset={dataset()} defaultSubTab="archivadas" />);
    const tarjeta = tarjetaDe(v, "Bloque viejo");
    fireEvent.click(tarjeta);
    const constructor = await vi.waitFor(() => v.getByTestId("constructor-doble"));
    expect(constructor.textContent).toBe("Bloque viejo");
    expect(constructor.getAttribute("data-solo-lectura")).toBe("true");
  });

  it("GIVEN la tarjeta de una plantilla WHEN el click viene de 'Asignar a alumno' o del menú THEN no abre el constructor", () => {
    const v = render(<RutinasLibrary initialDataset={dataset()} />);
    const tarjeta = tarjetaDe(v, "Fuerza base");
    fireEvent.click(tarjeta, { target: within(tarjeta).getByTestId("btn-asignar-plan-plantilla") });
    fireEvent.click(tarjeta, { target: within(tarjeta).getByTestId("rutina-acciones-btn") });
    // Un ítem del menú vive en un portal: el evento burbujea por React pero el destino está fuera del `li`.
    const itemEnPortal = v.container.ownerDocument?.createElement?.("div") ?? ({} as HTMLElement);
    fireEvent.click(tarjeta, { target: itemEnPortal });
    expect(v.queryByTestId("constructor-doble")).toBeNull();
  });
});
