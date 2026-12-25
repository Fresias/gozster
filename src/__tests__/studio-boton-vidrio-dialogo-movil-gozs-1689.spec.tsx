import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * GOZS-1689 · S9: en iPhone la lente WebGL del botón de vidrio dejaba un halo blanco fuera de la forma
 * de «Crear Nuevo Plan» dentro del diálogo de planes. Dentro de un diálogo y bajo 768 px, StudioButton
 * dibuja el `Button` plano (mismo `data-testid`); fuera del diálogo o en pantalla ancha sigue el vidrio.
 *
 * El render es SSR (entorno node): `useSyncExternalStore` lee la instantánea del cliente para que el
 * ancho venga de `window.matchMedia`, como en el navegador.
 */
vi.mock("react", async (original) => {
  const real = await original<typeof import("react")>();
  const leerCliente = <T,>(_s: unknown, getSnapshot: () => T) => getSnapshot();
  return { ...real, default: { ...real, useSyncExternalStore: leerCliente }, useSyncExternalStore: leerCliente };
});

const { ProveedorVidrio, StudioButton, precargarVidrio } = await import("@/components/coach/glass");
const { Dialog, DialogContent } = await import("@/components/ui/dialog");

function fijarAncho(movil: boolean) {
  vi.stubGlobal("window", {
    matchMedia: (q: string) => ({ matches: movil && q === "(max-width: 767px)", addEventListener() {}, removeEventListener() {} }),
  });
}

const boton = <StudioButton data-testid="btn-crear-plan">Crear Nuevo Plan</StudioButton>;
const enDialogo = (nodo: React.ReactNode) =>
  renderToStaticMarkup(
    <ProveedorVidrio activo>
      <Dialog open>
        <DialogContent fullOnMobile layout="sections" aria-label="Planes">
          {nodo}
        </DialogContent>
      </Dialog>
    </ProveedorVidrio>,
  );
const sueltoConVidrio = (nodo: React.ReactNode) => renderToStaticMarkup(<ProveedorVidrio activo>{nodo}</ProveedorVidrio>);

/** El `<button>` con el testid, como lo ve el usuario. */
function botonCon(html: string, testId: string): string {
  const m = html.match(new RegExp(`<button[^>]*data-testid="${testId}"[^>]*>`));
  expect(m, `sin botón ${testId}`).not.toBeNull();
  return m![0];
}

describe("GOZS-1689 · botón de vidrio dentro de diálogos en celular", () => {
  beforeAll(async () => {
    await precargarVidrio();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("bajo 768 px, dentro del diálogo, «Crear Nuevo Plan» es el botón plano y conserva su data-testid", () => {
    fijarAncho(true);
    const b = botonCon(enDialogo(boton), "btn-crear-plan");
    expect(b).not.toContain("s-vidrio-boton");
    expect(b).toContain("s-btn");
  });

  it("en pantalla ancha, dentro del diálogo, sigue siendo de vidrio", () => {
    fijarAncho(false);
    expect(botonCon(enDialogo(boton), "btn-crear-plan")).toContain("s-vidrio-boton");
  });

  it("en celular, fuera de un diálogo, el vidrio no cambia", () => {
    fijarAncho(true);
    expect(botonCon(sueltoConVidrio(boton), "btn-crear-plan")).toContain("s-vidrio-boton");
  });
});
