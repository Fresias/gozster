/** Tipos y constantes del constructor, compartidos por la vista clásica y el Tablero semanal. */
export const TAGS_RUTINA_PREDEFINIDAS = [
  "Fuerza",
  "Hipertrofia",
  "Rehabilitación",
  "Potencia",
  "Peso Corporal",
] as const;

export type TagRutina = typeof TAGS_RUTINA_PREDEFINIDAS[number];

export interface BuilderExercise {
  id: string;
  ejercicio_id: string;
  nombre: string;
  series: number | null;
  repeticiones: string;
  descanso_segundos: number | null;
  /** GOZS-1499: tope del rango de descanso ("60/90" → 60 y 90); null = descanso fijo. */
  descanso_max_segundos?: number | null;
  rpe_objetivo: number | string | null;
  tempo: string;
  tempo_activo: boolean;
  force_rpe_required: boolean;
  notas: string;
  es_superserie: boolean;
  grupo_superserie: number | null;
  tipo_serie: "NORMAL" | "WARMUP" | "DROPSET";
  url_video?: string | null;
  tipo_medicion?: "REPS" | "TIEMPO";
  tiempo_objetivo_segundos?: number | null;
  es_unilateral?: boolean;
}

export interface BuilderDay {
  id: string;
  nombre: string;
  orden: number;
  /** GOZS-1711: el alumno lo hace cuando quiere. Sin valor = la copia local no lo sabe: no viaja al guardar. */
  repetible?: boolean;
  ejercicios: BuilderExercise[];
}

export const DEFAULT_BUILDER_DAYS: BuilderDay[] = [];

export type SaveMode = "guardar" | "version" | "nueva" | "plantilla";
