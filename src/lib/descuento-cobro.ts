import type { CobroItem } from "@/store/use-cobros-store";

type ConDescuento = Pick<CobroItem, "monto" | "montoLista" | "descuento" | "ultimoPago">;

/** La única regla de «con descuento» de Cobros: la cuota o su último pago quedaron por debajo de la lista. */
export function tieneDescuentoCobro(c: ConDescuento): boolean {
  return Boolean(
    (c.montoLista && c.monto < c.montoLista) ||
      (c.ultimoPago?.montoLista && c.ultimoPago.monto < c.ultimoPago.montoLista) ||
      (c.descuento && c.descuento > 0) ||
      (c.ultimoPago?.descuento && c.ultimoPago.descuento > 0),
  );
}

/** Cuánto se descontó de esa cuota. */
export function descuentoDeCobro(c: ConDescuento): number {
  return (
    c.descuento ?? (c.montoLista && c.montoLista > c.monto ? c.montoLista - c.monto : (c.ultimoPago?.descuento ?? 0))
  );
}
