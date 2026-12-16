import type { Perfil } from "@/types/database.types";
import { ZONA_GIMNASIO } from "@/lib/hora-gimnasio";

/**
 * GOZS-1374 · Baja administrativa reversible (ADR-001): `estado_cuenta = BAJA_ADMINISTRATIVA`
 * + `fecha_baja`, sin borrar historial. Los perfiles legados sin `estado_cuenta` caen al
 * `estado_membresia = BAJA` (mismo criterio que la etiqueta de la ficha).
 */
export function estaDeBaja(alumno: Pick<Perfil, "estado_cuenta" | "estado_membresia">): boolean {
  if (alumno.estado_cuenta) return alumno.estado_cuenta === "BAJA_ADMINISTRATIVA";
  return alumno.estado_membresia === "BAJA";
}

/** `dd/mm`, o `dd/mm/aa` si la baja es de otro año (hora de Argentina). */
export function formatearFechaBaja(fechaIso: string, hoy: Date = new Date()): string {
  const fecha = new Date(fechaIso);
  if (Number.isNaN(fecha.getTime())) return "";
  const partes = (d: Date) =>
    Object.fromEntries(
      new Intl.DateTimeFormat("es-AR", {
        timeZone: ZONA_GIMNASIO,
        day: "2-digit",
        month: "2-digit",
        year: "2-digit",
      })
        .formatToParts(d)
        .map((p) => [p.type, p.value]),
    ) as Record<string, string>;
  const f = partes(fecha);
  const h = partes(hoy);
  return f.year === h.year ? `${f.day}/${f.month}` : `${f.day}/${f.month}/${f.year}`;
}

/** Orden de la pestaña «De baja»: la baja más reciente primero (sin fecha, al final). */
export function compararBajaMasReciente(
  a: Pick<Perfil, "fecha_baja">,
  b: Pick<Perfil, "fecha_baja">,
): number {
  return (b.fecha_baja ?? "").localeCompare(a.fecha_baja ?? "");
}
