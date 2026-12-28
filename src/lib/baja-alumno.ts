import type { Perfil } from "@/types/database.types";
import { fechaCorta } from "@/lib/fechas-ar";

/**
 * GOZS-1374 · Baja administrativa reversible (ADR-001): `estado_cuenta = BAJA_ADMINISTRATIVA`
 * + `fecha_baja`, sin borrar historial. Los perfiles legados sin `estado_cuenta` caen al
 * `estado_membresia = BAJA` (mismo criterio que la etiqueta de la ficha).
 */
export function estaDeBaja(alumno: Pick<Perfil, "estado_cuenta" | "estado_membresia">): boolean {
  if (alumno.estado_cuenta) return alumno.estado_cuenta === "BAJA_ADMINISTRATIVA";
  return alumno.estado_membresia === "BAJA";
}

/** «22 dic 2026», en hora de Argentina. */
export function formatearFechaBaja(fechaIso: string): string {
  return fechaCorta(fechaIso, "");
}

/** Orden de la pestaña «De baja»: la baja más reciente primero (sin fecha, al final). */
export function compararBajaMasReciente(
  a: Pick<Perfil, "fecha_baja">,
  b: Pick<Perfil, "fecha_baja">,
): number {
  return (b.fecha_baja ?? "").localeCompare(a.fecha_baja ?? "");
}
