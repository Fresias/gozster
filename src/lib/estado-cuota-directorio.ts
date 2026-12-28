import type { Perfil } from "@/types/database.types";

/**
 * Estado de cuota que muestra el directorio de Alumnos (antes `resolverEstadoCuota` dentro de
 * `coach-studio-view.tsx`). La base lo calcula en `private.datos_directorio` para filtrar y contar;
 * `vista-alumnos-filtros-db.spec.ts` compara los dos.
 */
export type EstadoCuotaDirectorio = "AL_DIA" | "PENDIENTE" | "VENCIDA" | "EN_PAUSA" | "SIN_PLAN";

/** «Por vencer» son 5 días antes del vencimiento (docs/GLOSSARY.md §1), también en el respaldo por la fecha del perfil. */
export const DIAS_POR_VENCER = 5;

export type EstadoCobroAlumno = "VENCIDO" | "PENDIENTE" | "PAGADO";

/** Peor estado de cobro por alumno: VENCIDO gana a PENDIENTE, que gana a PAGADO. */
export function mapaEstadoCobros(
  cobros: Array<{ alumnoId: string; estado: string; fechaVencimiento?: string | null }>,
  hoyIso: string,
): Map<string, EstadoCobroAlumno> {
  const mapa = new Map<string, EstadoCobroAlumno>();
  for (const c of cobros) {
    const vencido =
      c.estado === "VENCIDO" ||
      (c.estado !== "PAGADO" && Boolean(c.fechaVencimiento) && c.fechaVencimiento!.slice(0, 10) < hoyIso);
    const estado: EstadoCobroAlumno = vencido ? "VENCIDO" : c.estado === "PENDIENTE" ? "PENDIENTE" : "PAGADO";
    const previo = mapa.get(c.alumnoId);
    if (previo === "VENCIDO") continue;
    if (estado === "VENCIDO") mapa.set(c.alumnoId, "VENCIDO");
    else if (estado === "PENDIENTE" && previo !== "PENDIENTE") mapa.set(c.alumnoId, "PENDIENTE");
    else if (!previo) mapa.set(c.alumnoId, estado);
  }
  return mapa;
}

export function resolverEstadoCuotaDirectorio(
  alumno: Pick<Perfil, "id" | "fecha_vencimiento_cuota" | "estado_membresia">,
  cobroEstadoPorAlumnoId: Map<string, EstadoCobroAlumno> | null,
  estadoAlumnoPorId: Map<string | null, { al_dia?: boolean | null; estado?: string | null }> | null,
  ahora: number = Date.now(),
): EstadoCuotaDirectorio {
  const cobroEstado = cobroEstadoPorAlumnoId?.get(alumno.id) ?? null;
  if (cobroEstado === "VENCIDO") return "VENCIDA";
  if (cobroEstado === "PENDIENTE") return "PENDIENTE";

  if (estadoAlumnoPorId) {
    const fila = estadoAlumnoPorId.get(alumno.id);
    if (fila?.al_dia === true) return "AL_DIA";
    if (fila?.estado === "PENDIENTE") return "PENDIENTE";
    if (fila?.estado === "VENCIDA") return "VENCIDA";
    if (fila?.estado === "EN_PAUSA") return "EN_PAUSA";
    return "SIN_PLAN";
  }

  if (cobroEstado === "PAGADO") return "AL_DIA";

  if (alumno.fecha_vencimiento_cuota) {
    const vencimiento = new Date(alumno.fecha_vencimiento_cuota);
    const diffDays = Math.ceil((vencimiento.getTime() - ahora) / (1000 * 60 * 60 * 24));
    if (diffDays > DIAS_POR_VENCER) return "AL_DIA";
    if (diffDays >= 0) return "PENDIENTE";
    return "VENCIDA";
  }
  if (alumno.estado_membresia === "ACTIVA") return "AL_DIA";
  if (alumno.estado_membresia === "PENDIENTE") return "PENDIENTE";
  if (alumno.estado_membresia === "VENCIDA") return "VENCIDA";
  return "SIN_PLAN";
}
