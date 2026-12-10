import { describe, expect, it, vi } from "vitest";
import { desactivarTransicionesSinSoporte, soportaTransicionesDeStudio } from "@/lib/transicion-soporte";

/** Documento mínimo: la API de transición y el `style` donde React escribe la clase. */
function documento({ api = true, claseEnStyle = true } = {}) {
  const startViewTransition = vi.fn(() => ({ ready: Promise.resolve() }));
  const style: Record<string, string> = claseEnStyle ? { viewTransitionClass: "" } : {};
  const doc = { documentElement: { style }, ...(api ? { startViewTransition } : {}) } as unknown as Document;
  return { doc, startViewTransition };
}

const css = (falta?: "clase" | "tipo") => ({
  supports: (prop: string) =>
    !(falta === "clase" && prop.includes("view-transition-class")) &&
    !(falta === "tipo" && prop.includes("active-view-transition-type")),
});

describe("GOZS-1384 · transiciones de vista solo con soporte completo", () => {
  it("con API, clase y tipo, la deja como está", () => {
    const { doc, startViewTransition } = documento();
    expect(soportaTransicionesDeStudio(doc, css())).toBe(true);
    expect(desactivarTransicionesSinSoporte(doc, css())).toBe(false);
    doc.startViewTransition(() => {});
    expect(startViewTransition).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["sin view-transition-class", documento(), css("clase")],
    ["sin :active-view-transition-type", documento(), css("tipo")],
    ["sin style.viewTransitionClass (lo que escribe React)", documento({ claseEnStyle: false }), css()],
  ])("%s: startViewTransition lanza, así React cambia sin animar", (_caso, { doc, startViewTransition }, soporte) => {
    expect(soportaTransicionesDeStudio(doc, soporte)).toBe(false);
    expect(desactivarTransicionesSinSoporte(doc, soporte)).toBe(true);
    expect(() => doc.startViewTransition(() => {})).toThrow(DOMException);
    expect(startViewTransition).not.toHaveBeenCalled();
  });

  it("sin la API no hay nada que desactivar", () => {
    const { doc } = documento({ api: false });
    expect(soportaTransicionesDeStudio(doc, css())).toBe(false);
    expect(desactivarTransicionesSinSoporte(doc, css())).toBe(false);
    expect("startViewTransition" in doc).toBe(false);
  });
});
