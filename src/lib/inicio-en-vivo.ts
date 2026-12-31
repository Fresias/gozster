import { MAX_INACTIVIDAD_SESION_MS } from "@/lib/athlete/sesion-vigencia";
import { formatearDinero, formatearNumero } from "@/lib/formato";
import type { AccesoFinanzas } from "@/lib/permisos-org";

/**
 * Inicio · «Entrenando ahora» y «Actividad» (Coach Studio). Todo puro: los bloques llegan en `sync_studio`
 * (`entrenando_ahora`, `actividad`) y la hora la da el reloj de un minuto de quien llama; acá no se lee ningún reloj.
 *
 * Qué va en cada lugar (no se repite el mismo dato en dos secciones):
 *  - Sesión en curso: solo en «Entrenando ahora».
 *  - Dolor sin atender: en «Para revisar hoy». «Entrenando ahora» solo marca la sesión con el nivel, sin detalle.
 *  - Alta de alumno: en los avisos de alta de Equipo.
 *  - «Actividad»: pago informado que espera confirmación (según rol) y sesión terminada en las últimas 24 horas.
 * La base ya filtra así; `leerActividad` descarta cualquier otro tipo para que la pantalla no dependa de eso.
 */

export type NivelDolor = "bajo" | "medio" | "alto";

export interface SesionEnVivo {
  sesionId: string;
  alumnoId: string;
  alumnoNombre: string;
  diaNombre: string | null;
  rutinaNombre: string | null;
  empezoAt: string;
  /** Cuándo llegó el último dato a la base. El teléfono manda cuando tiene señal. */
  ultimoDatoAt: string;
  /** null = no se sabe cuántos pide el día (sesión libre). */
  ejerciciosTotal: number | null;
  ejerciciosHechos: number;
  seriesHechas: number;
  ejercicioActual: string | null;
  dolor: NivelDolor | null;
}

export interface EntrenandoAhora {
  /** Sesiones en curso según la base (puede haber más que las listadas). */
  total: number;
  sesiones: SesionEnVivo[];
}

export type TipoAviso = "pago_informado" | "sesion_terminada";

export interface AvisoActividad {
  /** Clave estable: `pago:<id>` o `sesion:<id>`. */
  id: string;
  tipo: TipoAviso;
  refId: string;
  alumnoId: string;
  alumnoNombre: string;
  cuando: string;
  /** Solo pago informado. null = sin permiso para ver montos. */
  monto: number | null;
  diaNombre: string | null;
  duracionMin: number | null;
  cierreAutomatico: boolean;
}

export interface SerieEnVivo {
  numero: number;
  pesoKg: number;
  reps: number;
  rpe: number | null;
}

export interface EjercicioEnVivo {
  ejercicioId: string;
  nombre: string;
  seriesPrevistas: number | null;
  seriesHechas: number;
  esActual: boolean;
  series: SerieEnVivo[];
}

export interface SeriesSesionEnVivo {
  sesionId: string;
  ejercicios: EjercicioEnVivo[];
}

/** Sin datos nuevos durante este tiempo, la fila avisa que puede ser falta de señal. */
export const UMBRAL_SIN_DATOS_MS = 10 * 60 * 1000;
/** Avisos a la vista antes de «Ver más». */
export const AVISOS_VISIBLES = 4;

const esObjeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : null);
const entero = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const numero = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};
const NIVELES: readonly NivelDolor[] = ["bajo", "medio", "alto"];

/** Bloque `entrenando_ahora` tal como llegó (o como quedó en la copia local): lo que no tiene forma se descarta. */
export function leerEntrenandoAhora(bloque: unknown): EntrenandoAhora {
  if (!esObjeto(bloque) || !Array.isArray(bloque.sesiones)) return { total: 0, sesiones: [] };
  const sesiones: SesionEnVivo[] = [];
  const vistos = new Set<string>();
  for (const s of bloque.sesiones) {
    if (!esObjeto(s)) continue;
    const sesionId = texto(s.sesion_id);
    const alumnoId = texto(s.alumno_id);
    const ultimoDatoAt = texto(s.ultimo_dato_at);
    if (!sesionId || !alumnoId || !ultimoDatoAt || vistos.has(alumnoId)) continue;
    vistos.add(alumnoId);
    const total = numero(s.ejercicios_total);
    sesiones.push({
      sesionId,
      alumnoId,
      alumnoNombre: texto(s.alumno_nombre) ?? "Alumno",
      diaNombre: texto(s.dia_nombre),
      rutinaNombre: texto(s.rutina_nombre),
      empezoAt: texto(s.empezo_at) ?? ultimoDatoAt,
      ultimoDatoAt,
      ejerciciosTotal: total !== null && total > 0 ? Math.floor(total) : null,
      ejerciciosHechos: entero(s.ejercicios_hechos),
      seriesHechas: entero(s.series_hechas),
      ejercicioActual: texto(s.ejercicio_actual),
      dolor: NIVELES.includes(s.dolor as NivelDolor) ? (s.dolor as NivelDolor) : null,
    });
  }
  return { total: Math.max(entero(bloque.total), sesiones.length), sesiones };
}

