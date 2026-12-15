import type { AlumnoCuestionarioInicial } from "@/types/database.types";

/** GOZS-1495: preguntas cerradas del cuestionario inicial (mismas listas que los CHECK de la base). */

export const OBJETIVOS = [
  "Hipertrofia",
  "Fuerza",
  "Pérdida de grasa",
  "Salud",
  "Rendimiento deportivo",
  "Otro",
] as const;
export type Objetivo = (typeof OBJETIVOS)[number];

export const ZONAS_LESION = [
  { id: "CUELLO", label: "Cuello" },
  { id: "HOMBRO", label: "Hombro" },
  { id: "CODO", label: "Codo" },
  { id: "MUNECA_MANO", label: "Muñeca o mano" },
  { id: "ESPALDA_ALTA", label: "Espalda alta" },
  { id: "LUMBAR", label: "Zona lumbar" },
  { id: "CADERA", label: "Cadera" },
  { id: "RODILLA", label: "Rodilla" },
  { id: "TOBILLO_PIE", label: "Tobillo o pie" },
  { id: "OTRA", label: "Otra" },
] as const;
export type ZonaLesion = (typeof ZONAS_LESION)[number]["id"];

export const LUGARES = [
  { id: "GYM", label: "Gimnasio" },
  { id: "CASA", label: "Casa" },
  { id: "OTRO", label: "Otro" },
] as const;
export type Lugar = (typeof LUGARES)[number]["id"];

/** GOZS-1523: experiencia entrenando (mismas claves que chk_cuestionario_experiencia_nivel). */
export const EXPERIENCIAS = [
  { id: "NUNCA", label: "Nunca entrené" },
  { id: "MENOS_6_MESES", label: "Menos de 6 meses" },
  { id: "DE_6_MESES_A_2_ANOS", label: "6 meses a 2 años" },
  { id: "MAS_2_ANOS", label: "Más de 2 años" },
] as const;
export type Experiencia = (typeof EXPERIENCIAS)[number]["id"];

export const DIAS_OPCIONES = [1, 2, 3, 4, 5, 6, 7] as const;
export const MINUTOS_OPCIONES = [30, 45, 60, 75, 90, 120] as const;

/** Lo que el alumno va marcando; `null` = todavía no eligió (un campo vacío no es un valor). */
export interface RespuestasCuestionario {
  objetivo: Objetivo | null;
  objetivoDetalle: string;
  experiencia: Experiencia | null;
  entrenaFuerza: boolean;
  disciplina: string;
  dias: number | null;
  minutos: number | null;
  tieneLesiones: boolean | null;
  zonas: ZonaLesion[];
  lesionesDetalle: string;
  lugar: Lugar | null;
  lugarDetalle: string;
}

export const RESPUESTAS_VACIAS: RespuestasCuestionario = {
  objetivo: null,
  objetivoDetalle: "",
  experiencia: null,
  entrenaFuerza: false,
  disciplina: "",
  dias: null,
  minutos: null,
  tieneLesiones: null,
  zonas: [],
  lesionesDetalle: "",
  lugar: null,
  lugarDetalle: "",
};

export type CampoCuestionario = "objetivo" | "objetivoDetalle" | "experiencia" | "dias" | "minutos" | "lesiones" | "zonas" | "lugar" | "lugarDetalle";

/** Valida en el borde. Devuelve un mensaje por campo incompleto (vacío si se puede enviar). */
export function validarCuestionario(r: RespuestasCuestionario): Partial<Record<CampoCuestionario, string>> {
  const e: Partial<Record<CampoCuestionario, string>> = {};
  if (!r.objetivo) e.objetivo = "Elegí tu objetivo.";
  else if (r.objetivo === "Otro" && !r.objetivoDetalle.trim()) e.objetivoDetalle = "Contanos cuál es tu objetivo.";
  if (!r.experiencia) e.experiencia = "Elegí cuánta experiencia tenés entrenando.";
  if (r.dias === null) e.dias = "Elegí cuántos días por semana podés entrenar.";
  if (r.minutos === null) e.minutos = "Elegí cuántos minutos por sesión tenés.";
  if (r.tieneLesiones === null) e.lesiones = "Indicá si tenés lesiones o molestias.";
  else if (r.tieneLesiones && r.zonas.length === 0) e.zonas = "Marcá al menos una zona del cuerpo.";
  if (!r.lugar) e.lugar = "Elegí dónde entrenás.";
  else if (r.lugar === "OTRO" && !r.lugarDetalle.trim()) e.lugarDetalle = "Contanos dónde entrenás.";
  return e;
}

