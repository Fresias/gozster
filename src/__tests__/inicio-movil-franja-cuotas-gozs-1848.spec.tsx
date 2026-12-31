import * as React from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { InicioMovil, type InicioMovilProps } from "@/components/coach/inicio/inicio-movil";
import { agruparCuotas, type CuotasPorEstado } from "@/components/coach/inicio/franja-cuotas";

/**
 * GOZS-1848 · Franja «Cuotas» del Inicio en el celular (rescate del medidor de Duet `Studio-movil-inicio`).
 * Se renderiza el Inicio y se verifica lo que ve el coach: los 4 números, que tocar uno muestra quiénes son
 * en la misma pantalla, y los estados carga, vacío y sin conexión.
 */
const cuotas: CuotasPorEstado = {
  al_dia: [
    { alumnoId: "a1", alumnoNombre: "Ana Fernández" },
    { alumnoId: "a2", alumnoNombre: "Bruno García" },
    { alumnoId: "a3", alumnoNombre: "Carla López" },
  ],
  por_vencer: [{ alumnoId: "p1", alumnoNombre: "Diego Ruiz" }],
  vencida: [
    { alumnoId: "v1", alumnoNombre: "Elena Sosa" },
    { alumnoId: "v2", alumnoNombre: "Fermín Díaz" },
  ],
  sin_plan: [],
};

function props(over: Partial<InicioMovilProps> = {}): InicioMovilProps {
  return {
    cargando: false,
    enLinea: true,
    molestias: [],
    cuotas: [],
    sinRutina: [],
    sinEntrenar: [],
    alDia: [],
    activos: 6,
    veCuotas: true,
    cobrado: 75_000,
    porCobrar: 50_000,
    cobrosPorCobrar: [],
    cobrosCobrados: [],
    cuotasPorEstado: cuotas,
    onSelectAlumno: vi.fn(),
    onRenovar: vi.fn(),
    onAsignarRutina: vi.fn(),
    onEscribirle: vi.fn(),
    onVerAlumnos: vi.fn(),
    ...over,
  };
}

const $ = (c: HTMLElement, id: string) => c.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const personas = (c: HTMLElement) =>
  Array.from(c.querySelectorAll('[data-testid="inicio-cuotas-persona"]'), (b) => b.textContent);

