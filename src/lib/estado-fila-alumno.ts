import { estaDeBaja } from "@/lib/baja-alumno";
import { CUOTA, estadoCuotaDe, type TonoCuota } from "@/lib/estado-cuota";
import { DIAS_INACTIVO, diasSinEntrenar } from "@/lib/gestion-alumnos";
import type { AlumnoVista } from "@/services/vista-alumnos-service";

/** Lo único que dice la fila de una línea de Alumnos en el celular (GOZS-1741, opción B). */
export interface EstadoFilaAlumno {
  rotulo: string;
  tono: TonoCuota;
}

/**
 * Un solo estado por alumno, el que más pide atención: baja, cuota vencida o por vencer, inactividad,
 * rutina online sin rutina y, si no hay nada de eso, el estado de la cuota. Sin cuota visible (sin permiso
 * de montos) y sin nada que avisar no hay ficha.
 */
export function estadoFilaAlumno(
  alumno: Pick<AlumnoVista, "estado_cuenta" | "estado_membresia" | "ultimo_entreno_at" | "cuota" | "actividades"> & {
    plan_activo?: AlumnoVista["plan_activo"];
  },
  ahora: number = Date.now(),
): EstadoFilaAlumno | null {
  if (estaDeBaja(alumno)) return CUOTA.BAJA;
  const cuota = alumno.cuota ?? null;
  if (cuota === "VENCIDA") return CUOTA.VENCIDA;
  if (cuota === "PENDIENTE") return CUOTA.POR_VENCER;
  const dias = diasSinEntrenar(alumno.ultimo_entreno_at, ahora);
  if (dias !== null && dias >= DIAS_INACTIVO) return { rotulo: `Inactivo ${dias} d`, tono: "warning" };
  if (alumno.estado_membresia && alumno.estado_membresia !== "ACTIVA") return { rotulo: "Inactivo", tono: "neutral" };
  // `plan_activo: null` es «la base dice que no tiene»; sin el campo no se sabe y no se avisa.
  if (alumno.actividades?.includes("RUTINAS") && alumno.plan_activo === null) return { rotulo: "Sin rutina", tono: "warning" };
  return cuota ? CUOTA[estadoCuotaDe(cuota)] : null;
}
