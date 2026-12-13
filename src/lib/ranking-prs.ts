import type { PrView, RankingPR, Reserva } from "@/types/database.types";

/** Inscripto de una clase tal como lo devuelve `vista_ranking`. */
export type ReservaRanking = Pick<Reserva, "id" | "clase_id" | "alumno_id" | "estado" | "created_at" | "updated_at">;

/**
 * GOZS-1448 (T-21d): respuesta de `vista_ranking(p_ejercicio_id, p_clase_id, p_cursor, p_limite)`. Con
 * inscriptos en la clase, sus reservas y sus marcas en el ejercicio (modo `clase`); sin clase o con la
 * clase vacía, las marcas de los alumnos del coach (modo `general`). Sin ejercicio pedido, el servidor
 * elige el que más marcas tiene. Las filas tienen la forma de `v_prs`.
 */
export interface VistaRanking {
  modo: "clase" | "general";
  ejercicio_id: string | null;
  reservas: ReservaRanking[];
  filas: PrView[];
  cursor: { peso_kg: number; alumno_id: string } | null;
}

/** Filas por página de `vista_ranking`. */
export const RANKING_PAGINA = 100;

/**
 * Adapta los PRs de `v_prs` (por alumno y ejercicio, desde registro_series)
 * al formato por clase que usa el ranking: cada PR se asigna a las clases
 * en las que el alumno tiene reserva.
 */
export function prsDeClasesDesdeVista(
  filas: PrView[],
  reservas: { clase_id: string; alumno_id: string }[],
): RankingPR[] {
  const porAlumno = new Map<string, PrView[]>();
  for (const f of filas) {
    porAlumno.set(f.alumno_id, [...(porAlumno.get(f.alumno_id) ?? []), f]);
  }
  return reservas.flatMap((r) =>
    (porAlumno.get(r.alumno_id) ?? []).map((f) => ({
      id: `${r.clase_id}:${f.serie_id}`,
      clase_id: r.clase_id,
      alumno_id: f.alumno_id,
      ejercicio_id: f.ejercicio_id,
      peso_kg: f.peso_kg,
      reps: f.reps,
      fecha: f.fecha,
      registrado_por: f.alumno_id,
      created_at: f.fecha,
      updated_at: f.fecha,
    })),
  );
}

/** Días hacia atrás y hacia adelante de las clases que lista el ranking (GOZS-1408). */
export const RANKING_DIAS_ATRAS = 28;
export const RANKING_DIAS_ADELANTE = 7;

/**
 * GOZS-1408: rango de clases del ranking (cuatro semanas atrás y una adelante): el SSR ya no lee
 * todas las clases ni todas las reservas de la historia del gimnasio en cada visita.
 */
export function rangoClasesRanking(ahora: Date = new Date()): { desde: string; hasta: string } {
  const dia = 86_400_000;
  return {
    desde: new Date(ahora.getTime() - RANKING_DIAS_ATRAS * dia).toISOString(),
    hasta: new Date(ahora.getTime() + RANKING_DIAS_ADELANTE * dia).toISOString(),
  };
}