export type FrescuraSesion = "al_dia" | "sin_datos" | "vencida";

/**
 * Qué tan viejo es el último dato contra el reloj de la pantalla. Pasadas las 3 horas sin datos la sesión
 * venció (misma regla que la app del alumno, `sesion-vigencia.ts`): ya no cuenta como «entrenando ahora».
 */
export function frescuraSesion(ultimoDatoAt: string, ahoraMs: number): FrescuraSesion {
  const ms = Date.parse(ultimoDatoAt);
  if (!Number.isFinite(ms)) return "vencida";
  const sinDatos = ahoraMs - ms;
  if (sinDatos > MAX_INACTIVIDAD_SESION_MS) return "vencida";
  return sinDatos > UMBRAL_SIN_DATOS_MS ? "sin_datos" : "al_dia";
}

/** Las sesiones que siguen vigentes a esta hora: la copia local de ayer no muestra a nadie «entrenando». */
export function sesionesVigentes(sesiones: readonly SesionEnVivo[], ahoraMs: number): SesionEnVivo[] {
  return sesiones.filter((s) => frescuraSesion(s.ultimoDatoAt, ahoraMs) !== "vencida");
}

export function textoCuentaEntrenando(n: number): string {
  return n === 1 ? "1 alumno" : `${n} alumnos`;
}

/** «2 de 6 ejercicios»; sin día asignado, las series que lleva. */
export function textoAvance(s: Pick<SesionEnVivo, "ejerciciosTotal" | "ejerciciosHechos" | "seriesHechas">): string {
  if (s.ejerciciosTotal !== null) {
    return `${Math.min(s.ejerciciosHechos, s.ejerciciosTotal)} de ${s.ejerciciosTotal} ${s.ejerciciosTotal === 1 ? "ejercicio" : "ejercicios"}`;
  }
  if (s.seriesHechas === 0) return "Sin series todavía";
  return s.seriesHechas === 1 ? "1 serie" : `${s.seriesHechas} series`;
}

export function rotuloDia(s: Pick<SesionEnVivo, "diaNombre">): string {
  return s.diaNombre ?? "Sesión libre";
}

/** Bloque `actividad`: solo los tipos de esta sección, una vez cada aviso. */
export function leerActividad(bloque: unknown): AvisoActividad[] {
  if (!esObjeto(bloque) || !Array.isArray(bloque.avisos)) return [];
  const avisos: AvisoActividad[] = [];
  const vistos = new Set<string>();
  for (const a of bloque.avisos) {
    if (!esObjeto(a)) continue;
    const tipo = a.tipo === "pago_informado" || a.tipo === "sesion_terminada" ? a.tipo : null;
    const id = texto(a.id);
    const refId = texto(a.ref_id);
    const alumnoId = texto(a.alumno_id);
    const cuando = texto(a.cuando);
    if (!tipo || !id || !refId || !alumnoId || !cuando || vistos.has(id)) continue;
    vistos.add(id);
    const monto = tipo === "pago_informado" ? numero(a.monto) : null;
    const duracion = numero(a.duracion_min);
    avisos.push({
      id,
      tipo,
      refId,
      alumnoId,
      alumnoNombre: texto(a.alumno_nombre) ?? "Alumno",
      cuando,
      monto: monto !== null && monto > 0 ? monto : null,
      diaNombre: texto(a.dia_nombre),
      duracionMin: duracion !== null && duracion > 0 ? Math.round(duracion) : null,
      cierreAutomatico: a.cierre_automatico === true,
    });
  }
  return avisos;
}

/**
 * Lo que esta persona ve en «Actividad»: sin lo que descartó y, sin acceso a finanzas, sin los pagos
 * (lo que el rol no puede no se renderiza, aunque llegara).
 */
export function avisosVisibles(
  avisos: readonly AvisoActividad[],
  opciones: { finanzas: AccesoFinanzas; descartados?: ReadonlySet<string> },
): AvisoActividad[] {
  return avisos.filter(
    (a) => !opciones.descartados?.has(a.id) && (a.tipo !== "pago_informado" || opciones.finanzas !== "ninguno"),
  );
}

