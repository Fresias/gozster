/** Predicado de "Pago pendiente" del directorio: solo deuda real. */
export function tieneDeudaCuota(
  filaEstado: { estado?: string | null } | null | undefined,
  alumno: { estado_membresia?: string | null; fecha_vencimiento_cuota?: string | null },
  alDiaLocal: boolean,
  hayVista: boolean,
): boolean {
  if (hayVista) {
    // SIN_CONTRATACION ("Sin plan") y EN_PAUSA nunca son deuda.
    return filaEstado?.estado === "PENDIENTE" || filaEstado?.estado === "VENCIDA";
  }
  if (alumno.estado_membresia === "PENDIENTE" || alumno.estado_membresia === "VENCIDA") return true;
  if (alumno.estado_membresia === "INACTIVA" || alumno.estado_membresia === "BAJA") return false;
  return Boolean(alumno.fecha_vencimiento_cuota) && !alDiaLocal;
}
