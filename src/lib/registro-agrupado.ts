import { formatearNumero } from "./formato";
import type { HistoricalLoadEntry } from "@/types/historial";

/**
 * GOZS-1698 · Registro (Studio) agrupado por ejercicio y por sesión.
 *
 * Todo sale de `historialCargas`, que la ficha ya tiene en memoria: no hay consultas nuevas
 * (ADR-007, sin N+1). Ejercicio = `serie.ejercicio_id` (o el nombre, si falta el id).
 */
export type SerieRegistro = HistoricalLoadEntry["series"][number];

export interface SesionDeEjercicio {
  sesionId: string;
  fecha: string;
  plan: HistoricalLoadEntry["plan"];
  series: SerieRegistro[];
  /** Peso más alto de la sesión para este ejercicio; `null` si no hubo kilos (movilidad, core). */
  pesoMax: number | null;
}

export interface EjercicioAgrupado {
  id: string;
  nombre: string;
  /** Sesiones del ejercicio, la más reciente primero. */
  sesiones: SesionDeEjercicio[];
  ultimaFecha: string;
  /** Mejor peso de todas las sesiones; `null` si nunca hubo kilos. */
  mejorPeso: number | null;
  /** Peso máximo de la última sesión con kilos. */
  ultimoPeso: number | null;
  /** Peso máximo por sesión, de la más vieja a la más nueva (mini-línea). Solo sesiones con kilos. */
  evolucion: number[];
}

export interface FilaEjercicioEnSesion {
  id: string;
  nombre: string;
  series: SerieRegistro[];
}

const tiempo = (fecha: string) => {
  const t = new Date(fecha).getTime();
  return Number.isNaN(t) ? 0 : t;
};

/** Clave del ejercicio: el id, o el nombre si la serie no trae id. */
export const claveEjercicio = (s: SerieRegistro) => s.ejercicio_id || `nombre:${s.ejercicioNombre}`;

const pesoValido = (s: SerieRegistro): number | null =>
  typeof s.peso_kg === "number" && Number.isFinite(s.peso_kg) && s.peso_kg > 0 ? s.peso_kg : null;

const maxPeso = (series: SerieRegistro[]): number | null =>
  series.reduce<number | null>((max, s) => {
    const p = pesoValido(s);
    return p !== null && (max === null || p > max) ? p : max;
  }, null);

const porNumeroSerie = (a: SerieRegistro, b: SerieRegistro) => (a.numero_serie ?? 0) - (b.numero_serie ?? 0);

/**
 * Agrupa por ejercicio y, dentro de cada uno, por sesión. Ejercicios ordenados por la fecha de su
 * última sesión (desc.); sesiones por fecha (desc.); series por número de serie.
 */
export function agruparPorEjercicio(entries: HistoricalLoadEntry[]): EjercicioAgrupado[] {
  const mapa = new Map<string, { nombre: string; sesiones: Map<string, SesionDeEjercicio> }>();

  entries.forEach((entry, idx) => {
    const sesionId = entry.sesion.id || `ses-${idx}`;
    for (const serie of entry.series) {
      const clave = claveEjercicio(serie);
      let ej = mapa.get(clave);
      if (!ej) {
        ej = { nombre: serie.ejercicioNombre, sesiones: new Map() };
        mapa.set(clave, ej);
      }
      let ses = ej.sesiones.get(sesionId);
      if (!ses) {
        ses = { sesionId, fecha: entry.sesion.fecha, plan: entry.plan ?? null, series: [], pesoMax: null };
        ej.sesiones.set(sesionId, ses);
      }
      ses.series.push(serie);
    }
  });

  const resultado: EjercicioAgrupado[] = [];
  for (const [id, ej] of mapa) {
    const sesiones = [...ej.sesiones.values()]
      .map((s) => ({ ...s, series: [...s.series].sort(porNumeroSerie), pesoMax: maxPeso(s.series) }))
      .sort((a, b) => tiempo(b.fecha) - tiempo(a.fecha));
    const conPeso = sesiones.filter((s) => s.pesoMax !== null);
    resultado.push({
      id,
      nombre: ej.nombre,
      sesiones,
      ultimaFecha: sesiones[0]?.fecha ?? "",
      mejorPeso: conPeso.reduce<number | null>((m, s) => (m === null || s.pesoMax! > m ? s.pesoMax : m), null),
      ultimoPeso: conPeso[0]?.pesoMax ?? null,
      evolucion: conPeso.map((s) => s.pesoMax as number).reverse(),
    });
  }
  return resultado.sort((a, b) => tiempo(b.ultimaFecha) - tiempo(a.ultimaFecha));
}

/** Vista «Por sesión»: las series de una sesión, un renglón por ejercicio (sin intercalarse). */
export function agruparSeriesDeSesion(series: SerieRegistro[]): FilaEjercicioEnSesion[] {
  const mapa = new Map<string, FilaEjercicioEnSesion>();
  for (const s of series) {
    const clave = claveEjercicio(s);
    const fila = mapa.get(clave) ?? { id: clave, nombre: s.ejercicioNombre, series: [] };
    fila.series.push(s);
    mapa.set(clave, fila);
  }
  return [...mapa.values()].map((f) => ({ ...f, series: f.series.sort(porNumeroSerie) }));
}

/** Texto de una serie: «100×5»; sin kilos, «×12». */
export function textoSerie(s: SerieRegistro): string {
  const p = pesoValido(s);
  return p !== null ? `${formatearNumero(p)}×${s.reps_hechas ?? 0}` : `×${s.reps_hechas ?? 0}`;
}
