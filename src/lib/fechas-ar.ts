import { claveDia, horaLocal } from "@/lib/hora-gimnasio";

/**
 * Fechas de Coach Studio: una función por formato, siempre en el calendario del gimnasio
 * (`America/Argentina/Buenos_Aires`). Se arman a mano, sin `Intl`, para que el servidor y el navegador
 * escriban lo mismo aunque traigan otra versión de ICU. La hora sola es `horaLocal`.
 */
type Fecha = string | Date | null | undefined;

const MS_DIA = 86_400_000;
const RE_FECHA_SOLO_DIA = /^\d{4}-\d{2}-\d{2}$/;
const MESES = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
] as const;
const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"] as const;

/**
 * Normaliza un instante ISO, fecha civil "YYYY-MM-DD" o Date a la fecha civil
 * "YYYY-MM-DD" en `America/Argentina/Buenos_Aires`.
 * Las cadenas solo-día ("YYYY-MM-DD") se preservan tal cual para evitar desplazamientos UTC-3.
 */
export function fechaCivilAr(fecha: string | Date): string | null {
  if (typeof fecha === "string") {
    const trimmed = fecha.trim();
    if (!trimmed) return null;
    if (RE_FECHA_SOLO_DIA.test(trimmed)) return trimmed;
    const d = new Date(trimmed);
    if (Number.isNaN(d.getTime())) return null;
    return claveDia(d);
  }
  if (Number.isNaN(fecha.getTime())) return null;
  return claveDia(fecha);
}

/**
 * Diferencia en días calendario entre `fecha` y `ahora` según el calendario civil
 * de `America/Argentina/Buenos_Aires` (positivo si `fecha` es anterior a `ahora`).
 */
export function diasCalendarioAr(
  fecha: string | Date | undefined | null,
  ahora: Date = new Date(),
): number | null {
  if (!fecha) return null;
  const diaFecha = fechaCivilAr(fecha);
  const diaAhora = fechaCivilAr(ahora);
  if (!diaFecha || !diaAhora) return null;
  const msFecha = Date.parse(`${diaFecha}T12:00:00Z`);
  const msAhora = Date.parse(`${diaAhora}T12:00:00Z`);
  return Math.round((msAhora - msFecha) / MS_DIA);
}

/** «Hoy», «Ayer», «Hace 8 días»: la fecha relativa de Studio. */
export function textoHaceDias(dias: number): string {
  if (dias <= 0) return "Hoy";
  return dias === 1 ? "Ayer" : `Hace ${dias} días`;
}

/**
 * Etiqueta de recencia de entrenamiento ("Hoy", "Ayer", "Hace N días") en calendario ART.
 */
export function etiquetaRecenciaEntrenoAr(
  fecha: string | Date,
  ahora: Date = new Date(),
): { dias: number; texto: string } | null {
  const diff = diasCalendarioAr(fecha, ahora);
  if (diff === null) return null;
  const dias = Math.max(0, diff);
  return { dias, texto: textoHaceDias(dias) };
}

/**
 * "Hoy, 10:45" · "Ayer, 18:30" · "Hace 5 días" en calendario y hora ART.
 * Si `fecha` no contiene una fecha ISO se devuelve tal cual.
 */
export function tiempoRelativoAr(
  fecha: string | undefined,
  ahora: Date = new Date(),
): string {
  if (!fecha) return "Hoy";
  const trimmed = fecha.trim();
  if (!/\d{4}-\d{2}-\d{2}/.test(trimmed)) return fecha;
  const dias = diasCalendarioAr(trimmed, ahora);
  if (dias === null) return fecha;
  const texto = textoHaceDias(dias);
  return dias <= 1 && trimmed.includes("T") ? `${texto}, ${horaLocal(trimmed)}` : texto;
}

