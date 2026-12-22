import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));

import { fireEvent, render, within } from "@/test-utils/no-demo-literals";
import { ProveedorVidrio, precargarVidrio } from "@/components/coach/glass";
import { StudentDetail } from "@/components/coach/student-detail";
import { RegistroAgrupado } from "@/components/coach/student-detail/registro-agrupado";
import { agruparPorEjercicio, agruparSeriesDeSesion } from "@/lib/registro-agrupado";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { Perfil } from "@/types/database.types";
import type { HistoricalLoadEntry } from "@/types/historial";

/**
 * GOZS-1698 · Registro (Studio) agrupado por ejercicio y por sesión (diseño B de GOZS-1697).
 * Antes cada sesión era una grilla con los ejercicios intercalados y el nombre repetido en cada serie.
 */
const SENT = "e-sentadilla";
const PRESS = "e-press";

const serie = (sesion: string, ej: string, nombre: string, n: number, peso: number | null, reps: number, rpe?: number) => ({
  id: `${sesion}-${ej}-${n}`,
  sesion_id: sesion,
  ejercicio_id: ej,
  ejercicioNombre: nombre,
  numero_serie: n,
  peso_kg: peso,
  reps_hechas: reps,
  rpe_real: rpe ?? null,
  completada: true,
});

const sesion = (id: string, dia: number, series: ReturnType<typeof serie>[]): HistoricalLoadEntry =>
  ({
    sesion: { id, fecha: new Date(Date.UTC(2026, 11, dia, 18)).toISOString(), dia_id: null, duracion_minutos: 60 },
    series,
    plan: { id: "plan-1", nombre: "Fuerza" },
  }) as unknown as HistoricalLoadEntry;

// Ejercicios intercalados dentro de cada sesión, como llegan hoy.
const HISTORIAL: HistoricalLoadEntry[] = [
  sesion("s3", 12, [
    serie("s3", SENT, "Sentadilla", 1, 100, 5, 8),
    serie("s3", PRESS, "Press de banca", 1, 70, 8),
    serie("s3", SENT, "Sentadilla", 2, 105, 3, 9),
  ]),
  sesion("s2", 8, [serie("s2", PRESS, "Press de banca", 1, 67.5, 8), serie("s2", SENT, "Sentadilla", 1, 95, 5)]),
  sesion("s1", 4, [serie("s1", SENT, "Sentadilla", 1, 90, 5)]),
];

beforeAll(async () => {
  await precargarVidrio();
});

describe("agruparPorEjercicio", () => {
  it("junta el mismo ejercicio de varias sesiones en un solo grupo, sesiones de la más nueva a la más vieja", () => {
    const grupos = agruparPorEjercicio(HISTORIAL);
    expect(grupos.map((g) => g.id)).toEqual([SENT, PRESS]);
    const sent = grupos[0]!;
    expect(sent.sesiones.map((s) => s.sesionId)).toEqual(["s3", "s2", "s1"]);
    expect(sent.sesiones[0]!.series.map((s) => s.peso_kg)).toEqual([100, 105]);
    expect(sent.mejorPeso).toBe(105);
    expect(sent.ultimoPeso).toBe(105);
    expect(sent.evolucion).toEqual([90, 95, 105]);
  });

  it("ordena los ejercicios por la fecha de su última sesión, no por el orden de llegada", () => {
    const grupos = agruparPorEjercicio([
      sesion("a", 1, [serie("a", "e-viejo", "Remo", 1, 50, 10)]),
      sesion("b", 20, [serie("b", "e-nuevo", "Dominadas", 1, 10, 6)]),
    ]);
    expect(grupos.map((g) => g.nombre)).toEqual(["Dominadas", "Remo"]);
  });

  it("sin ejercicio_id agrupa por nombre; sin kilos (movilidad) no inventa un peso", () => {
    const s = serie("m", "", "Plancha", 1, null, 3);
    const grupos = agruparPorEjercicio([sesion("m", 2, [s, { ...s, id: "m2", numero_serie: 2 }])]);
    expect(grupos).toHaveLength(1);
    expect(grupos[0]!.sesiones[0]!.series).toHaveLength(2);
    expect(grupos[0]!.mejorPeso).toBeNull();
    expect(grupos[0]!.evolucion).toEqual([]);
  });

  it("«Por sesión»: un renglón por ejercicio con sus series, sin intercalar", () => {
    const filas = agruparSeriesDeSesion(HISTORIAL[0]!.series);
    expect(filas.map((f) => [f.nombre, f.series.length])).toEqual([
      ["Sentadilla", 2],
      ["Press de banca", 1],
    ]);
  });
});

