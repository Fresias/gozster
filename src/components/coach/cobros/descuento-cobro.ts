import type { CobroItem } from "@/store/use-cobros-store";

export function tieneDescuentoCobro(c: CobroItem): boolean {
  return Boolean(
    (c.montoLista && c.monto < c.montoLista) ||
      (c.ultimoPago?.montoLista && c.ultimoPago.monto < c.ultimoPago.montoLista) ||
      (c.descuento && c.descuento > 0) ||
      (c.ultimoPago?.descuento && c.ultimoPago.descuento > 0),
  );
}
