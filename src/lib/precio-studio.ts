import { formatearDinero } from "@/lib/formato";

/**
 * GOZS-1865: monto del primer cobro de GOZSter al entrenador (decisión de Gabriel, 31/12/2026).
 * Única fuente del monto en Studio. Solo se muestra: nada lo calcula ni lo cobra.
 * `null` = todavía no definido (la tarjeta muestra el estado vacío).
 */
export const PRECIO_PRIMER_COBRO_ARS: number | null = 3000;

/** «$3.000 ARS» con el formato del GLOSSARY; `null` si no hay monto válido (nunca «$0 ARS»). */
export function textoPrecioArs(monto: number | null): string | null {
  return monto !== null && Number.isFinite(monto) && monto > 0 ? `${formatearDinero(monto)} ARS` : null;
}

/**
 * GOZS-1879: alumnos activos desde los que el head coach ve la tarjeta «Primer cobro» (avisa antes del 4.º,
 * que dispara el cobro). Los alumnos cuentan como en Equipo: `total_alumnos` de `listar_equipo_org`
 * (entrena, membresía activa en la org activa, perfil sin baja).
 */
export const ALUMNOS_AVISO_PRIMER_COBRO = 3;

/** Solo quien gestiona el equipo y con el total conocido en el umbral o más; sin total (`null`), no se muestra. */
export function muestraPrimerCobro(gestionarEquipo: boolean, totalAlumnos: number | null | undefined): boolean {
  return gestionarEquipo && typeof totalAlumnos === "number" && totalAlumnos >= ALUMNOS_AVISO_PRIMER_COBRO;
}
