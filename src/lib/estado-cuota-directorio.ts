import { diasCalendarioAr } from "@/lib/fechas-ar";
import type { Perfil } from "@/types/database.types";

/**
 * Estado de cuota que muestra el directorio de Alumnos (antes `resolverEstadoCuota` dentro de
 * `coach-studio-view.tsx`). GOZS-1445: `private.estado_cuota_directorio` repite este predicado en
 * la base para filtrar y contar; `vista-alumnos-db.spec.ts` fija la paridad entre los dos.
 */
export type EstadoCuotaDirectorio = "AL_DIA" | "PENDIENTE" | "VENCIDA" | "EN_PAUSA" | "SIN_PLAN";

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

/**
 * GOZS-1693: `cuotaServidor` es la `cuota` que `vista_alumnos` proyecta para el alumno. Mientras no haya
 * fila de `v_estado_alumno` leída para ESE alumno, manda ella: una lectura parcial de la vista (el lote
 * de fichas que trae el hover) o los cobros PAGADO que deja Cobros no la reemplazan por "Sin plan".
 * Un cobro VENCIDO o PENDIENTE de la sesión sigue ganando, igual que en la proyección; uno PAGADO
 * gana sobre una cuota de servidor VENCIDA o PENDIENTE (el pago es más nuevo que la proyección).
 */
export function resolverEstadoCuotaDirectorio(
  alumno: Pick<Perfil, "id" | "fecha_vencimiento_cuota" | "estado_membresia">,
  cobroEstadoPorAlumnoId: Map<string, EstadoCobroAlumno> | null,
  estadoAlumnoPorId: Map<string | null, { al_dia?: boolean | null; estado?: string | null }> | null,
  ahora: number = Date.now(),
  cuotaServidor: EstadoCuotaDirectorio | null = null,
): EstadoCuotaDirectorio {
  const cobroEstado = cobroEstadoPorAlumnoId?.get(alumno.id) ?? null;
  if (cobroEstado === "VENCIDO") return "VENCIDA";
  if (cobroEstado === "PENDIENTE") return "PENDIENTE";

  const fila = estadoAlumnoPorId?.get(alumno.id);
  if (!fila && cuotaServidor) {
    // Un cobro PAGADO de la sesión (cobrar y volver a Inicio) salda la deuda que la proyección todavía
    // no vio: gana sobre VENCIDA/PENDIENTE del servidor. Pausa, sin plan y al día no los cambia un pago.
    if (cobroEstado === "PAGADO" && (cuotaServidor === "VENCIDA" || cuotaServidor === "PENDIENTE")) return "AL_DIA";
    return cuotaServidor;
  }

  if (estadoAlumnoPorId) {
    if (fila?.al_dia === true) return "AL_DIA";
    if (fila?.estado === "PENDIENTE") return "PENDIENTE";
    if (fila?.estado === "VENCIDA") return "VENCIDA";
    if (fila?.estado === "EN_PAUSA") return "EN_PAUSA";
    return "SIN_PLAN";
  }

  if (cobroEstado === "PAGADO") return "AL_DIA";

  if (alumno.fecha_vencimiento_cuota) {
    // GOZS-1693: días de calendario en hora AR (como `v_estado_alumno`), no milisegundos contra UTC.
    const atraso = diasCalendarioAr(alumno.fecha_vencimiento_cuota, new Date(ahora));
    const diffDays = atraso === null ? 0 : -atraso;
    if (diffDays > 3) return "AL_DIA";
    if (diffDays >= 0) return "PENDIENTE";
    return "VENCIDA";
  }
  if (alumno.estado_membresia === "ACTIVA") return "AL_DIA";
  if (alumno.estado_membresia === "PENDIENTE") return "PENDIENTE";
  if (alumno.estado_membresia === "VENCIDA") return "VENCIDA";
  return "SIN_PLAN";
}
