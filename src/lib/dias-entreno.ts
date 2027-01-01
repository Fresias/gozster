/**
 * Días y hora en que el alumno eligió entrenar (hoja «¿Qué días vas a entrenar?»).
 * Reglas puras: sin reloj, sin red y sin almacenamiento. Las usan la hoja del alumno, la entrada de
 * Inicio, el store, la cola offline y la ficha de Studio.
 *
 * - Los días son ISO (1 = lunes … 7 = domingo), como `partesLocales().diaSemana` y `EXTRACT(ISODOW)`.
 * - Hay una sola hora para todos los días, en saltos de media hora, en hora del gimnasio.
 * - La cantidad de días de la rutina llega siempre por parámetro (sale de la rutina activa).
 */

export interface DiaSemanaEntreno {
  iso: number;
  /** Rótulo del chip («Lun»). */
  corto: string;
  /** Nombre para leer («lunes»). */
  nombre: string;
  /** Código del día en una regla de calendario (`BYDAY`). */
  ics: string;
}

export const DIAS_SEMANA: readonly DiaSemanaEntreno[] = [
  { iso: 1, corto: "Lun", nombre: "lunes", ics: "MO" },
  { iso: 2, corto: "Mar", nombre: "martes", ics: "TU" },
  { iso: 3, corto: "Mié", nombre: "miércoles", ics: "WE" },
  { iso: 4, corto: "Jue", nombre: "jueves", ics: "TH" },
  { iso: 5, corto: "Vie", nombre: "viernes", ics: "FR" },
  { iso: 6, corto: "Sáb", nombre: "sábado", ics: "SA" },
  { iso: 7, corto: "Dom", nombre: "domingo", ics: "SU" },
];

export interface DiasEntreno {
  /** Días ISO, sin repetir y de menor a mayor. Nunca vacío. */
  dias: number[];
  /** «HH:MM» en hora del gimnasio, en punto o y media. */
  hora: string;
}

/** Horas que la hoja ofrece de un toque; el resto se arma con «Otra». */
export const HORAS_FRECUENTES: readonly string[] = ["07:00", "18:00", "19:00", "20:00"];
export const HORA_POR_DEFECTO = "19:00";
const PASO_MINUTOS = 30;
const MINUTOS_DIA = 24 * 60;

/** Deja solo días ISO válidos, sin repetir y ordenados. Cualquier otra cosa se descarta. */
export function normalizarDias(dias: unknown): number[] {
  if (!Array.isArray(dias)) return [];
  const vistos = new Set<number>();
  for (const d of dias) {
    const n = typeof d === "number" ? d : typeof d === "string" && d.trim() !== "" ? Number(d) : NaN;
    if (Number.isInteger(n) && n >= 1 && n <= 7) vistos.add(n);
  }
  return [...vistos].sort((a, b) => a - b);
}

/** Marca o desmarca un día y devuelve la lista normalizada. */
export function alternarDia(dias: readonly number[], iso: number): number[] {
  const actuales = normalizarDias(dias);
  if (!Number.isInteger(iso) || iso < 1 || iso > 7) return actuales;
  return actuales.includes(iso) ? actuales.filter((d) => d !== iso) : normalizarDias([...actuales, iso]);
}

/** «HH:MM» o «HH:MM:SS» (como devuelve una columna `time`) en punto o y media → «HH:MM»; si no, null. */
export function normalizarHora(hora: unknown): string | null {
  if (typeof hora !== "string") return null;
  const m = /^([01]\d|2[0-3]):(00|30)(?::00(?:\.0+)?)?$/.exec(hora.trim());
  return m ? `${m[1]}:${m[2]}` : null;
}

