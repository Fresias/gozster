import { alCancelarRealtimeDiferido } from "@/lib/realtime-lazy";

/**
 * OPT-18 (GOZS-1660): administrador de los canales Realtime del alumno.
 *
 * Antes cada montaje de Inicio abría un canal de clases y otro del plan, y cada cambio de conexión
 * cerraba y reabría el del chat. Ahora hay un canal por tema y por alumno durante toda la sesión:
 * - Conteo de referencias: volver a Inicio reutiliza el canal abierto.
 * - Gracia: cuando el último interesado se da de baja, el canal sigue `graciaMs` por si vuelve.
 * - Pestaña oculta: tras `CANAL_ALUMNO_OCULTO_MS` se cierran todos; al volver se reabren con
 *   `reapertura = true` para que cada tema resincronice lo que pudo perderse.
 * - Aislamiento por usuario: pedir un canal para otro alumno cierra antes todos los del anterior, y
 *   el logout o `SIGNED_OUT` (vía `cancelarRealtimeDiferido`) los cierra todos.
 *
 * Quien abre (`alAbrir`) decide cómo: cada tema usa un topic propio por apertura (realtime-js
 * reutiliza un canal en `leaving` con el mismo topic y descarta los `.on()` nuevos).
 */

export type TemaAlumno = "clases" | "plan" | "chat";

/** Abre el canal del tema y devuelve su cierre. `reapertura`: vuelve tras cerrarse por pestaña oculta. */
export type AbrirCanalAlumno = (reapertura: boolean) => () => void;

export const CANAL_ALUMNO_GRACIA_MS = 60_000;
export const CANAL_ALUMNO_OCULTO_MS = 5 * 60_000;

interface EntradaCanal {
  abrir: AbrirCanalAlumno;
  cerrar: (() => void) | null;
  refs: number;
  gracia: ReturnType<typeof setTimeout> | null;
}

const entradas = new Map<TemaAlumno, EntradaCanal>();
let alumnoActual: string | null = null;
let timerOculto: ReturnType<typeof setTimeout> | null = null;
let cerradosPorOculta = false;
let documentoVigilado: Document | null = null;

function cerrarEntrada(entrada: EntradaCanal): void {
  const cerrar = entrada.cerrar;
  entrada.cerrar = null;
  try {
    cerrar?.();
  } catch {
    // Cerrar un canal nunca rompe la navegación.
  }
}

function abrirEntrada(entrada: EntradaCanal, reapertura: boolean): void {
  try {
    entrada.cerrar = entrada.abrir(reapertura);
  } catch {
    entrada.cerrar = null; // Realtime es una señal oportunista: sin canal, la app sigue.
  }
}

function cerrarPorPestanaOculta(): void {
  timerOculto = null;
  for (const [tema, entrada] of [...entradas]) {
    if (entrada.gracia) clearTimeout(entrada.gracia);
    entrada.gracia = null;
    cerrarEntrada(entrada);
    if (entrada.refs <= 0) entradas.delete(tema);
  }
  cerradosPorOculta = entradas.size > 0;
}

function alCambiarVisibilidad(): void {
  if (typeof document === "undefined") return;
  if (document.visibilityState === "hidden") {
    if (!timerOculto && entradas.size > 0) timerOculto = setTimeout(cerrarPorPestanaOculta, CANAL_ALUMNO_OCULTO_MS);
    return;
  }
  if (timerOculto) clearTimeout(timerOculto);
  timerOculto = null;
  if (!cerradosPorOculta) return;
  cerradosPorOculta = false;
  for (const entrada of entradas.values()) abrirEntrada(entrada, true);
}

function vigilarVisibilidad(): void {
  if (typeof document === "undefined" || typeof document.addEventListener !== "function") return;
  if (documentoVigilado === document) return;
  documentoVigilado = document;
  document.addEventListener("visibilitychange", alCambiarVisibilidad);
}

/**
 * Pide el canal `tema` de `alumnoId`. Lo abre si no está abierto; si ya lo está, solo suma una
 * referencia. Devuelve la baja (idempotente).
 */
export function usarCanalAlumno(
  alumnoId: string,
  tema: TemaAlumno,
  alAbrir: AbrirCanalAlumno,
  graciaMs: number = CANAL_ALUMNO_GRACIA_MS,
): () => void {
  if (alumnoActual !== null && alumnoActual !== alumnoId) cerrarCanalesAlumno();
  alumnoActual = alumnoId;
  vigilarVisibilidad();

  let entrada = entradas.get(tema);
  if (!entrada) {
    entrada = { abrir: alAbrir, cerrar: null, refs: 0, gracia: null };
    entradas.set(tema, entrada);
    if (!cerradosPorOculta) abrirEntrada(entrada, false);
  } else {
    entrada.abrir = alAbrir;
  }
  if (entrada.gracia) clearTimeout(entrada.gracia);
  entrada.gracia = null;
  entrada.refs += 1;

  const propia = entrada;
  let dadoDeBaja = false;
  return () => {
    if (dadoDeBaja) return;
    dadoDeBaja = true;
    if (entradas.get(tema) !== propia) return;
    propia.refs -= 1;
    if (propia.refs > 0) return;
    propia.gracia = setTimeout(() => {
      propia.gracia = null;
      if (entradas.get(tema) !== propia || propia.refs > 0) return;
      entradas.delete(tema);
      cerrarEntrada(propia);
      if (entradas.size === 0) alumnoActual = null;
    }, graciaMs);
  };
}

/** Cierra ya todos los canales del alumno (logout, `SIGNED_OUT`, cambio de usuario). */
export function cerrarCanalesAlumno(): void {
  if (timerOculto) clearTimeout(timerOculto);
  timerOculto = null;
  cerradosPorOculta = false;
  const abiertas = [...entradas.values()];
  entradas.clear();
  alumnoActual = null;
  for (const entrada of abiertas) {
    if (entrada.gracia) clearTimeout(entrada.gracia);
    entrada.gracia = null;
    cerrarEntrada(entrada);
  }
}

alCancelarRealtimeDiferido(cerrarCanalesAlumno);