describe("GOZS-1848 · franja de cuotas en el Inicio del celular", () => {
  it("muestra los 4 números con su rótulo, sin lista desplegada", () => {
    const { container } = render(<InicioMovil {...props()} />);
    const franja = $(container, "inicio-cuotas")!;
    expect(franja).not.toBeNull();
    const numeros = Array.from(franja.querySelectorAll(".s-inicio-cuotas__numero"), (b) => b.textContent);
    expect(numeros).toEqual(["3Al día", "1Por vencer", "2Vencida", "0Sin plan"]);
    expect($(container, "inicio-cuotas-quienes")).toBeNull();
    expect(franja.textContent).toContain("Tocá un número para ver quiénes son.");
  });

  it("al tocar un número muestra quiénes son, en la misma pantalla; tocarlo otra vez lo oculta", () => {
    const onSelectAlumno = vi.fn();
    const { container } = render(<InicioMovil {...props({ onSelectAlumno })} />);
    fireEvent.click($(container, "inicio-cuotas-vencida")!);
    expect($(container, "inicio-cuotas-vencida")!.getAttribute("aria-expanded")).toBe("true");
    expect($(container, "inicio-cuotas-quienes")!.textContent).toContain("Vencida · 2 alumnos");
    expect(personas(container)).toEqual(["Elena Sosa", "Fermín Díaz"]);
    // El Inicio sigue a la vista: no se abrió otra pantalla ni una hoja.
    expect($(container, "inicio-movil")).not.toBeNull();
    expect($(container, "inicio-fichas")).not.toBeNull();

    fireEvent.click($(container, "inicio-cuotas-por_vencer")!);
    expect(personas(container)).toEqual(["Diego Ruiz"]);
    expect($(container, "inicio-cuotas-vencida")!.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(container.querySelector<HTMLElement>('[data-testid="inicio-cuotas-persona"]')!);
    expect(onSelectAlumno).toHaveBeenCalledWith("p1");

    fireEvent.click($(container, "inicio-cuotas-por_vencer")!);
    expect($(container, "inicio-cuotas-quienes")).toBeNull();
  });

  it("un número en 0 dice que no hay nadie", () => {
    const { container } = render(<InicioMovil {...props()} />);
    fireEvent.click($(container, "inicio-cuotas-sin_plan")!);
    expect($(container, "inicio-cuotas-nadie")!.textContent).toBe("Nadie con cuota «Sin plan».");
  });

  it("vacío: sin alumnos con cuota, lo dice y no muestra números", () => {
    const vacio: CuotasPorEstado = { al_dia: [], por_vencer: [], vencida: [], sin_plan: [] };
    const { container } = render(<InicioMovil {...props({ cuotasPorEstado: vacio })} />);
    expect($(container, "inicio-cuotas-vacio")!.textContent).toBe("Todavía no hay alumnos con cuota para mostrar.");
    expect(container.querySelector(".s-inicio-cuotas__numero")).toBeNull();
  });

  it("carga: esqueleto de la franja en lugar de los números", () => {
    const { container } = render(<InicioMovil {...props({ cargando: true })} />);
    expect($(container, "inicio-cuotas-cargando")).not.toBeNull();
    expect($(container, "inicio-cuotas")).toBeNull();
  });

  it("sin conexión: la franja sigue usable con los datos guardados (solo lee)", () => {
    const { container } = render(<InicioMovil {...props({ enLinea: false })} />);
    expect($(container, "inicio-movil-offline")).not.toBeNull();
    const alDia = $(container, "inicio-cuotas-al_dia") as HTMLButtonElement;
    expect(alDia.disabled).toBe(false);
    fireEvent.click(alDia);
    expect(personas(container)).toEqual(["Ana Fernández", "Bruno García", "Carla López"]);
  });

  it("sin permiso de finanzas no hay franja (ni esqueleto)", () => {
    const { container } = render(<InicioMovil {...props({ veCuotas: false })} />);
    expect($(container, "inicio-cuotas")).toBeNull();
    const { container: c2 } = render(<InicioMovil {...props({ veCuotas: false, cargando: true })} />);
    expect($(c2, "inicio-cuotas-cargando")).toBeNull();
  });
});

describe("GOZS-1848 · agruparCuotas", () => {
  it("lleva el estado del directorio a la franja, ordena por nombre y deja afuera EN_PAUSA", () => {
    const estado: Record<string, string> = { z: "AL_DIA", b: "AL_DIA", p: "PENDIENTE", v: "VENCIDA", s: "SIN_PLAN", e: "EN_PAUSA" };
    const alumnos = Object.keys(estado).map((id) => ({ id, nombre_completo: id === "z" ? "Zoe" : id === "b" ? "Beto" : id }));
    const g = agruparCuotas(alumnos, (a) => estado[a.id]);
    expect(g.al_dia.map((a) => a.alumnoNombre)).toEqual(["Beto", "Zoe"]);
    expect(g.por_vencer.map((a) => a.alumnoId)).toEqual(["p"]);
    expect(g.vencida.map((a) => a.alumnoId)).toEqual(["v"]);
    expect(g.sin_plan.map((a) => a.alumnoId)).toEqual(["s"]);
  });
});

describe("GOZS-1848 · hoja de la franja", () => {
  const css = readFileSync(join(process.cwd(), "src/app/(coach)/studio/v3/19-inicio-movil.css"), "utf8");
  const franja = css.slice(css.indexOf("GOZS-1848"));

  it("la franja usa solo rem y tokens: sin hex, rgba ni px", () => {
    const reglas = franja.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(reglas).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(reglas).not.toMatch(/rgba?\(/i);
    expect(reglas).not.toMatch(/\d+px\b/);
  });

  it("el pulso del esqueleto declara su par de movimiento reducido junto al @keyframes", () => {
    const i = css.indexOf("@keyframes s-inicio-pulso");
    expect(css.slice(i, i + 300)).toMatch(/prefers-reduced-motion: reduce\)[\s\S]*\.s-inicio-esqueleto \{ animation: none; \}/);
  });
});