describe("RegistroAgrupado (vidrio apagado)", () => {
  const vista = (entries = HISTORIAL, total = entries.length) =>
    render(<RegistroAgrupado entries={entries} totalSinFiltro={total} onVerTodas={vi.fn()} />);

  it("TRAMPA: un encabezado por ejercicio aunque se haya hecho en varias sesiones; el primero abierto con sus sesiones", () => {
    const r = vista();
    const sent = r.getByTestId(`registro-ejercicio-${SENT}`);
    const press = r.getByTestId(`registro-ejercicio-${PRESS}`);
    // «Sentadilla» aparece una sola vez como encabezado, no en cada serie.
    expect(r.container.querySelectorAll('[role="listitem"]')).toHaveLength(2);
    expect(sent.querySelector("button")!.getAttribute("aria-expanded")).toBe("true");
    expect(press.querySelector("button")!.getAttribute("aria-expanded")).toBe("false");
    // Las 3 sesiones de Sentadilla, la más nueva arriba, con sus series en chips.
    const filas = [...sent.querySelectorAll('[data-testid="registro-sesion-fila"]')].map((f) => f.textContent ?? "");
    expect(filas).toHaveLength(3);
    expect(filas[0]).toContain("100×5");
    expect(filas[0]).toContain("@8");
    expect(filas[0]).toContain("105×3");
    expect(filas[2]).toContain("90×5");
    // Encabezado: sesiones, mejor marca, mini-línea y último peso.
    const encabezado = sent.querySelector("button")!.textContent ?? "";
    expect(encabezado).toContain("Sentadilla");
    expect(encabezado).toContain("3 sesiones");
    expect(encabezado).toContain("mejor 105 kg");
    expect(within(sent).getAllByRole("img", { name: "Evolución del peso máximo" }).length).toBeGreaterThan(0);
  });

  it("al abrir otro ejercicio se ven sus sesiones; el contenido cerrado no se monta", () => {
    const r = vista();
    const press = r.getByTestId(`registro-ejercicio-${PRESS}`);
    expect(press.querySelectorAll('[data-testid="registro-sesion-fila"]')).toHaveLength(0);
    fireEvent.click(press.querySelector("button")!);
    const abierto = r.getByTestId(`registro-ejercicio-${PRESS}`);
    expect(abierto.querySelector("button")!.getAttribute("aria-expanded")).toBe("true");
    const filas = [...abierto.querySelectorAll('[data-testid="registro-sesion-fila"]')].map((f) => f.textContent ?? "");
    expect(filas).toHaveLength(2);
    expect(filas[0]).toContain("70×8");
    expect(filas[1]).toContain("67.5×8");
  });

  it("con muchas sesiones muestra 5 (3 en móvil) y «Ver N más» las abre en el mismo lugar", () => {
    const muchas = Array.from({ length: 8 }, (_, i) => sesion(`m${i}`, 1 + i, [serie(`m${i}`, SENT, "Sentadilla", 1, 80 + i, 5)]));
    const r = vista(muchas);
    const ej = () => r.getByTestId(`registro-ejercicio-${SENT}`);
    expect(ej().querySelectorAll('[data-testid="registro-sesion-fila"]')).toHaveLength(5);
    const boton = [...ej().querySelectorAll("button")].find((b) => (b.textContent ?? "").includes("más"))!;
    expect(boton.textContent).toContain("Ver 3 más");
    expect(boton.textContent).toContain("Ver 5 más");
    fireEvent.click(boton);
    expect(ej().querySelectorAll('[data-testid="registro-sesion-fila"]')).toHaveLength(8);
  });

  it("con 30 ejercicios o más muestra los 10 primeros y «Ver todos»", () => {
    const muchos = Array.from({ length: 30 }, (_, i) => sesion(`x${i}`, 1 + (i % 28), [serie(`x${i}`, `e-${i}`, `Ejercicio ${i}`, 1, 20, 10)]));
    const r = vista(muchos);
    expect(r.container.querySelectorAll('[role="listitem"]')).toHaveLength(10);
    const verTodos = r.getByText(/Ver todos \(30\)/);
    fireEvent.click(verTodos.closest("button") ?? verTodos);
    expect(r.container.querySelectorAll('[role="listitem"]')).toHaveLength(30);
  });

  it("sin registros muestra el vacío del diseño", () => {
    const r = vista([], 0);
    expect(r.getByTestId("registro-vacio").textContent).toContain("Todavía no hay registros");
    expect(r.container.querySelectorAll('[role="listitem"]')).toHaveLength(0);
  });

  it("con el filtro de rutina sin resultados ofrece «Ver todas»", () => {
    const onVerTodas = vi.fn();
    const r = render(<RegistroAgrupado entries={[]} totalSinFiltro={3} onVerTodas={onVerTodas} />);
    const vacio = r.getByTestId("registro-filtro-vacio");
    expect(vacio.textContent).toContain("No hay sesiones registradas para este filtro de rutina.");
    fireEvent.click(vacio.querySelector("button")!);
    expect(onVerTodas).toHaveBeenCalledTimes(1);
  });
});

