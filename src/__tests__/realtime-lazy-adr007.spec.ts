/**
 * ADR-007 T07 (GOZS-1545) — Realtime diferido fuera del camino crítico de `/studio`.
 *
 * Escenario trampa: un diferimiento con `requestIdleCallback`/`setTimeout` sin cancelación limpia
 * deja WebSockets abiertos de sesiones cerradas. Si el cleanup (unmount o `SIGNED_OUT`) corre
 * antes del callback idle, `conectar()` no se invoca nunca.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cancelarRealtimeDiferido,
  programarRealtimeResync,
  vigilarCierreDeSesionRealtime,
} from "@/lib/realtime-lazy";

// Acceso laxo a `requestIdleCallback`: se reemplaza o se quita según el caso (Safari no lo tiene).
const g = globalThis as unknown as Record<"requestIdleCallback" | "cancelIdleCallback", unknown>;
const ricOriginal = g.requestIdleCallback;
const cicOriginal = g.cancelIdleCallback;

function instalarIdleManual() {
  const pendientes = new Map<number, () => void>();
  let siguiente = 1;
  const ric = vi.fn((cb: () => void) => {
    const id = siguiente++;
    pendientes.set(id, cb);
    return id;
  });
  const cic = vi.fn((id: number) => {
    pendientes.delete(id);
  });
  g.requestIdleCallback = ric;
  g.cancelIdleCallback = cic;
  return {
    ric,
    cic,
    dispararIdle: () => {
      const cbs = [...pendientes.values()];
      pendientes.clear();
      cbs.forEach((cb) => cb());
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  g.requestIdleCallback = ricOriginal;
  g.cancelIdleCallback = cicOriginal;
});

describe("programarRealtimeResync — escenario trampa (GOZS-1545)", () => {
  it("cleanup antes del idle: conectar() 0 veces y cancelIdleCallback ejecutado", async () => {
    const idle = instalarIdleManual();
    const conectar = vi.fn(() => ({ desuscribir: vi.fn() }));

    const cancelar = programarRealtimeResync({ conectar });
    expect(conectar).not.toHaveBeenCalled();
    cancelar();
    idle.dispararIdle();
    await vi.runAllTimersAsync();

    expect(conectar).toHaveBeenCalledTimes(0);
    expect(idle.cic).toHaveBeenCalledTimes(1);
  });

  it("sin requestIdleCallback: cleanup antes del timer ⇒ conectar() 0 veces y clearTimeout ejecutado", async () => {
    g.requestIdleCallback = undefined;
    g.cancelIdleCallback = undefined;
    const clear = vi.spyOn(globalThis, "clearTimeout");
    const conectar = vi.fn(() => ({ desuscribir: vi.fn() }));

    const cancelar = programarRealtimeResync({ conectar, fallbackDelayMs: 50 });
    cancelar();
    await vi.advanceTimersByTimeAsync(5_000);

    expect(conectar).toHaveBeenCalledTimes(0);
    expect(clear).toHaveBeenCalled();
    clear.mockRestore();
  });
});

describe("programarRealtimeResync — camino feliz y carreras", () => {
  it("no conecta en el montaje (primer paint): recién en el callback idle", async () => {
    const idle = instalarIdleManual();
    const conectar = vi.fn(() => ({ desuscribir: vi.fn() }));

    programarRealtimeResync({ conectar });
    await Promise.resolve();
    expect(conectar).not.toHaveBeenCalled();

    idle.dispararIdle();
    expect(conectar).toHaveBeenCalledTimes(1);
  });

  it("cleanup después de conectar: desuscribe el canal activo una sola vez", async () => {
    const idle = instalarIdleManual();
    const desuscribir = vi.fn();
    const cancelar = programarRealtimeResync({ conectar: () => ({ desuscribir }) });

    idle.dispararIdle();
    await vi.runAllTimersAsync();
    cancelar();
    cancelar();

    expect(desuscribir).toHaveBeenCalledTimes(1);
  });

  it("cleanup mientras conectar() está en vuelo (SDK cargando): el canal que llega tarde se cierra", async () => {
    const idle = instalarIdleManual();
    const desuscribir = vi.fn();
    let resolver!: (c: { desuscribir: () => void }) => void;
    const conectar = vi.fn(() => new Promise<{ desuscribir: () => void }>((r) => (resolver = r)));

    const cancelar = programarRealtimeResync({ conectar });
    idle.dispararIdle();
    expect(conectar).toHaveBeenCalledTimes(1);
    cancelar();
    resolver({ desuscribir });
    await vi.runAllTimersAsync();

    expect(desuscribir).toHaveBeenCalledTimes(1);
  });

  it("un error de conectar() no rompe ni deja canal: el cleanup posterior no lanza", async () => {
    const idle = instalarIdleManual();
    const cancelar = programarRealtimeResync({ conectar: () => Promise.reject(new Error("ws caído")) });
    idle.dispararIdle();
    await vi.runAllTimersAsync();
    expect(() => cancelar()).not.toThrow();
  });
});

describe("programarRealtimeResync — SIGNED_OUT / cerrarSesion (GOZS-1545, QA ronda 1)", () => {
  it("cancelarRealtimeDiferido antes del idle: conectar() 0 veces y cancelIdleCallback ejecutado", async () => {
    const idle = instalarIdleManual();
    const conectar = vi.fn(() => ({ desuscribir: vi.fn() }));
    programarRealtimeResync({ conectar });
    cancelarRealtimeDiferido(); // lo llama cerrarSesion()
    idle.dispararIdle();
    await vi.runAllTimersAsync();
    expect(conectar).toHaveBeenCalledTimes(0);
    expect(idle.cic).toHaveBeenCalledTimes(1);
  });

  it("SIGNED_OUT de Auth antes del idle: conectar() 0 veces; otros eventos no cancelan", async () => {
    const idle = instalarIdleManual();
    let alCambiar: ((evento: string) => void) | null = null;
    vigilarCierreDeSesionRealtime({ auth: { onAuthStateChange: (cb) => void (alCambiar = cb) } });
    const conectarA = vi.fn(() => ({ desuscribir: vi.fn() }));
    programarRealtimeResync({ conectar: conectarA });
    alCambiar!("TOKEN_REFRESHED");
    alCambiar!("SIGNED_OUT");
    idle.dispararIdle();
    await vi.runAllTimersAsync();
    expect(conectarA).toHaveBeenCalledTimes(0);
  });

  it("SIGNED_OUT con el canal ya abierto: lo cierra (sin WebSocket huérfano)", async () => {
    const idle = instalarIdleManual();
    let alCambiar: ((evento: string) => void) | null = null;
    vigilarCierreDeSesionRealtime({ auth: { onAuthStateChange: (cb) => void (alCambiar = cb) } });
    const desuscribir = vi.fn();
    const cleanup = programarRealtimeResync({ conectar: () => ({ desuscribir }) });
    idle.dispararIdle();
    await vi.runAllTimersAsync();
    alCambiar!("SIGNED_OUT");
    expect(desuscribir).toHaveBeenCalledTimes(1);
    cleanup(); // el unmount posterior no vuelve a cerrar
    expect(desuscribir).toHaveBeenCalledTimes(1);
  });
});
