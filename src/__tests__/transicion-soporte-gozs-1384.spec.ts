import { describe, expect, it, vi } from "vitest";
import { desactivarTransicionesSinSoporte, esWebKit, soportaTransicionesDeStudio } from "@/lib/transicion-soporte";

const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36";
const CHROME_ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Mobile Safari/537.36";
const EDGE = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36 Edg/156.0.0.0";
const SAFARI_IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1";
const CHROME_IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/156.0.0.0 Mobile/15E148 Safari/604.1";
const SAFARI_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15";
const FIREFOX = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:150.0) Gecko/20100101 Firefox/150.0";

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
    expect(soportaTransicionesDeStudio(doc, css(), CHROME)).toBe(true);
    expect(desactivarTransicionesSinSoporte(doc, css(), CHROME)).toBe(false);
    doc.startViewTransition(() => {});
    expect(startViewTransition).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["sin view-transition-class", documento(), css("clase")],
    ["sin :active-view-transition-type", documento(), css("tipo")],
    ["sin style.viewTransitionClass (lo que escribe React)", documento({ claseEnStyle: false }), css()],
  ])("%s: startViewTransition lanza, así React cambia sin animar", (_caso, { doc, startViewTransition }, soporte) => {
    expect(soportaTransicionesDeStudio(doc, soporte, CHROME)).toBe(false);
    expect(desactivarTransicionesSinSoporte(doc, soporte, CHROME)).toBe(true);
    expect(() => doc.startViewTransition(() => {})).toThrow(DOMException);
    expect(startViewTransition).not.toHaveBeenCalled();
  });

  it("sin la API no hay nada que desactivar", () => {
    const { doc } = documento({ api: false });
    expect(soportaTransicionesDeStudio(doc, css(), CHROME)).toBe(false);
    expect(desactivarTransicionesSinSoporte(doc, css(), CHROME)).toBe(false);
    expect("startViewTransition" in doc).toBe(false);
  });

  it.each([
    ["Safari de iOS", SAFARI_IOS],
    ["Chrome de iOS (WebKit)", CHROME_IOS],
    ["Safari de macOS", SAFARI_MAC],
  ])("%s: aunque soporte todo, no anima (en el iPhone se mezclan las dos páginas)", (_caso, ua) => {
    const { doc, startViewTransition } = documento();
    expect(esWebKit(ua)).toBe(true);
    expect(soportaTransicionesDeStudio(doc, css(), ua)).toBe(false);
    expect(desactivarTransicionesSinSoporte(doc, css(), ua)).toBe(true);
    expect(() => doc.startViewTransition(() => {})).toThrow(DOMException);
    expect(startViewTransition).not.toHaveBeenCalled();
  });

  it.each([
    ["Chrome", CHROME],
    ["Chrome de Android", CHROME_ANDROID],
    ["Edge", EDGE],
    ["Firefox", FIREFOX],
  ])("%s no es WebKit: con soporte completo anima", (_caso, ua) => {
    const { doc } = documento();
    expect(esWebKit(ua)).toBe(false);
    expect(soportaTransicionesDeStudio(doc, css(), ua)).toBe(true);
  });
});
