import type { Perfil } from "@/types/database.types";
import { estaDeBaja } from "@/lib/baja-alumno";
import { FILTRO_INICIAL_DIRECTORIO, type AlumnoVista, type SemillaDirectorio } from "@/services/vista-alumnos-service";

/**
 * GOZS-1445: la primera página del directorio que la página de Inicio lee en el servidor
 * (`vista_alumnos` + `contar_alumnos`, pestaña Activos), armada desde los alumnos de un spec.
 * Los specs de render estático no corren efectos: sin semilla, el directorio en modo real queda vacío.
 */
export function semillaDirectorio(userId: string, alumnos: Perfil[]): SemillaDirectorio {
  const activos = alumnos.filter((a) => !estaDeBaja(a));
  return {
    userId,
    filtro: FILTRO_INICIAL_DIRECTORIO,
    pagina: { filas: activos.map((a) => ({ ...a, plan_activo: null }) as AlumnoVista), siguiente: null },
    conteo: { todos: activos.length, al_dia: 0, pendiente: 0, nuevos: 0, activos: activos.length, baja: alumnos.length - activos.length },
  };
}