describe("RegistroAgrupado · vista «Por sesión»", () => {
  it("el toggle cambia a tarjetas por sesión, con un renglón por ejercicio", () => {
    const r = render(<RegistroAgrupado entries={HISTORIAL} totalSinFiltro={3} />);
    const tab = r.getByText("Por sesión");
    fireEvent.click(tab.closest("button") ?? tab);
    const tarjetas = r.container.querySelectorAll('[data-testid="registro-sesion-tarjeta"]');
    expect(tarjetas).toHaveLength(3);
    const renglones = [...tarjetas[0]!.querySelectorAll('[data-testid="registro-sesion-ejercicio"]')].map((f) => f.textContent ?? "");
    expect(renglones).toHaveLength(2);
    expect(renglones[0]).toContain("Sentadilla");
    expect(renglones[0]).toContain("100×5");
    expect(renglones[0]).toContain("105×3");
    expect(renglones[1]).toContain("Press de banca");
    expect(r.container.querySelectorAll('[role="listitem"]')).toHaveLength(0);
  });
});

describe("RegistroAgrupado (vidrio prendido)", () => {
  it("usa el acordeón de vidrio en pastillas, con el primero abierto y los testid por ejercicio", () => {
    const html = renderToStaticMarkup(
      <ProveedorVidrio activo>
        <RegistroAgrupado entries={HISTORIAL} totalSinFiltro={3} />
      </ProveedorVidrio>,
    );
    expect(html).toContain("data-glass-accordion");
    expect(html).toContain(`data-testid="registro-ejercicio-${SENT}"`);
    expect(html).toContain(`data-testid="registro-ejercicio-${PRESS}"`);
    // Las cifras del ejercicio abierto van sobre superficie sólida, no sobre el vidrio.
    expect(html).toContain("bg-[var(--s-surface)]");
    expect(html).toContain("105×3");
  });
});

describe("Ficha del alumno · pestaña Registros", () => {
  it("TRAMPA: el entrenador abre el Registro y ve cada ejercicio agrupado una vez, con sus sesiones", () => {
    const alumno = { id: "00000000-0000-4000-8000-000000001698", nombre_completo: "Alumna Registro", rol: "ALUMNO" } as Perfil;
    useCoachStudioStore.setState({ isLiveDatabase: false, historialCargas: {} });
    const r = render(
      <StudentDetail
        alumno={alumno}
        activeTab="registros_sesiones"
        onTabChange={vi.fn()}
        onBack={vi.fn()}
        rutinaActiva={null}
        historialPlanes={[]}
        dias={[]}
        ejerciciosEnRutina={[]}
        ejerciciosCatalogo={[]}
        historialCargas={HISTORIAL}
        onOpenHistoricalLoads={vi.fn()}
        onClonarUltimaRutina={vi.fn().mockResolvedValue(null)}
        isOffline={false}
        cuestionario={null}
      />,
    );
    // Se conserva el panel que usan los E2E.
    expect(r.container.querySelectorAll('[data-testid="panel-registros-sesiones"]').length).toBeGreaterThan(0);
    // Un solo grupo de Sentadilla, con sus 3 sesiones (antes: suelta en 3 tarjetas, intercalada con Press).
    const grupos = r.container.querySelectorAll(`[data-testid="registro-ejercicio-${SENT}"]`);
    expect(grupos).toHaveLength(1);
    expect(grupos[0]!.querySelectorAll('[data-testid="registro-sesion-fila"]')).toHaveLength(3);
    expect(r.container.querySelectorAll(`[data-testid="registro-ejercicio-${PRESS}"]`)).toHaveLength(1);
  });
});