/** Solo el head coach confirma: para el resto el pago informado es de lectura. */
export function esperaRespuesta(aviso: Pick<AvisoActividad, "tipo">, finanzas: AccesoFinanzas): boolean {
  return aviso.tipo === "pago_informado" && finanzas === "completo";
}

export function textoAviso(aviso: AvisoActividad): string {
  if (aviso.tipo === "pago_informado") {
    return aviso.monto !== null ? `Informó un pago de ${formatearDinero(aviso.monto)}` : "Informó un pago";
  }
  if (aviso.cierreAutomatico) {
    return aviso.diaNombre
      ? `Su sesión de ${aviso.diaNombre} se cerró sola tras 3 horas sin actividad`
      : "Su sesión se cerró sola tras 3 horas sin actividad";
  }
  const que = aviso.diaNombre ? `Terminó ${aviso.diaNombre}` : "Terminó una sesión";
  return aviso.duracionMin !== null ? `${que} · ${aviso.duracionMin} min` : que;
}

/** Tipo que espera `descartar_actividad` (lista cerrada en la base). */
export function tipoDescarte(tipo: TipoAviso): "PAGO_INFORMADO" | "SESION_TERMINADA" {
  return tipo === "pago_informado" ? "PAGO_INFORMADO" : "SESION_TERMINADA";
}

export function textoCuentaAvisos(n: number): string {
  return n === 1 ? "1 aviso" : `${n} avisos`;
}

/** Respuesta de `sesion_en_vivo_series`. */
export function leerSeriesSesion(dato: unknown): SeriesSesionEnVivo | null {
  if (!esObjeto(dato) || !Array.isArray(dato.ejercicios)) return null;
  const sesionId = texto(dato.sesion_id);
  if (!sesionId) return null;
  const ejercicios: EjercicioEnVivo[] = [];
  for (const e of dato.ejercicios) {
    if (!esObjeto(e)) continue;
    const ejercicioId = texto(e.ejercicio_id);
    if (!ejercicioId) continue;
    const previstas = numero(e.series_previstas);
    const series: SerieEnVivo[] = [];
    for (const q of Array.isArray(e.series) ? e.series : []) {
      if (!esObjeto(q)) continue;
      const n = numero(q.numero);
      if (n === null) continue;
      series.push({ numero: n, pesoKg: numero(q.peso_kg) ?? 0, reps: entero(q.reps), rpe: numero(q.rpe) });
    }
    ejercicios.push({
      ejercicioId,
      nombre: texto(e.nombre) ?? "Ejercicio",
      seriesPrevistas: previstas !== null && previstas > 0 ? Math.floor(previstas) : null,
      seriesHechas: entero(e.series_hechas),
      esActual: e.es_actual === true,
      series,
    });
  }
  return { sesionId, ejercicios };
}

export type EstadoEjercicio = "hecho" | "curso" | "pendiente";

export function estadoEjercicio(e: Pick<EjercicioEnVivo, "seriesPrevistas" | "seriesHechas" | "esActual">): EstadoEjercicio {
  if (e.esActual) return "curso";
  if (e.seriesHechas === 0) return "pendiente";
  return e.seriesPrevistas === null || e.seriesHechas >= e.seriesPrevistas ? "hecho" : "curso";
}

export const ROTULO_ESTADO_EJERCICIO: Record<EstadoEjercicio, string> = {
  hecho: "Terminado",
  curso: "En curso",
  pendiente: "Pendiente",
};

/** «2 de 4 series», «4 series», «Sin empezar». */
export function textoSeriesEjercicio(e: Pick<EjercicioEnVivo, "seriesPrevistas" | "seriesHechas">): string {
  if (e.seriesPrevistas !== null && e.seriesHechas < e.seriesPrevistas) {
    return e.seriesHechas === 0 ? "Sin empezar" : `${e.seriesHechas} de ${e.seriesPrevistas} series`;
  }
  if (e.seriesHechas === 0) return "Sin empezar";
  return e.seriesHechas === 1 ? "1 serie" : `${e.seriesHechas} series`;
}

/** «Serie 2 · 82,5 kg × 8 · RPE 8»; sin carga, solo las repeticiones. */
export function textoSerie(s: SerieEnVivo): string {
  const carga = s.pesoKg > 0 ? `${formatearNumero(s.pesoKg)} kg × ${s.reps}` : `${s.reps} ${s.reps === 1 ? "rep" : "reps"}`;
  const rpe = s.rpe !== null ? ` · RPE ${formatearNumero(s.rpe, 1)}` : "";
  return `Serie ${s.numero} · ${carga}${rpe}`;
}
