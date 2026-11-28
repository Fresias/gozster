/**
 * GOZS-938: pulsación larga sobre una fila de la rutina del día.
 * Tap corto abre el ejercicio; mantener ~400 ms sin desplazarse abre el preview.
 * Si el dedo se mueve más de ~10 px (scroll), se cancela y tampoco se abre el ejercicio.
 */
export const LONG_PRESS_MS = 400;
export const LONG_PRESS_TOLERANCIA_PX = 10;

export function superaTolerancia(
  inicio: { x: number; y: number },
  actual: { x: number; y: number },
  toleranciaPx = LONG_PRESS_TOLERANCIA_PX,
): boolean {
  return Math.hypot(actual.x - inicio.x, actual.y - inicio.y) > toleranciaPx;
}

export interface ControladorLongPress {
  /** `pointerdown`: arranca el timer; `onLongPress` corre si se mantiene `LONG_PRESS_MS`. */
  down(x: number, y: number, onLongPress: () => void): void;
  /** `pointermove`: cancela si el desplazamiento supera la tolerancia. */
  move(x: number, y: number): void;
  /** `pointerup` / `pointercancel` / `pointerleave` / unmount: corta el timer pendiente. */
  cancel(): void;
  /** `true` mientras el timer está pendiente o el long-press ya se disparó. */
  activo(): boolean;
  /** Consume la marca: `true` si el click siguiente debe ignorarse (long-press o scroll). */
  debeSuprimirClick(): boolean;
}

export function crearControladorLongPress(
  ms = LONG_PRESS_MS,
  toleranciaPx = LONG_PRESS_TOLERANCIA_PX,
): ControladorLongPress {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inicio: { x: number; y: number } | null = null;
  let disparado = false;
  let movido = false;

  const cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };

  return {
    down(x, y, onLongPress) {
      cancel();
      disparado = false;
      movido = false;
      inicio = { x, y };
      timer = setTimeout(() => {
        timer = null;
        disparado = true;
        onLongPress();
      }, ms);
    },
    move(x, y) {
      if (!inicio || disparado || movido) return;
      if (superaTolerancia(inicio, { x, y }, toleranciaPx)) {
        movido = true;
        cancel();
      }
    },
    cancel,
    activo: () => timer !== null || disparado,
    debeSuprimirClick() {
      const suprimir = disparado || movido;
      disparado = false;
      movido = false;
      inicio = null;
      return suprimir;
    },
  };
}
