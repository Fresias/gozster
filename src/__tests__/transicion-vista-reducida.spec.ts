import { describe, expect, it, vi } from "vitest";
import {
  cancelarResidualesTransicionVista,
  limpiarTransicionesVistaSiReduce,
} from "@/lib/transicion-vista-reducida";

/**
 * GOZS-1380 · Con «reducir movimiento», las animaciones de 0 ms que React deja sobre `<html>` al terminar una
 * transición de vista se cancelan; sin la preferencia, nada cambia. El navegador real lo mide el E2E
 * `studio-remedicion-fase4-gozs-1380.e2e.ts`; acá, el contrato con dobles del documento.
 */

interface AnimacionFalsa {
  playState: string;
  effect: { pseudoElement: string | null };
  cancel: () => void;
}

function animacion(pseudoElement: string | null, playState = "finished"): AnimacionFalsa {
  const a: AnimacionFalsa = { playState, effect: { pseudoElement }, cancel: vi.fn(() => (a.playState = "idle")) };
  return a;
}

function entorno(reduce: boolean) {
  let animaciones: AnimacionFalsa[] = [];
  let activa = false;
  let terminar: () => Promise<void> = () => Promise.resolve();
  const startViewTransition = vi.fn(() => {
    activa = true;
    // React crea sus animaciones de 0 ms sobre la raíz durante la transición.
    animaciones.push(animacion("::view-transition-group(root)"), animacion("::view-transition"));
    let resolver: () => void = () => {};
    const finished = new Promise<void>((r) => (resolver = r));
    terminar = () => {
      activa = false;
      resolver();
      return finished;
    };
    return { finished, ready: Promise.resolve(), updateCallbackDone: Promise.resolve(), skipTransition: () => {} };
  });
  const proto = { startViewTransition };
  const doc = Object.create(proto) as Document & { startViewTransition: typeof startViewTransition };
  Object.assign(doc, {
    documentElement: { matches: (s: string) => s === ":active-view-transition" && activa },
    getAnimations: () => animaciones.filter((a) => a.playState !== "idle"),
  });
  const oyentes = new Set<() => void>();
  const mq = {
    matches: reduce,
    addEventListener: (_: string, f: () => void) => oyentes.add(f),
    removeEventListener: (_: string, f: () => void) => oyentes.delete(f),
  };
  const win = { matchMedia: () => mq } as unknown as Window;
  return {
    doc,
    win,
    vivas: () => doc.getAnimations().length,
    terminar: () => terminar(),
    agregar: (a: AnimacionFalsa) => animaciones.push(a),
    cambiarPreferencia: (v: boolean) => {
      mq.matches = v;
      oyentes.forEach((f) => f());
    },
    reiniciar: () => (animaciones = []),
    startViewTransition,
  };
}

/** Termina la transición y espera a que corra el `.finally` que limpia (registrado antes que este `await`). */
async function terminarYEsperar(e: { terminar: () => Promise<void> }): Promise<void> {
  await e.terminar();
  await Promise.resolve();
}

describe("limpiarTransicionesVistaSiReduce (GOZS-1380)", () => {
  it("con reducir movimiento, al terminar la transición no queda ninguna animación de ::view-transition", async () => {
    const e = entorno(true);
    const quitar = limpiarTransicionesVistaSiReduce(e.doc, e.win);
    e.doc.startViewTransition({ update: () => {}, types: ["ficha-entra"] });
    expect(e.startViewTransition).toHaveBeenCalledWith({ update: expect.any(Function), types: ["ficha-entra"] });
    expect(e.vivas()).toBe(2);
    await terminarYEsperar(e);
    expect(e.vivas()).toBe(0);
    quitar();
  });

  it("no cancela nada mientras hay otra transición en curso ni lo que no es de ::view-transition", async () => {
    const e = entorno(true);
    limpiarTransicionesVistaSiReduce(e.doc, e.win);
    e.agregar(animacion(null)); // una animación terminada de un elemento: no es de la transición
    e.agregar(animacion("::view-transition-new(x)", "running"));
    e.doc.startViewTransition();
    // En curso: aunque se limpie a mano, no se toca nada.
    expect(cancelarResidualesTransicionVista(e.doc)).toBe(0);
    await terminarYEsperar(e);
    expect((e.doc.getAnimations() as unknown as AnimacionFalsa[]).map((a) => a.effect.pseudoElement)).toEqual([
      null,
      "::view-transition-new(x)",
    ]);
  });

  it("sin reducir movimiento no envuelve nada y las residuales quedan como hasta ahora", async () => {
    const e = entorno(false);
    limpiarTransicionesVistaSiReduce(e.doc, e.win);
    expect(Object.prototype.hasOwnProperty.call(e.doc, "startViewTransition")).toBe(false);
    e.doc.startViewTransition();
    await terminarYEsperar(e);
    expect(e.vivas()).toBe(2);
  });

  it("sigue la preferencia en vivo, limpia lo que ya había y se quita al desmontar", async () => {
    const e = entorno(false);
    const quitar = limpiarTransicionesVistaSiReduce(e.doc, e.win);
    e.doc.startViewTransition();
    await terminarYEsperar(e);
    expect(e.vivas()).toBe(2);

    e.cambiarPreferencia(true);
    expect(e.vivas()).toBe(0);
    expect(Object.prototype.hasOwnProperty.call(e.doc, "startViewTransition")).toBe(true);

    e.cambiarPreferencia(false);
    expect(Object.prototype.hasOwnProperty.call(e.doc, "startViewTransition")).toBe(false);

    e.cambiarPreferencia(true);
    quitar();
    expect(Object.prototype.hasOwnProperty.call(e.doc, "startViewTransition")).toBe(false);
  });
});
