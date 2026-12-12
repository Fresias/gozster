import type { CobroItem } from "@/store/use-cobros-store";

export function esCobroVencido(
  c: Pick<CobroItem, "estado" | "fechaVencimiento">,
  hoyIso: string,
): boolean {
  return (
    c.estado === "VENCIDO" ||
    (Boolean(c.fechaVencimiento) && c.fechaVencimiento.slice(0, 10) < hoyIso && c.estado !== "PAGADO")
  );
}

export function esCobroPorVencer(
  c: Pick<CobroItem, "estado" | "fechaVencimiento">,
  hoyIso: string,
): boolean {
  return c.estado === "PENDIENTE" && !esCobroVencido(c, hoyIso);
}

export interface MontosCobros {
  cobrado: number;
  presencial: number;
  online: number;
  porCobrar: number;
  vencido: number;
  vencidasCant: number;
}

/**
 * GOZS-1408: montos de los cobros que el coach ve en Cobros (mismo criterio que su tarjeta «Cobrado»).
 * Inicio los usa cuando `obtener_kpis_negocio` no devuelve montos para el rol (entrenador), para que
 * las dos pantallas muestren la misma cifra.
 */
export function resumirMontosCobros(cobros: readonly CobroItem[], hoyIso: string): MontosCobros {
  const r: MontosCobros = { cobrado: 0, presencial: 0, online: 0, porCobrar: 0, vencido: 0, vencidasCant: 0 };
  for (const c of cobros) {
    if (c.estado === "PAGADO") {
      const monto = c.ultimoPago?.monto ?? c.monto;
      r.cobrado += monto;
      const presencial =
        c.actividad === "FUNCIONAL" ||
        c.actividad === "BOXEO" ||
        /funcional|boxeo|presencial/i.test(c.servicioNombre ?? "");
      if (presencial) r.presencial += monto;
      else r.online += monto;
    } else if (esCobroVencido(c, hoyIso)) {
      r.vencido += c.monto;
      r.vencidasCant++;
    } else if (esCobroPorVencer(c, hoyIso)) {
      r.porCobrar += c.monto;
    }
  }
  return r;
}
