import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GOZS-1490 · «Volver» de la ficha lleva a la pantalla de origen; sin origen (URL pegada en una pestaña
 * nueva) va a la lista de Inicio de Studio. El recorrido real en el navegador está en
 * tests/e2e/studio-ficha-volver-gozs-1490.e2e.ts.
 */

const pushes = vi.hoisted(() => ({ lista: [] as string[] }));

vi.mock("react", async (importOriginal) => {
  const mod = await importOriginal<typeof import("react")>();
  return { ...mod, startTransition: (fn: () => void) => fn(), addTransitionType: () => {} };
});

import { abrirFichaEnUrl, anotarOrigenFicha, cerrarFichaEnUrl, volverDeFicha } from "@/lib/ficha-en-url";

const ID = "a1490000-0000-4000-8000-000000000001";

/** Ventana mínima: location + history + scrollY, como la ve el helper. */
function ventana(href: string) {
  const w = {
    location: new URL(href),
    scrollY: 0,
    history: {
      pushState: (_s: unknown, _t: string, destino: string) => {
        pushes.lista.push(destino);
        w.location = new URL(destino, w.location.origin);
      },
    },
  };
  vi.stubGlobal("window", w);
  return w;
}

/** Simula `router.push` de Next: cambia la URL de la ventana y anota el destino. */
function irA(w: ReturnType<typeof ventana>) {
  return vi.fn((destino: string) => {
    w.location = new URL(destino, w.location.origin);
  });
}

describe("GOZS-1490 · Volver de la ficha a la pantalla de origen", () => {
  beforeEach(() => {
    pushes.lista = [];
  });
  afterEach(() => {
    // Deja el módulo sin origen para el siguiente caso.
    ventana(`http://localhost/studio?alumno=${ID}`);
    cerrarFichaEnUrl();
    vi.unstubAllGlobals();
  });

  it("desde Cobros: vuelve a la ruta de Cobros con su query, sin tocar el historial de /studio", () => {
    const w = ventana("http://localhost/studio/cobros?vista=tabla");
    anotarOrigenFicha();
    w.location = new URL(`http://localhost/studio?alumno=${ID}`);

    const push = irA(w);
    volverDeFicha(push);

    expect(push).toHaveBeenCalledExactlyOnceWith("/studio/cobros?vista=tabla");
    expect(pushes.lista).toEqual([]);
  });

  it("el origen se usa una sola vez: un segundo Volver (sin origen) cierra la ficha en /studio", () => {
    const w = ventana("http://localhost/studio/rutinas");
    anotarOrigenFicha();
    w.location = new URL(`http://localhost/studio?alumno=${ID}`);
    volverDeFicha(irA(w));

    w.location = new URL(`http://localhost/studio?alumno=${ID}`);
    const push = irA(w);
    volverDeFicha(push);

    expect(push).not.toHaveBeenCalled();
    expect(pushes.lista).toEqual(["/studio"]);
  });

  it("trampa · URL pegada en pestaña nueva (sin origen): va al Inicio de Studio, no a history.back()", () => {
    const w = ventana(`http://localhost/studio?alumno=${ID}`);
    const push = irA(w);
    volverDeFicha(push);

    expect(push).not.toHaveBeenCalled();
    expect(pushes.lista).toEqual(["/studio"]);
    expect(w.location.pathname + w.location.search).toBe("/studio");
  });

  it("abierta desde la lista de Inicio: Volver vuelve a la lista con sus filtros aunque antes se haya venido de otra sección", () => {
    const w = ventana("http://localhost/studio/cobros");
    anotarOrigenFicha();
    // Navegó a Inicio sin pasar por la ficha (por ejemplo, con el riel) y abrió un alumno desde la lista.
    w.location = new URL("http://localhost/studio?estado=nuevos");
    abrirFichaEnUrl(ID);

    const push = irA(w);
    volverDeFicha(push);

    expect(push).not.toHaveBeenCalled();
    expect(pushes.lista).toEqual([`/studio?estado=nuevos&alumno=${ID}`, "/studio?estado=nuevos"]);
  });

  it("desde Cobros y cambiando de alumno con el buscador dentro de la ficha: Volver sigue llevando a Cobros", () => {
    const w = ventana("http://localhost/studio/cobros");
    anotarOrigenFicha();
    w.location = new URL(`http://localhost/studio?alumno=${ID}`);
    abrirFichaEnUrl("otro-alumno");

    const push = irA(w);
    volverDeFicha(push);

    expect(push).toHaveBeenCalledExactlyOnceWith("/studio/cobros");
  });
});
