/*
 * Último alto conocido del cuerpo de cada panel de la ficha, por cuenta.
 *
 * Mientras la fuente de un panel no llegó se ve su silueta: para que al llegar el dato la ficha no salte, la
 * silueta reserva el alto que ese panel tuvo la última vez (o uno típico, `altoTipicoDe`). Acá se guarda ese
 * alto. No hay datos de ningún alumno: son píxeles por panel, de quien mira.
 *
 * ADR-007 (invariante 4, R-01), igual que `studio-prepintado.ts`: una sola entrada en `localStorage`, con el
 * `userId`; si la cuenta no coincide se borra. `purgarSnapshotStudio()` (cierre de sesión, `SIGNED_OUT`, cambio
 * de cuenta y `resetStores()`) borra la entrada en el acto y avanza la generación, que deja sin valor la copia en
 * memoria; así la purga no trae este módulo al JS inicial de /studio.
 */

import { CLAVE_ALTOS_FICHA, obtenerGeneracionSnapshotStudio } from "@/lib/studio-snapshot-cache";

export { CLAVE_ALTOS_FICHA };

/** La ficha se lee en una columna (menos de 960 px) o en dos: el mismo panel no mide lo mismo. */
export type ColumnasFicha = 1 | 2;

/** Menos que esto no es un panel a la vista (plegado u oculto); más, no es un alto que valga reservar. */
export const ALTO_MINIMO_RECORDADO = 40;
export const ALTO_MAXIMO_RECORDADO = 4000;
/** Una diferencia menor no se vuelve a escribir: la ficha acepta un ajuste chico. */
export const AJUSTE_CHICO_PX = 8;
const TOPE_PANELES = 40;

interface EntradaAltos {
  u: string;
  /** Generación del snapshot con la que se leyó: si `purgarSnapshotStudio()` la avanzó, no vale más. */
  g: number;
  /** Clave `<columnas>:<panel>`, valor en px. */
  a: Record<string, number>;
}

let memoria: EntradaAltos | null = null;

function almacen(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

const altoValido = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= ALTO_MINIMO_RECORDADO && v <= ALTO_MAXIMO_RECORDADO;

/** Lo guardado, solo si es de esta cuenta y tiene la forma esperada; si es de otra, se borra. */
function entradaDe(userId: string): EntradaAltos {
  const g = obtenerGeneracionSnapshotStudio();
  if (memoria?.u === userId && memoria.g === g) return memoria;
  const vacia: EntradaAltos = { u: userId, g, a: {} };
  const store = almacen();
  if (!store) return (memoria = vacia);
  try {
    const cruda: unknown = JSON.parse(store.getItem(CLAVE_ALTOS_FICHA) ?? "null");
    if (!cruda || typeof cruda !== "object") return (memoria = vacia);
    const { u, a } = cruda as { u?: unknown; a?: unknown };
    if (u !== userId) {
      // R-01: lo de otra cuenta no se lee ni queda guardado.
      store.removeItem(CLAVE_ALTOS_FICHA);
      return (memoria = vacia);
    }
    const altos: Record<string, number> = {};
    if (a && typeof a === "object") {
      for (const [clave, valor] of Object.entries(a as Record<string, unknown>).slice(0, TOPE_PANELES)) {
        if (altoValido(valor)) altos[clave] = Math.round(valor);
      }
    }
    return (memoria = { u: userId, g, a: altos });
  } catch {
    return (memoria = vacia);
  }
}

const clave = (columnas: ColumnasFicha, panelId: string) => `${columnas}:${panelId}`;

/** Altos recordados de esta cuenta para esta cantidad de columnas, por id de panel. Sin cuenta, ninguno. */
export function leerAltosFicha(userId: string | null | undefined, columnas: ColumnasFicha): Record<string, number> {
  if (!userId) return {};
  const prefijo = `${columnas}:`;
  const altos: Record<string, number> = {};
  for (const [k, v] of Object.entries(entradaDe(userId).a)) {
    if (k.startsWith(prefijo)) altos[k.slice(prefijo.length)] = v;
  }
  return altos;
}

/**
 * Recuerda el alto de un panel con su contenido a la vista. Devuelve `true` si lo guardó: no guarda sin
 * cuenta, ni un alto que no es de un panel a la vista, ni una diferencia chica con lo que ya había.
 */
export function recordarAltoFicha(
  userId: string | null | undefined,
  columnas: ColumnasFicha,
  panelId: string,
  alto: number,
): boolean {
  if (!userId || !panelId) return false;
  const redondo = Math.round(alto);
  if (!altoValido(redondo)) return false;
  const entrada = entradaDe(userId);
  const k = clave(columnas, panelId);
  const previo = entrada.a[k];
  if (previo !== undefined && Math.abs(previo - redondo) < AJUSTE_CHICO_PX) return false;
  if (previo === undefined && Object.keys(entrada.a).length >= TOPE_PANELES) return false;
  memoria = { u: userId, g: entrada.g, a: { ...entrada.a, [k]: redondo } };
  try {
    almacen()?.setItem(CLAVE_ALTOS_FICHA, JSON.stringify({ u: memoria.u, a: memoria.a }));
  } catch {
    // Cuota llena o almacenamiento bloqueado: queda en memoria por esta pestaña.
  }
  return true;
}

/** Cierre de sesión, `SIGNED_OUT` o cambio de cuenta: no queda nada, ni en memoria ni guardado. */
export function purgarAltosFicha(): void {
  memoria = null;
  try {
    almacen()?.removeItem(CLAVE_ALTOS_FICHA);
  } catch {
    // Sin permiso de almacenamiento: no hay nada guardado.
  }
}

/** En cuántas columnas se lee la ficha ahora (el corte de la grilla es 960 px). En el servidor, dos. */
export function columnasDeFicha(): ColumnasFicha {
  try {
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      return window.matchMedia("(min-width: 960px)").matches ? 2 : 1;
    }
  } catch {
    // Sin `matchMedia`: se toma el escritorio.
  }
  return 2;
}
