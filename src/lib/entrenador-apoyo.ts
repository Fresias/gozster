import type { Perfil } from "@/types/database.types";

export interface EntrenadorApoyoViewer {
  userId?: string | null;
  rol?: string | null;
  /** GOZS-1412: permiso financiero del perfil del usuario (`perfiles.acceso_financiero`). */
  accesoFinanciero?: boolean | null;
}

export interface CoachCandidato {
  id: string;
  nombre: string;
  rol: "ENTRENADOR" | "ADMIN" | "ALUMNO";
}

type PerfilVinculo = Pick<Perfil, "id" | "profesor_asignado_id" | "profesor_apoyo_id">;

/** Devuelve true si el usuario actual es el entrenador titular del alumno. */
export function esEntrenadorTitular(
  alumno: Pick<Perfil, "profesor_asignado_id">,
  viewer?: EntrenadorApoyoViewer | null,
): boolean {
  return Boolean(viewer?.userId && alumno.profesor_asignado_id === viewer.userId);
}

/** Devuelve true si el usuario actual está asignado como entrenador de apoyo (y no es el titular). */
export function esEntrenadorDeApoyo(
  alumno: Pick<Perfil, "profesor_asignado_id" | "profesor_apoyo_id">,
  viewer?: EntrenadorApoyoViewer | null,
): boolean {
  if (!viewer?.userId) return false;
  return (
    alumno.profesor_apoyo_id === viewer.userId &&
    alumno.profesor_asignado_id !== viewer.userId
  );
}

/**
 * Puede asignar/quitar entrenador de apoyo: solo ADMIN o el entrenador titular del alumno
 * (en línea con fn_proteger_campos_perfil).
 * Si no hay userId (modo demo / render aislado sin sesión), permite operar salvo rol ALUMNO.
 */
export function puedeGestionarEntrenadorApoyo(
  alumno: Pick<Perfil, "profesor_asignado_id">,
  viewer?: EntrenadorApoyoViewer | null,
): boolean {
  if (viewer?.rol === "ADMIN") return true;
  if (viewer?.rol === "ALUMNO") return false;
  if (viewer?.userId) return esEntrenadorTitular(alumno, viewer);
  return true;
}

/**
 * GOZS-1412/1768: puede VER dinero (cobros, cuotas, pagos, membresías y totales); operar es `puedeOperarFinanzas`:
 * - ADMIN siempre;
 * - ENTRENADOR solo con el permiso financiero que le habilita el head coach, en solo lectura y solo de sus
 *   alumnos asignados (en línea con `tiene_acceso_financiero`);
 * - sin sesión (modo demo / render aislado) se permite, salvo rol ALUMNO.
 */
export function puedeVerFinanzas(viewer?: EntrenadorApoyoViewer | null): boolean {
  if (viewer?.rol === "ADMIN") return true;
  if (viewer?.rol === "ALUMNO") return false;
  if (viewer?.userId) return viewer.accesoFinanciero === true;
  return true;
}

/**
 * GOZS-1768: registrar cobros (alta con cobro, pagos) es solo del head coach (ADMIN). El ENTRENADOR con
 * finanzas habilitadas las ve en solo lectura (`es_entrenador_financiero_de` = head coach). Sin rol conocido
 * (modo demo / render aislado) se permite, como en `puedeVerFinanzas`.
 */
export function puedeOperarFinanzas(rol?: string | null): boolean {
  return rol !== "ENTRENADOR" && rol !== "ALUMNO";
}

/** GOZS-1412: solo el ADMIN habilita o revoca el permiso financiero de un entrenador. */
export function puedeGestionarPermisoFinanciero(
  perfil: Pick<Perfil, "rol">,
  viewer?: EntrenadorApoyoViewer | null,
): boolean {
  return viewer?.rol === "ADMIN" && perfil.rol === "ENTRENADOR";
}

/**
 * Filtra candidatos válidos para `profesor_apoyo_id` según `chk_perfiles_apoyo_vinculo`
 * y `fn_normalizar_apoyo_perfil`: rol ENTRENADOR/ADMIN, distinto del alumno y del titular.
 */
export function filtrarCandidatosEntrenadorApoyo(
  coaches: CoachCandidato[],
  alumno: Pick<PerfilVinculo, "id" | "profesor_asignado_id">,
): CoachCandidato[] {
  return coaches.filter(
    (c) =>
      (c.rol === "ENTRENADOR" || c.rol === "ADMIN") &&
      c.id !== alumno.id &&
      c.id !== alumno.profesor_asignado_id,
  );
}
