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
    go: vi.fn((delta: number) => {
      idx = Math.max(0, idx + delta);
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
    const segundo = render(<Overlay abierto cerrar={cerrar} />);
    vi.runAllTimers();
    expect(ventana.history.pushState).toHaveBeenCalledTimes(1);
    expect(ventana.history.back).not.toHaveBeenCalled();
    expect(ventana.history.state).toMatchObject({ gozOverlay: true });
    segundo.unmount(); // no dejar el overlay abierto para el próximo test (el nivel es estado del módulo)
    vi.runAllTimers();
  });
});

/** Día y Ejercicio (página) con una hoja encima, como en la Athlete App. */
function Pila({
  dia,
  ejercicio,
  hoja,
  cerrar,
}: {
  dia: boolean;
  ejercicio: boolean;
  hoja: boolean;
  cerrar: { dia: () => void; ejercicio: () => void; hoja: () => void };
}) {
  useCerrarConAtras(dia, cerrar.dia);
  useCerrarConAtras(dia && ejercicio, cerrar.ejercicio);
  return <Overlay abierto={hoja} cerrar={cerrar.hoja} />;
}

describe("GOZS-1382 (C5): Atrás cierra la hoja, después Ejercicio, después Día, sin salir de la app", () => {
  let ventana: ReturnType<typeof crearVentanaFalsa>;
  let montada: { unmount: () => void } | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    ventana = crearVentanaFalsa();
    vi.stubGlobal("window", ventana);
  });

  afterEach(() => {
    montada?.unmount();
    montada = null;
    vi.runAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function montarPila() {
    const cerrar = { dia: vi.fn(), ejercicio: vi.fn(), hoja: vi.fn() };
    const props = { dia: true, ejercicio: false, hoja: false, cerrar };
    const ui = render(<Pila {...props} />);
    montada = ui;
    const set = (cambios: Partial<typeof props>) => {
      Object.assign(props, cambios);
      ui.rerender(<Pila {...props} />);
      vi.runAllTimers();
    };
    vi.runAllTimers();
    return { cerrar, set };
  }

  it("GIVEN Día → Ejercicio → hoja «Tengo una molestia» WHEN Atrás tres veces THEN cierra un nivel por vez y queda en la entrada inicial", () => {
    const { cerrar, set } = montarPila();
    set({ ejercicio: true });
    set({ hoja: true });
    expect(ventana.history.length).toBe(4); // inicio + Día + Ejercicio + hoja

    ventana.history.back();
    expect(cerrar.hoja).toHaveBeenCalledTimes(1);
    expect(cerrar.ejercicio).not.toHaveBeenCalled();
    expect(cerrar.dia).not.toHaveBeenCalled();
    set({ hoja: false });

    ventana.history.back();
    expect(cerrar.ejercicio).toHaveBeenCalledTimes(1);
    expect(cerrar.dia).not.toHaveBeenCalled();
    set({ ejercicio: false });

    ventana.history.back();
    expect(cerrar.dia).toHaveBeenCalledTimes(1);
    set({ dia: false });

    // Solo los 3 Atrás del usuario: ningún retroceso extra que saque de la app.
    expect(ventana.history.back).toHaveBeenCalledTimes(3);
    expect(ventana.history.go).not.toHaveBeenCalled();
    expect(ventana.history.state).toEqual({ __NA: true });
  });

  it("GIVEN Ejercicio abierto WHEN se vuelve con el botón de la app THEN descarta solo su entrada y Atrás sigue cerrando Día", () => {
    const { cerrar, set } = montarPila();
    set({ ejercicio: true });
    set({ ejercicio: false }); // «Volver» de la app
    expect(ventana.history.back).toHaveBeenCalledTimes(1);
    expect(cerrar.dia).not.toHaveBeenCalled();
    expect(ventana.history.state).toMatchObject({ gozNivel: 1 });

    ventana.history.back();
    expect(cerrar.dia).toHaveBeenCalledTimes(1);
  });

  it("GIVEN Día + Ejercicio + hoja WHEN se termina la sesión (todo cierra junto) THEN descarta las 3 entradas de un salto", () => {
    const { cerrar, set } = montarPila();
    set({ ejercicio: true });
    set({ hoja: true });
    set({ dia: false, ejercicio: false, hoja: false });
    expect(ventana.history.go).toHaveBeenCalledWith(-3);
    expect(ventana.history.state).toEqual({ __NA: true });
    expect(cerrar.dia).not.toHaveBeenCalled();
    expect(cerrar.ejercicio).not.toHaveBeenCalled();
    expect(cerrar.hoja).not.toHaveBeenCalled();
  });
});
