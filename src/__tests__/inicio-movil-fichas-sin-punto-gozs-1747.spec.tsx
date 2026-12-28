import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { InicioMovil, type InicioMovilProps } from "@/components/coach/inicio/inicio-movil";

/**
 * GOZS-1747 · Inicio móvil: las 4 fichas (Vencida, Sin rutina, Sin entrenar, Al día) ya no llevan punto de
 * color. Se renderiza el componente y se verifica lo que ve el coach: cada ficha tiene solo número y rótulo,
 * y el estado activo y el filtro siguen igual.
 */
function props(over: Partial<InicioMovilProps> = {}): InicioMovilProps {
  return {
    cargando: false,
    enLinea: true,
    molestias: [],
    cuotas: [{ alumnoId: "v1", alumnoNombre: "Vera Uno", fechaVencimiento: "2026-12-01" }],
    sinRutina: [{ alumnoId: "r1", alumnoNombre: "Rita Sinplan" }],
    sinEntrenar: [{ alumnoId: "e1", alumnoNombre: "Eze Quieto", ultimoEntreno: "2026-12-01" }],
    alDia: Array.from({ length: 7 }, (_, i) => ({ alumnoId: `a-${i}`, alumnoNombre: `Aldia ${i}` })),
    activos: 10,
    veCuotas: true,
    cobrado: 75_000,
    porCobrar: 50_000,
    cobrosPorCobrar: [],
    cobrosCobrados: [],
    onSelectAlumno: vi.fn(),
    onRenovar: vi.fn(),
    onAsignarRutina: vi.fn(),
    onEscribirle: vi.fn(),
    onVerAlumnos: vi.fn(),
    ...over,
  };
}

const FICHAS = ["cuota", "sin_rutina", "sin_entrenar", "al_dia"] as const;
const ficha = (c: HTMLElement, f: string) => c.querySelector<HTMLButtonElement>(`[data-testid="inicio-ficha-${f}"]`)!;
/** Clases de los hijos directos de la ficha: lo único que se dibuja adentro. */
const piezas = (b: HTMLElement) => Array.from(b.children, (h) => h.getAttribute("class"));

describe("GOZS-1747 · fichas sin punto de color", () => {
  it("TRAMPA GIVEN alumnos en las 4 fichas WHEN se renderiza la barra THEN ninguna ficha tiene punto: solo número y rótulo", () => {
    const { container } = render(<InicioMovil {...props()} />);
    expect(container.querySelectorAll(".s-inicio-ficha__punto")).toHaveLength(0);
    for (const f of FICHAS) {
      expect(piezas(ficha(container, f))).toEqual(["s-inicio-ficha__valor s-t-num", "s-inicio-ficha__rotulo"]);
    }
    expect(ficha(container, "cuota").textContent).toBe("1Vencida");
    expect(ficha(container, "sin_rutina").textContent).toBe("1Sin rutina");
    expect(ficha(container, "sin_entrenar").textContent).toBe("1Sin entrenar");
    expect(ficha(container, "al_dia").textContent).toBe("70%Al día");
  });

  it("GIVEN una ficha activa o en 0 THEN se distingue por aria-pressed y su número, y el filtro al tocar no cambia", () => {
    const { container } = render(<InicioMovil {...props({ sinEntrenar: [] })} />);
    expect(ficha(container, "sin_entrenar").textContent).toBe("0Sin entrenar");
    fireEvent.click(ficha(container, "sin_rutina"));
    expect(ficha(container, "sin_rutina").getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector('[data-testid="inicio-titulo"]')!.textContent).toContain("Sin rutina");
    expect(container.querySelectorAll(".s-inicio-ficha__punto")).toHaveLength(0);
    fireEvent.click(ficha(container, "sin_rutina"));
    expect(ficha(container, "sin_rutina").getAttribute("aria-pressed")).toBe("false");
  });
});