/** Suma `pasos` medias horas a «HH:MM», dando la vuelta a medianoche. Una hora inválida no cambia. */
export function moverHora(hora: string, pasos: number): string {
  const base = normalizarHora(hora);
  if (!base || !Number.isInteger(pasos)) return hora;
  const [h = 0, min = 0] = base.split(":").map(Number);
  const total = (((h * 60 + min + pasos * PASO_MINUTOS) % MINUTOS_DIA) + MINUTOS_DIA) % MINUTOS_DIA;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** Lo que llega del servidor o del teléfono, validado. Sin días o con una hora inválida es null. */
export function normalizarDiasEntreno(valor: unknown): DiasEntreno | null {
  if (!valor || typeof valor !== "object") return null;
  const v = valor as { dias?: unknown; hora?: unknown };
  const dias = normalizarDias(v.dias);
  const hora = normalizarHora(v.hora);
  return dias.length > 0 && hora ? { dias, hora } : null;
}

export function mismosDiasEntreno(a: DiasEntreno | null, b: DiasEntreno | null): boolean {
  if (!a || !b) return a === b;
  return a.hora === b.hora && a.dias.length === b.dias.length && a.dias.every((d, i) => d === b.dias[i]);
}

function unir(partes: string[]): string {
  if (partes.length < 2) return partes.join("");
  return `${partes.slice(0, -1).join(", ")} y ${partes[partes.length - 1]}`;
}

const mayuscula = (texto: string) => texto.charAt(0).toUpperCase() + texto.slice(1);

/** «lunes, miércoles y viernes»; con los siete, «todos los días». */
export function juntarDias(dias: readonly number[]): string {
  const elegidos = normalizarDias(dias);
  if (elegidos.length === 7) return "todos los días";
  return unir(DIAS_SEMANA.filter((d) => elegidos.includes(d.iso)).map((d) => d.nombre));
}

/** El evento dicho antes de guardarlo: «Lunes, miércoles y viernes a las 19:00». */
export function resumenDiasEntreno(dias: readonly number[], hora: string): string {
  const elegidos = normalizarDias(dias);
  if (elegidos.length === 0) return "Elegí al menos un día";
  return `${mayuscula(juntarDias(elegidos))} a las ${hora}`;
}

/** Forma corta para un renglón: «Lun, mié y vie · 19:00». */
export function resumenCortoDiasEntreno({ dias, hora }: DiasEntreno): string {
  const elegidos = normalizarDias(dias);
  if (elegidos.length === 7) return `Todos los días · ${hora}`;
  const cortos = DIAS_SEMANA.filter((d) => elegidos.includes(d.iso)).map((d) => d.corto.toLowerCase());
  return `${mayuscula(unir(cortos))} · ${hora}`;
}

/**
 * Lo elegido contra la rutina activa. `diasRutina` es la cantidad de días de la rutina de hoy: si el
 * coach la cambia, este texto cambia solo y los días del alumno no se tocan.
 */
export function compararConRutina(elegidos: number, diasRutina: number): string {
  const n = Math.max(0, Math.trunc(elegidos) || 0);
  const r = Math.max(0, Math.trunc(diasRutina) || 0);
  if (n === 0) {
    if (r === 0) return "Elegí los días que quieras.";
    return r === 1 ? "Tu rutina tiene 1 día por semana." : `Tu rutina tiene ${r} días por semana.`;
  }
  if (r === 0) return "Cada semana";
  if (n === r) return r === 1 ? "El día de tu rutina · cada semana" : `Los ${r} días de tu rutina · cada semana`;
  if (n < r) return `${n} de los ${r} días de tu rutina · cada semana`;
  const demas = n - r;
  return r === 1
    ? `El día de tu rutina y ${demas} más · cada semana`
    : `Los ${r} días de tu rutina y ${demas} más · cada semana`;
}

/** Lo mínimo de la rutina que hace falta para contar sus días (lo cumple el plan que guarda la app). */
export interface RutinaParaContarDias {
  planes: ReadonlyArray<{ id: string; estado?: string | null }>;
  dias: ReadonlyArray<{ plan_id: string; repetible?: boolean | null }>;
}

/**
 * Cuántos días por semana tiene la rutina activa del alumno: los de su secuencia (los repetibles no
 * cuentan). Sin rutina, o con una que no está activa, es 0. Nunca es una constante: si el coach cambia
 * la rutina, el número cambia con ella.
 */
export function diasDeRutinaActiva(rutina: RutinaParaContarDias | null | undefined): number {
  const plan = rutina?.planes[0];
  if (!rutina || !plan || plan.estado !== "ACTIVO") return 0;
  return rutina.dias.filter((d) => d.plan_id === plan.id && !d.repetible).length;
}

/**
 * Renglón de Inicio con lo elegido. Si la rutina hoy pide más días que los elegidos, lo dice (los
 * días del alumno no se cambian solos: decide él).
 */
export function renglonDiasEntreno(elegidos: DiasEntreno, diasRutina: number): string {
  const base = resumenCortoDiasEntreno(elegidos);
  const r = Math.max(0, Math.trunc(diasRutina) || 0);
  if (r <= elegidos.dias.length) return base;
  return `${base} · tu rutina tiene ${r} días`;
}

/**
 * Lo que ve el coach en la ficha, en el renglón del contacto: «entrena lun, mié y vie a las 19:00».
 * En minúscula porque sigue a «alumno desde …» en la misma línea.
 */
export function fraseDiasEntrenoCoach({ dias, hora }: DiasEntreno): string {
  const elegidos = normalizarDias(dias);
  if (elegidos.length === 7) return `entrena todos los días a las ${hora}`;
  const cortos = DIAS_SEMANA.filter((d) => elegidos.includes(d.iso)).map((d) => d.corto.toLowerCase());
  return `entrena ${unir(cortos)} a las ${hora}`;
}