/** Vencimiento relativo a hoy, para seguir una frase: «hace 13 días», «ayer», «hoy», «mañana», «en 3 días». */
export function diasRelativosAr(fecha: string, hoyIso: string): string {
  const pasados = diasCalendarioAr(fecha.slice(0, 10), new Date(`${hoyIso.slice(0, 10)}T12:00:00Z`));
  if (pasados === null) return "";
  if (pasados === 0) return "hoy";
  if (pasados < 0) return pasados === -1 ? "mañana" : `en ${-pasados} días`;
  return pasados === 1 ? "ayer" : `hace ${pasados} días`;
}

interface PartesFecha {
  anio: string;
  mes: string;
  mesCorto: string;
  dia: number;
  semana: string;
}

function partesDe(fecha: Fecha): PartesFecha | null {
  const civil = fecha ? fechaCivilAr(fecha) : null;
  if (!civil) return null;
  const mediodia = new Date(`${civil}T12:00:00Z`);
  const mes = MESES[Number(civil.slice(5, 7)) - 1];
  if (!mes || Number.isNaN(mediodia.getTime())) return null;
  return {
    anio: civil.slice(0, 4),
    mes,
    mesCorto: mes.slice(0, 3),
    dia: Number(civil.slice(8, 10)),
    semana: DIAS[mediodia.getUTCDay()]!,
  };
}

const mayuscula = (texto: string): string => texto.charAt(0).toUpperCase() + texto.slice(1);

/** «4 ene 2027». Es la fecha de Studio: las demás se usan solo donde esta no alcanza o sobra. */
export function fechaCorta(fecha: Fecha, sinFecha = "—"): string {
  const p = partesDe(fecha);
  return p ? `${p.dia} ${p.mesCorto} ${p.anio}` : sinFecha;
}

/** «4 ene»: ejes de gráficos y listas donde el año ya se lee en otro lado. */
export function fechaDiaMes(fecha: Fecha, sinFecha = "—"): string {
  const p = partesDe(fecha);
  return p ? `${p.dia} ${p.mesCorto}` : sinFecha;
}

/** «4 ene 2027, 18:30». Una fecha sin hora se escribe sin hora. */
export function fechaHora(fecha: Fecha, sinFecha = "—"): string {
  if (!fecha || !partesDe(fecha)) return sinFecha;
  const soloDia = typeof fecha === "string" && RE_FECHA_SOLO_DIA.test(fecha.trim());
  return soloDia ? fechaCorta(fecha) : `${fechaCorta(fecha)}, ${horaLocal(fecha)}`;
}

/** «Lun». */
export function diaSemanaCorto(fecha: Fecha, sinFecha = "—"): string {
  const p = partesDe(fecha);
  return p ? mayuscula(p.semana.slice(0, 3)) : sinFecha;
}

/** «Lun 4 ene». */
export function fechaConDia(fecha: Fecha, sinFecha = "—"): string {
  return partesDe(fecha) ? `${diaSemanaCorto(fecha)} ${fechaDiaMes(fecha)}` : sinFecha;
}

/** «Lunes 4 de enero». */
export function fechaLarga(fecha: Fecha, sinFecha = "—"): string {
  const p = partesDe(fecha);
  return p ? `${mayuscula(p.semana)} ${p.dia} de ${p.mes}` : sinFecha;
}

/** «Enero de 2027». */
export function mesAnio(fecha: Fecha = new Date(), sinFecha = "—"): string {
  const p = partesDe(fecha);
  return p ? `${mayuscula(p.mes)} de ${p.anio}` : sinFecha;
}

/** «ene 2027»: «alumno desde ene 2027». */
export function mesAnioCorto(fecha: Fecha, sinFecha = "—"): string {
  const p = partesDe(fecha);
  return p ? `${p.mesCorto} ${p.anio}` : sinFecha;
}

/** Abreviatura del mes en curso ("dic", "nov", "ene"). */
export function mesCortoAr(ahora: Date = new Date()): string {
  return partesDe(ahora)?.mesCorto ?? "";
}
