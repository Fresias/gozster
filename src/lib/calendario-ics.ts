import { DIAS_SEMANA, normalizarDias, normalizarHora } from "@/lib/dias-entreno";
import { ZONA_GIMNASIO, partesLocales } from "@/lib/hora-gimnasio";

/**
 * Archivo de calendario (`.ics`, RFC 5545) para exportar los días de entrenamiento del alumno.
 * Función pura: recibe la fecha de referencia y no lee el reloj. Se arma en el teléfono y no lleva
 * nada de la cuenta: ni nombres, ni rutina, ni enlaces, ni avisos (sin VALARM).
 *
 * Todo texto pasa por `escaparTextoIcs`: una coma, un punto y coma, una barra o un salto de línea sin
 * escapar cambian el significado de la línea, y un salto deja inyectar otro evento o una alarma.
 */

const CRLF = "\r\n";
const MAX_OCTETOS = 75;
const TITULO_POR_DEFECTO = "Entrenamiento";
const DURACION_MIN_POR_DEFECTO = 60;

export const NOMBRE_ARCHIVO_ICS = "entrenamiento-gozster.ics";

/**
 * Escapa un valor de tipo TEXT: barra, punto y coma, coma y cualquier salto de línea. Los demás
 * caracteres de control (el formato no los admite) se quitan.
 */
export function escaparTextoIcs(texto: string): string {
  return String(texto)
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n|\u0085|\u2028|\u2029/g, "\\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}

const octetos = (caracter: string) => new TextEncoder().encode(caracter).length;

/**
 * Pliega una línea a 75 octetos (UTF-8) como pide el formato: corta con CRLF y la continuación
 * empieza con un espacio. Nunca parte un carácter de varios octetos.
 */
export function plegarLineaIcs(linea: string): string {
  const tramos: string[] = [];
  let actual = "";
  let largo = 0;
  for (const caracter of linea) {
    const n = octetos(caracter);
    // Las continuaciones llevan un espacio adelante, que también cuenta.
    const tope = tramos.length === 0 ? MAX_OCTETOS : MAX_OCTETOS - 1;
    if (largo + n > tope) {
      tramos.push(actual);
      actual = "";
      largo = 0;
    }
    actual += caracter;
    largo += n;
  }
  tramos.push(actual);
  return tramos.join(`${CRLF} `);
}

const dos = (n: number) => String(n).padStart(2, "0");

/** `YYYYMMDDTHHMMSSZ` en UTC. */
function selloUtc(fecha: Date): string {
  return (
    `${fecha.getUTCFullYear()}${dos(fecha.getUTCMonth() + 1)}${dos(fecha.getUTCDate())}` +
    `T${dos(fecha.getUTCHours())}${dos(fecha.getUTCMinutes())}${dos(fecha.getUTCSeconds())}Z`
  );
}

/**
 * Primer día (en la fecha del gimnasio) desde `desde`, inclusive, que cae en uno de `dias`.
 * El comienzo del evento tiene que ser uno de los días de la regla: si no, varios calendarios
 * agregan una fecha de más.
 */
export function primerDiaDelEvento(dias: readonly number[], desde: Date): { anio: number; mes: number; dia: number } | null {
  const elegidos = normalizarDias(dias);
  if (elegidos.length === 0 || Number.isNaN(desde.getTime())) return null;
  const hoy = partesLocales(desde);
  for (let k = 0; k < 7; k++) {
    const iso = ((hoy.diaSemana - 1 + k) % 7) + 1;
    if (!elegidos.includes(iso)) continue;
    const f = new Date(Date.UTC(hoy.anio, hoy.mes - 1, hoy.dia + k));
    return { anio: f.getUTCFullYear(), mes: f.getUTCMonth() + 1, dia: f.getUTCDate() };
  }
  return null;
}

export interface EventoSemanalIcs {
  /** Identificador del evento. No tiene que ser el id del alumno. */
  uid: string;
  /** Días ISO (1 = lunes … 7 = domingo). */
  dias: readonly number[];
  /** «HH:MM» en hora del gimnasio. */
  hora: string;
  /** Desde qué día cuenta la serie (el evento empieza en el primer día elegido desde esta fecha). */
  desde: Date;
  /** Cuándo se armó el dato (`DTSTAMP`). Por defecto, `desde`. */
  sello?: Date;
  /** Título genérico. No pongas nombres ni datos de salud. */
  titulo?: string;
  duracionMin?: number;
}

/**
 * Evento que se repite cada semana en los días elegidos, a la hora del gimnasio.
 * Devuelve null si no hay días, la hora no es válida o la fecha no sirve.
 */
export function generarIcsSemanal(evento: EventoSemanalIcs): string | null {
  const dias = normalizarDias(evento.dias);
  const hora = normalizarHora(evento.hora);
  const inicio = primerDiaDelEvento(dias, evento.desde);
  if (!hora || !inicio) return null;
  const sello = evento.sello && !Number.isNaN(evento.sello.getTime()) ? evento.sello : evento.desde;
  const duracion = Math.min(Math.max(Math.trunc(evento.duracionMin ?? DURACION_MIN_POR_DEFECTO) || DURACION_MIN_POR_DEFECTO, 15), 600);
  const titulo = (evento.titulo ?? "").trim() || TITULO_POR_DEFECTO;
  const byday = DIAS_SEMANA.filter((d) => dias.includes(d.iso)).map((d) => d.ics).join(",");
  const [hh = "00", mm = "00"] = hora.split(":");

  const lineas = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//GOZSter//Dias de entrenamiento//ES",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    // Argentina no cambia la hora: un solo tramo fijo de -03:00.
    "BEGIN:VTIMEZONE",
    `TZID:${ZONA_GIMNASIO}`,
    "BEGIN:STANDARD",
    "DTSTART:19700101T000000",
    "TZOFFSETFROM:-0300",
    "TZOFFSETTO:-0300",
    "TZNAME:-03",
    "END:STANDARD",
    "END:VTIMEZONE",
    "BEGIN:VEVENT",
    `UID:${escaparTextoIcs(evento.uid)}`,
    `DTSTAMP:${selloUtc(sello)}`,
    `DTSTART;TZID=${ZONA_GIMNASIO}:${inicio.anio}${dos(inicio.mes)}${dos(inicio.dia)}T${hh}${mm}00`,
    `DURATION:PT${duracion}M`,
    `RRULE:FREQ=WEEKLY;BYDAY=${byday}`,
    `SUMMARY:${escaparTextoIcs(titulo)}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lineas.map(plegarLineaIcs).join(CRLF) + CRLF;
}

/** Dirección `data:` para un enlace con `download`: el archivo no pasa por ningún servidor. */
export function urlDescargaIcs(ics: string): string {
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`;
}
