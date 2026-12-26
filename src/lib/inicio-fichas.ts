import { formatearDinero } from "@/lib/formato";
import { TIPOS_PENDIENTE, type Pendiente, type PendientesHoy, type TipoPendiente } from "@/lib/pendientes-hoy";

/**
 * GOZS-1742 · Inicio móvil «los números son el filtro» (G1); GOZS-1746 · B1 «lo pendiente primero». Definiciones en
 * `docs/specs/inicio-fichas-definiciones.md`: cada ficha cuenta lo mismo que lista al tocarla.
 */
export const FICHAS_INICIO = ["cuota", "sin_rutina", "sin_entrenar", "al_dia"] as const;
export type FichaInicio = (typeof FICHAS_INICIO)[number];

export const ROTULO_FICHA: Readonly<Record<FichaInicio, string>> = {
  cuota: "Vencida",
  sin_rutina: "Sin rutina",
  sin_entrenar: "Sin entrenar",
  al_dia: "Al día",
};

const ENTERO = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 });
const UN_DECIMAL = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 });

/**
 * Porcentaje entero sin espacio («80%»). Sin alumnos activos no hay base: «0%».
 * Redondeo al más cercano; el empate exacto (x,5) va al par (GOZS-1746: 1.250 de 2.000 → «62%», como la
 * lámina de tope). Fuera del empate da lo mismo que el redondeo común (2 de 7 → 29%, 1.000 de 1.500 → 67%).
 */
export function porcentajeSobre(valor: number, base: number): string {
  if (!(base > 0) || !(valor > 0)) return "0%";
  const num = valor * 100;
  const piso = Math.floor(num / base);
  const resto = num - piso * base;
  const entero = resto * 2 > base || (resto * 2 === base && piso % 2 === 1) ? piso + 1 : piso;
  return `${ENTERO.format(Math.min(100, entero))}%`;
}

/** Conteo de ficha: exacto de 0 a 999; desde 1.000, porcentaje sobre los alumnos activos. */
export function formatearConteoFicha(conteo: number, activos: number): string {
  const n = Math.max(0, Math.round(conteo));
  return n < 1000 ? String(n) : porcentajeSobre(n, activos);
}

/** «Al día» va siempre en porcentaje sobre los alumnos activos (decisión de Gabriel, 2026-12-26). */
export function formatearAlDia(alDia: number, activos: number): string {
  return porcentajeSobre(alDia, activos);
}

/** Dinero: exacto hasta 6 cifras ($75.000); desde 7 cifras, compacto ($3,4 M). */
export function formatearDineroInicio(monto: number): string {
  const entero = Math.round(monto);
  if (Math.abs(entero) < 1_000_000) return formatearDinero(entero);
  const millones = Math.trunc((entero / 1_000_000) * 10) / 10;
  return `${entero < 0 ? "-" : ""}$${UN_DECIMAL.format(Math.abs(millones))} M`;
}

export interface AlumnoFicha {
  alumnoId: string;
  alumnoNombre: string;
}

/** Lo que lista cada ficha; la ficha muestra `filas.length` salvo que el servidor sepa más (lista parcial). */
export interface FichasInicio {
  filas: Record<Exclude<FichaInicio, "al_dia">, Pendiente[]> & { al_dia: AlumnoFicha[] };
  conteo: Record<FichaInicio, number>;
}

/**
 * Una sola cuenta por ficha. Las filas son las de «Para revisar» (`armarPendientes`, una por alumno) y
 * los alumnos al día; el conteo es la longitud de esa lista. Con el directorio a medio leer
 * (`totalesServidor`), el conteo es el del servidor y nunca menos que lo listado.
 */
export function armarFichasInicio(
  pendientes: PendientesHoy,
  alDia: readonly AlumnoFicha[],
  totalesServidor: Partial<Record<FichaInicio, number>> = {},
): FichasInicio {
  const filas = {
    cuota: pendientes.porTipo.cuota,
    sin_rutina: pendientes.porTipo.sin_rutina,
    sin_entrenar: pendientes.porTipo.sin_entrenar,
    al_dia: [...alDia],
  };
  const conteo = Object.fromEntries(
    FICHAS_INICIO.map((f) => [f, Math.max(filas[f].length, totalesServidor[f] ?? 0)]),
  ) as Record<FichaInicio, number>;
  return { filas, conteo };
}

/** GOZS-1746 · las tres fichas de la tarjeta héroe; «Al día» va aparte porque no es algo pendiente. */
export const FICHAS_PENDIENTE = ["cuota", "sin_rutina", "sin_entrenar"] as const;
export type FichaPendiente = (typeof FICHAS_PENDIENTE)[number];

/**
 * Alumnos distintos con algo pendiente (el héroe). Un alumno en dos fichas cuenta una vez, así que las
 * fichas pueden sumar más que el héroe. Con el directorio a medio leer, ninguna ficha puede superar al
 * héroe: se toma la mayor como piso.
 */
export function contarAlumnosPendientes(pendientes: PendientesHoy, conteo: Record<FichaInicio, number>): number {
  return Math.max(pendientes.todo.length, ...FICHAS_PENDIENTE.map((f) => conteo[f]));
}

const TEXTO_HEROE: Readonly<Record<FichaPendiente | "todo", [uno: string, varios: string, porcentaje: string]>> = {
  todo: ["alumno necesita algo", "alumnos necesitan algo", "de tus alumnos necesitan algo"],
  cuota: ["alumno con cuota vencida", "alumnos con cuota vencida", "de tus alumnos con cuota vencida"],
  sin_rutina: ["alumno sin rutina", "alumnos sin rutina", "de tus alumnos sin rutina"],
  sin_entrenar: ["alumno sin entrenar", "alumnos sin entrenar", "de tus alumnos sin entrenar"],
};

export interface HeroeInicio {
  valor: string;
  texto: string;
}

/**
 * El número grande de la tarjeta y su texto. Sin filtro, alumnos distintos con pendientes; con una ficha
 * activa, el conteo de esa ficha; con «Al día», siempre el porcentaje. Mismo tope que las fichas: exacto
 * hasta 999 y porcentaje desde 1.000.
 */
export function armarHeroeInicio(entrada: {
  alumnosPendientes: number;
  conteo: Record<FichaInicio, number>;
  activos: number;
  activa: FichaInicio | null;
}): HeroeInicio {
  const { alumnosPendientes, conteo, activos, activa } = entrada;
  if (activa === "al_dia") return { valor: formatearAlDia(conteo.al_dia, activos), texto: "de tus alumnos al día" };
  const n = Math.max(0, Math.round(activa === null ? alumnosPendientes : conteo[activa]));
  const [uno, varios, porcentaje] = TEXTO_HEROE[activa ?? "todo"];
  return { valor: formatearConteoFicha(n, activos), texto: n >= 1000 ? porcentaje : n === 1 ? uno : varios };
}

/** Fila final cuando la lista tiene más de 4: «Ver todos (N)»; desde 1.000, sin cifra. */
export function textoVerTodos(total: number): string {
  return total >= 1000 ? "Ver todos" : `Ver todos (${Math.max(0, Math.round(total))})`;
}

/** Motivos de cada alumno, del más grave al menos grave (dolor > vencida > sin rutina > sin entrenar). */
export function motivosPorAlumno(pendientes: PendientesHoy): Map<string, TipoPendiente[]> {
  const motivos = new Map<string, TipoPendiente[]>();
  for (const tipo of TIPOS_PENDIENTE)
    for (const p of pendientes.porTipo[tipo]) motivos.set(p.alumnoId, [...(motivos.get(p.alumnoId) ?? []), tipo]);
  return motivos;
}
