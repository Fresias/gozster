/**
 * GOZS-1530: predicado único "es alumno", espejo de `public.es_alumno(rol, tambien_entrena)` en SQL.
 * Alumno es quien tiene rol ALUMNO o un entrenador/admin con «También entrena» activo. Tener
 * `profesor_asignado_id` ya no alcanza: en un auxiliar apunta al ADMIN que lo creó.
 */
export function esAlumno(perfil: { rol?: string | null; tambien_entrena?: boolean | null } | null | undefined): boolean {
  if (!perfil) return false;
  return perfil.rol === "ALUMNO" || perfil.tambien_entrena === true;
}
