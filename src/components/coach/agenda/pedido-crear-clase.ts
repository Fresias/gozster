import type { MouseEvent } from "react";

/** Si la Agenda no llegó a mostrarse en este tiempo (sin señal), el pedido ya no vale. */
const VIGENCIA_MS = 30_000;
let pedidoEn: number | null = null;

/**
 * «Nueva clase» fuera de la Agenda: el enlace lleva a la Agenda y ella abre «Crear clase» al mostrarse. El
 * pedido vive en memoria y se usa una vez: no toca la URL, así que recargar o volver atrás no lo repite.
 * Un clic para abrir en otra pestaña es solo el enlace.
 */
export function pedirCrearClase(e: MouseEvent): void {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  pedidoEn = Date.now();
}

/** true si había un pedido vigente; lo da por usado. */
export function tomarPedidoCrearClase(): boolean {
  const vigente = pedidoEn !== null && Date.now() - pedidoEn < VIGENCIA_MS;
  pedidoEn = null;
  return vigente;
}
