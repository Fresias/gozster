import type {
  DiaRutina,
  Ejercicio,
  EjercicioEnRutina,
  Perfil,
  PlanEntrenamiento,
} from "@/types/database.types";
import { PLANTILLAS_GENERICAS, type PlantillaGenerica } from "@/services/plantillas-genericas";

/**
 * GOZS-1497: todo lo que se puede asignar a un alumno desde «Asignar rutina».
 * - `generica`: catálogo fijo del producto.
 * - `mia`: plantillas (sin alumno) que el coach ve: las suyas y las compartidas con él.
 * - `alumno`: rutinas de OTROS alumnos del coach. RLS ya limita `planes` a sus alumnos;
 *   igual se exige que el alumno esté en `alumnos` para no mostrar filas huérfanas.
 * Asignar cualquiera de ellas clona (RPC `asignar_rutina_a_alumno`): el original no cambia.
 */
export type OrigenRutina = "generica" | "mia" | "alumno";

export interface RutinaAsignable extends PlantillaGenerica {
  origen: OrigenRutina;
  /** Dueño de la rutina cuando `origen === "alumno"`. */
  alumnoId?: string;
  alumnoNombre?: string;
  /** GOZS-1524: enfoque de la rutina (`planes_entrenamiento.tags`); vacío = sin etiqueta. */
  tags?: readonly string[];
}

export const ETIQUETA_ORIGEN: Record<OrigenRutina, string> = {
  generica: "Genérica",
  mia: "Mi plantilla",
  alumno: "De alumno",
};

const IDS_GENERICAS = new Set(PLANTILLAS_GENERICAS.map((p) => p.id));

export function construirRutinasAsignables(
  fuente: {
    planes: readonly PlanEntrenamiento[];
    dias: readonly DiaRutina[];
    ejerciciosEnRutina: readonly EjercicioEnRutina[];
    ejercicios: readonly Ejercicio[];
    alumnos: readonly Perfil[];
  },
  alumnoDestinoId: string | null,
): RutinaAsignable[] {
  const nombreAlumno = new Map(fuente.alumnos.map((a) => [a.id, a.nombre_completo]));
  const nombreEjercicio = new Map(fuente.ejercicios.map((e) => [e.id, e.nombre]));
  const out: RutinaAsignable[] = [];

  for (const plan of fuente.planes) {
    if (IDS_GENERICAS.has(plan.id)) continue; // el catálogo genérico lo aporta el modal
    let origen: OrigenRutina;
    let alumnoNombre: string | undefined;
    if (plan.alumno_id === null) {
      // Un borrador de plantilla todavía no está listo para asignarse
      if (plan.estado === "BORRADOR") continue;
      origen = "mia";
    } else {
      if (plan.alumno_id === alumnoDestinoId) continue;
      alumnoNombre = nombreAlumno.get(plan.alumno_id);
      if (!alumnoNombre) continue;
      origen = "alumno";
    }

    const dias = fuente.dias
      .filter((d) => d.plan_id === plan.id)
      .sort((a, b) => a.orden - b.orden)
      .map((d) => ({
        id: d.id,
        nombre: d.nombre,
        orden: d.orden,
        repetible: d.repetible,
        ejercicios: fuente.ejerciciosEnRutina
          .filter((e) => e.dia_id === d.id)
          .sort((a, b) => a.orden - b.orden)
          .map((e) => ({
            nombre: nombreEjercicio.get(e.ejercicio_id) ?? "Ejercicio",
            orden: e.orden,
            series: e.series,
            repeticiones: e.repeticiones,
            descanso_segundos: e.descanso_segundos ?? 0,
            rpe_objetivo: e.rpe_objetivo,
            notas: e.notas,
          })),
      }));

    out.push({
      id: plan.id,
      nombre: plan.nombre,
      descripcion: plan.comentarios ?? "",
      comentarios: "",
      categoria: origen === "alumno" ? `Rutina de ${alumnoNombre}` : ETIQUETA_ORIGEN.mia,
      dias,
      origen,
      tags: plan.tags ?? [],
      ...(origen === "alumno" ? { alumnoId: plan.alumno_id!, alumnoNombre } : {}),
    });
  }

  // Plantillas primero; las de alumno agrupadas por alumno
  return out.sort(
    (a, b) =>
      (a.origen === "mia" ? 0 : 1) - (b.origen === "mia" ? 0 : 1) ||
      (a.alumnoNombre ?? "").localeCompare(b.alumnoNombre ?? "", "es") ||
      a.nombre.localeCompare(b.nombre, "es"),
  );
}

export interface FiltrosRutinasAsignables {
  busqueda: string;
  origen: OrigenRutina | "todas";
  /** Id del alumno dueño; "" = todos. */
  alumnoId: string;
  /** GOZS-1524: etiqueta/enfoque exacto; "" = todas (incluye las rutinas sin etiqueta). */
  etiqueta?: string;
}

/** GOZS-1524: etiquetas presentes en las rutinas visibles, sin repetir y ordenadas. */
export function etiquetasDeRutinas(rutinas: readonly RutinaAsignable[]): string[] {
  const vistas = new Set<string>();
  for (const r of rutinas) for (const t of r.tags ?? []) if (t.trim()) vistas.add(t);
  return [...vistas].sort((a, b) => a.localeCompare(b, "es"));
}

const normalizar = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

export function filtrarRutinasAsignables(
  rutinas: readonly RutinaAsignable[],
  { busqueda, origen, alumnoId, etiqueta }: FiltrosRutinasAsignables,
): RutinaAsignable[] {
  const q = normalizar(busqueda);
  return rutinas.filter(
    (r) =>
      (origen === "todas" || r.origen === origen) &&
      (!alumnoId || r.alumnoId === alumnoId) &&
      (!etiqueta || (r.tags ?? []).includes(etiqueta)) &&
      (!q || normalizar(r.nombre).includes(q)),
  );
}