/** Fila a insertar (una sola vez) en `alumno_cuestionario_inicial`. Supone respuestas ya validadas. */
export function aRegistroCuestionario(
  r: RespuestasCuestionario,
): Partial<AlumnoCuestionarioInicial> {
  const conLesiones = r.tieneLesiones === true;
  return {
    objetivo_principal: r.objetivo,
    objetivo_detalle: r.objetivo === "Otro" ? r.objetivoDetalle.trim() : null,
    experiencia_nivel: r.experiencia,
    entrena_fuerza_actualmente: r.entrenaFuerza,
    experiencia_disciplina: r.disciplina.trim() || null,
    dias_disponibles_semana: r.dias,
    minutos_por_sesion: r.minutos,
    tiene_lesiones: r.tieneLesiones,
    zonas_lesion: conLesiones ? r.zonas : [],
    molestias_o_lesiones_previas: conLesiones ? r.lesionesDetalle.trim() || null : null,
    lugar_entrenamiento: r.lugar,
    lugar_detalle: r.lugar === "OTRO" ? r.lugarDetalle.trim() : null,
  };
}

const etiquetaZona = (id: string) => ZONAS_LESION.find((z) => z.id === id)?.label ?? id;
const etiquetaExperiencia = (id: string) => EXPERIENCIAS.find((x) => x.id === id)?.label ?? id;
const etiquetaLugar = (id: string) => LUGARES.find((l) => l.id === id)?.label ?? id;

/** Texto legible de cada respuesta, para el resumen del alumno y la ficha en Studio. */
export function resumenCuestionario(c: AlumnoCuestionarioInicial) {
  const objetivo = c.objetivo_principal
    ? c.objetivo_detalle
      ? `${c.objetivo_principal}: ${c.objetivo_detalle}`
      : c.objetivo_principal
    : null;
  // Enviado antes de GOZS-1523: sin nivel de experiencia → null ("sin dato" en la vista).
  const experiencia = c.experiencia_nivel
    ? [
        etiquetaExperiencia(c.experiencia_nivel),
        c.entrena_fuerza_actualmente ? "entrena fuerza actualmente" : "no entrena fuerza actualmente",
        c.experiencia_disciplina,
      ]
        .filter(Boolean)
        .join(" · ")
    : null;
  const dias = c.dias_disponibles_semana ? `${c.dias_disponibles_semana} días por semana` : null;
  const disponibilidad = dias
    ? c.minutos_por_sesion
      ? `${dias} · ${c.minutos_por_sesion} min por sesión`
      : dias
    : null;
  let lesiones: string | null;
  if (c.tiene_lesiones === true) {
    const zonas = (c.zonas_lesion ?? []).map(etiquetaZona).join(", ");
    lesiones = [zonas, c.molestias_o_lesiones_previas].filter(Boolean).join(" — ");
  } else if (c.tiene_lesiones === false) {
    lesiones = "No";
  } else {
    // Cuestionario opcional anterior: solo texto libre.
    lesiones = c.molestias_o_lesiones_previas || null;
  }
  const lugar = c.lugar_entrenamiento
    ? c.lugar_detalle
      ? `${etiquetaLugar(c.lugar_entrenamiento)}: ${c.lugar_detalle}`
      : etiquetaLugar(c.lugar_entrenamiento)
    : c.equipamiento_disponible || null;
  return { objetivo, experiencia, disponibilidad, lesiones, lugar };
}

/**
 * La app se bloquea si el coach pidió el cuestionario y no hay uno enviado (en el servidor o en la cola
 * local offline): completarlo sin señal levanta el bloqueo en el acto.
 */
export function debeBloquearPorCuestionario(
  requerido: boolean | null | undefined,
  cuestionario: Pick<AlumnoCuestionarioInicial, "completado_at"> | null | undefined,
): boolean {
  return requerido === true && !cuestionario?.completado_at;
}

/** Fila de INSERT (sin `id` local) que mandan el guardado directo y la cola offline. */
export function filaCuestionarioInicial(p: Partial<AlumnoCuestionarioInicial> & { alumno_id: string }) {
  return {
    alumno_id: p.alumno_id,
    objetivo_principal: p.objetivo_principal ?? null,
    objetivo_detalle: p.objetivo_detalle ?? null,
    experiencia_previa: p.experiencia_previa ?? null,
    experiencia_nivel: p.experiencia_nivel ?? null,
    entrena_fuerza_actualmente: p.entrena_fuerza_actualmente ?? null,
    experiencia_disciplina: p.experiencia_disciplina ?? null,
    dias_disponibles_semana: p.dias_disponibles_semana ?? null,
    minutos_por_sesion: p.minutos_por_sesion ?? null,
    tiene_lesiones: p.tiene_lesiones ?? null,
    zonas_lesion: p.zonas_lesion ?? [],
    molestias_o_lesiones_previas: p.molestias_o_lesiones_previas ?? null,
    equipamiento_disponible: p.equipamiento_disponible ?? null,
    lugar_entrenamiento: p.lugar_entrenamiento ?? null,
    lugar_detalle: p.lugar_detalle ?? null,
    respuestas_extra: p.respuestas_extra ?? {},
    ...(p.completado_at ? { completado_at: p.completado_at } : {}),
  };
}
