// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SCRIPT_CLIC_TEMPRANO, repetirClicTemprano } from "@/components/coach/glass/clic-temprano";

/** Clic antes de hidratar, con el vidrio prendido: se anota y se repite una vez sobre el mismo botón. */
describe("vidrio · clic temprano", () => {
  let cuadros: FrameRequestCallback[] = [];
  const correrCuadro = () => cuadros.splice(0).forEach((f) => f(0));
  const boton = (id: string) => document.getElementById(id) as HTMLButtonElement;
  const hidratar = (el: HTMLElement) => Object.assign(el, { __reactProps$prueba: {} });

  beforeEach(() => {
    cuadros = [];
    vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => cuadros.push(f));
    document.body.innerHTML =
      '<div class="theme-studio"><button id="mensajes"><i id="icono"></i></button><button id="tema"></button><a id="enlace" href="#x">x</a></div><button id="afuera"></button>';
    new Function(SCRIPT_CLIC_TEMPRANO)();
  });

  it("repite el último botón tocado cuando React ya lo tomó, y una sola vez", () => {
    const alClic = vi.fn();
    boton("tema").click();
    document.getElementById("icono")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    repetirClicTemprano();
    boton("mensajes").addEventListener("click", alClic);
    correrCuadro();
    expect(alClic).not.toHaveBeenCalled();
    hidratar(boton("mensajes"));
    correrCuadro();
    expect(alClic).toHaveBeenCalledTimes(1);
    repetirClicTemprano();
    correrCuadro();
    expect(alClic).toHaveBeenCalledTimes(1);
  });

  it("un enlace, algo de afuera o un botón que ya no está no se repiten", () => {
    const alClic = vi.spyOn(HTMLElement.prototype, "click");
    boton("mensajes").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    document.getElementById("enlace")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    repetirClicTemprano();
    correrCuadro();
    new Function(SCRIPT_CLIC_TEMPRANO)();
    boton("afuera").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    repetirClicTemprano();
    correrCuadro();
    new Function(SCRIPT_CLIC_TEMPRANO)();
    boton("mensajes").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    boton("mensajes").remove();
    repetirClicTemprano();
    correrCuadro();
    expect(alClic).not.toHaveBeenCalled();
    alClic.mockRestore();
  });
});
