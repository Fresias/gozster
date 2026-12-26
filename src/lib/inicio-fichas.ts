import { formatearDinero } from "@/lib/formato";
import type { Pendiente, PendientesHoy } from "@/lib/pendientes-hoy";

/**
 * GOZS-1742 · Inicio móvil «los números son el filtro» (G1). Definiciones en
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

/** Texto de la fila final de la lista cuando hay más de las que entran. */
export const VER_MAS_FICHA: Readonly<Record<FichaInicio | "todo", string>> = {
  todo: "Ver todos los pendientes",
  cuota: "Ver las vencidas",
  sin_rutina: "Ver todos sin rutina",
  sin_entrenar: "Ver todos sin entrenar",
  al_dia: "Ver todos al día",
};

const ENTERO = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 });
const UN_DECIMAL = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 });

/** Porcentaje entero sin espacio («80%»). Sin alumnos activos no hay base: «0%». */
export function porcentajeSobre(valor: number, base: number): string {
  if (!(base > 0) || !(valor > 0)) return "0%";
  return `${ENTERO.format(Math.min(100, Math.round((valor / base) * 100)))}%`;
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
