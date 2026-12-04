import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@/test-utils/no-demo-literals";
import { useCerrarConAtras } from "@/components/athlete/use-cerrar-con-atras";

function Overlay({ abierto, cerrar }: { abierto: boolean; cerrar: () => void }) {
  useCerrarConAtras(abierto, cerrar);
  return null;
}

/** Historial mínimo en memoria (vitest corre en "node", sin window real). */
function crearVentanaFalsa() {
  const pila: unknown[] = [{ __NA: true }];
  let idx = 0;
  const listeners = new Set<() => void>();
  const history = {
    get state() {
      return pila[idx];
    },
    get length() {
      return pila.length;
    },
    pushState: vi.fn((state: unknown) => {
      pila.splice(idx + 1);
      pila.push(state);
      idx += 1;
    }),
    back: vi.fn(() => {
      if (idx === 0) return;
      idx -= 1;
      listeners.forEach((l) => l());
    }),
  };
  return {
    history,
    addEventListener: (tipo: string, l: () => void) => tipo === "popstate" && listeners.add(l),
    removeEventListener: (tipo: string, l: () => void) => tipo === "popstate" && listeners.delete(l),
  };
}

describe("Dogfood C5 (GOZS-1097): Atrás del navegador cierra Configuración / Chat sin abandonar /athlete", () => {
  let ventana: ReturnType<typeof crearVentanaFalsa>;

  beforeEach(() => {
    vi.useFakeTimers();
    ventana = crearVentanaFalsa();
    vi.stubGlobal("window", ventana);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("GIVEN overlay abierto WHEN el usuario pulsa Atrás THEN cierra el overlay y no retrocede otra vez", () => {
    const cerrar = vi.fn();
    const { rerender } = render(<Overlay abierto cerrar={cerrar} />);
    expect(ventana.history.length).toBe(2);
    expect(ventana.history.state).toMatchObject({ __NA: true, gozOverlay: true });

    ventana.history.back(); // Atrás del navegador
    expect(cerrar).toHaveBeenCalledTimes(1);

    rerender(<Overlay abierto={false} cerrar={cerrar} />);
    vi.runAllTimers();
    expect(ventana.history.back).toHaveBeenCalledTimes(1); // solo el del usuario
    expect(ventana.history.state).toEqual({ __NA: true });
  });

  it("GIVEN overlay abierto WHEN se cierra con la X THEN descarta su entrada de historial sin cerrar de nuevo", () => {
    const cerrar = vi.fn();
    const { rerender } = render(<Overlay abierto cerrar={cerrar} />);
    rerender(<Overlay abierto={false} cerrar={cerrar} />);
    vi.runAllTimers();
    expect(ventana.history.back).toHaveBeenCalledTimes(1);
    expect(ventana.history.state).toEqual({ __NA: true });
    expect(cerrar).not.toHaveBeenCalled();
  });

  it("re-montaje inmediato (StrictMode) no duplica la entrada ni la descarta", () => {
    const cerrar = vi.fn();
    const primero = render(<Overlay abierto cerrar={cerrar} />);
    primero.unmount();
    render(<Overlay abierto cerrar={cerrar} />);
    vi.runAllTimers();
    expect(ventana.history.pushState).toHaveBeenCalledTimes(1);
    expect(ventana.history.back).not.toHaveBeenCalled();
    expect(ventana.history.state).toMatchObject({ gozOverlay: true });
  });
});
