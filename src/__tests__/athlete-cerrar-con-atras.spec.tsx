import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@/test-utils/no-demo-literals";
import { OVERLAY_HISTORY_KEY, useCerrarConAtras } from "@/components/athlete/use-cerrar-con-atras";
import { useChatStore } from "@/store/use-chat-store";

/**
 * GOZS-1097 · C5: el botón Atrás del navegador cierra el modal `Configuración` y el drawer
 * `Chat con el coach` sin abandonar `/athlete`, y ninguno queda montado interceptando toques.
 */

type Entrada = { state: unknown; url: string };

function crearVentanaFalsa(url = "/athlete") {
  const target = new EventTarget();
  const pila: Entrada[] = [{ state: { __NA: true }, url }];
  let indice = 0;
  const history = {
    get state() {
      return pila[indice]!.state;
    },
    pushState: vi.fn((state: unknown) => {
      pila.splice(indice + 1);
      pila.push({ state, url: pila[indice]!.url });
      indice += 1;
    }),
    back: vi.fn(() => {
      if (indice === 0) return;
      indice -= 1;
      const evento = Object.assign(new Event("popstate"), { state: pila[indice]!.state });
      target.dispatchEvent(evento);
    }),
  };
  return {
    history,
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
    get urlActual() {
      return pila[indice]!.url;
    },
    get largo() {
      return pila.length;
    },
    get indice() {
      return indice;
    },
  };
}

function Overlay({ abierto, cerrar }: { abierto: boolean; cerrar: () => void }) {
  useCerrarConAtras(abierto, cerrar);
  return abierto ? <div role="dialog" data-testid="overlay" /> : null;
}

describe("GOZS-1097 · C5: Atrás del navegador sobre overlays del atleta", () => {
  let ventana: ReturnType<typeof crearVentanaFalsa>;

  beforeEach(() => {
    ventana = crearVentanaFalsa();
    vi.stubGlobal("window", ventana);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("GIVEN overlay abierto en /athlete WHEN pulsa Atrás THEN se cierra y sigue en /athlete", () => {
    const cerrar = vi.fn();
    render(<Overlay abierto cerrar={cerrar} />);

    expect(ventana.history.pushState).toHaveBeenCalledWith({ [OVERLAY_HISTORY_KEY]: true }, "");
    expect(ventana.indice).toBe(1);

    ventana.history.back();

    expect(cerrar).toHaveBeenCalledTimes(1);
    expect(ventana.urlActual).toBe("/athlete");
    expect(ventana.indice).toBe(0);
  });

  it("GIVEN overlay cerrado con su botón (X/Escape) THEN retira su entrada de historial y no vuelve a cerrar", () => {
    const cerrar = vi.fn();
    const vista = render(<Overlay abierto cerrar={cerrar} />);
    expect(ventana.indice).toBe(1);

    vista.rerender(<Overlay abierto={false} cerrar={cerrar} />);

    expect(ventana.history.back).toHaveBeenCalledTimes(1);
    expect(ventana.indice).toBe(0);
    expect(cerrar).not.toHaveBeenCalled();
    expect(vista.queryByTestId("overlay")).toBeNull();
  });

  it("GIVEN overlay cerrado WHEN pulsa Atrás THEN ya no lo escucha (navegación normal)", () => {
    const cerrar = vi.fn();
    const vista = render(<Overlay abierto cerrar={cerrar} />);
    vista.rerender(<Overlay abierto={false} cerrar={cerrar} />);
    cerrar.mockClear();

    ventana.dispatchEvent(Object.assign(new Event("popstate"), { state: null }));
    expect(cerrar).not.toHaveBeenCalled();
  });

  it("Configuración (rutina-del-dia) y Chat con el coach (athlete-chat) usan el cierre con Atrás", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const leer = (rel: string) => fs.readFileSync(path.resolve(__dirname, rel), "utf8");
    expect(leer("../components/athlete/rutina-del-dia.tsx")).toContain(
      "useCerrarConAtras(isSettingsOpen, closeSettings)",
    );
    expect(leer("../components/athlete/athlete-chat.tsx")).toContain(
      "useCerrarConAtras(isOpen, cerrarChat)",
    );
  });

  it("el drawer del chat no se persiste abierto: al volver a la app no intercepta toques", () => {
    const partialize = useChatStore.persist.getOptions().partialize!;
    const persistido = partialize({
      ...useChatStore.getState(),
      isAthleteChatOpen: true,
    }) as Record<string, unknown>;
    expect(persistido).not.toHaveProperty("isAthleteChatOpen");
    expect(persistido).not.toHaveProperty("chatSyncError");
    expect(persistido).toHaveProperty("conversations");
  });
});
