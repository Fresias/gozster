// @vitest-environment jsdom
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RielVidrio } from "@/components/coach/glass/vidrio/armazon";
import { Home } from "@/components/ui/icons";

/** El riel memoriza sus destinos: un botón que no se redibuja tiene que llamar igual a la última función recibida. */
const riel = (onSelect: () => void, onIntencion: () => void, cuenta = 0) => (
  <RielVidrio
    grupos={[{ rotulo: "Alumnos", destinos: [{ id: "a", etiqueta: "Alumnos", icono: <Home />, cuenta, onSelect, onIntencion, "data-testid": "destino" }] }]}
    cuenta={{ iniciales: "CO", nombre: "coach", estado: "Sincronizado", onCerrarSesion: () => {} }}
    fijo={false}
    onFijoChange={() => {}}
    puedeFijar={false}
  />
);

let raiz: Root;
let caja: HTMLElement;
const dibujar = (nodo: React.ReactElement) => act(async () => raiz.render(nodo));
const destino = () => caja.querySelector<HTMLElement>('[data-testid="destino"]')!;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  caja = document.body.appendChild(document.createElement("div"));
  raiz = createRoot(caja);
});

afterEach(async () => {
  await act(async () => raiz.unmount());
  caja.remove();
  vi.unstubAllGlobals();
});

describe("riel de vidrio memorizado", () => {
  it("con funciones nuevas y el mismo dibujo, el clic y la intención llaman a las nuevas", async () => {
    const viejas = [vi.fn(), vi.fn()] as const;
    const nuevas = [vi.fn(), vi.fn()] as const;
    await dibujar(riel(...viejas));
    await dibujar(riel(...nuevas));
    await act(async () => destino().focus());
    await act(async () => destino().click());
    expect(nuevas[0]).toHaveBeenCalledTimes(1);
    expect(nuevas[1]).toHaveBeenCalled();
    expect(viejas[0]).not.toHaveBeenCalled();
    expect(viejas[1]).not.toHaveBeenCalled();
  });

  it("si cambia la cuenta, el destino se redibuja", async () => {
    await dibujar(riel(vi.fn(), vi.fn(), 1));
    await dibujar(riel(vi.fn(), vi.fn(), 7));
    expect(destino().textContent).toContain("7");
  });
});
