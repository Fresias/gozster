/*
 * Ficha · «Ejercicios por día»: de lo que trae `ficha_alumno.cargas_por_ejercicio` a lo que se dibuja.
 *
 * Todo puro (sin React, sin reloj): la serie de cada ejercicio, el cambio, el orden, la escala, el trazo del
 * mini-gráfico y sus textos. El panel (`islas/isla-ejercicios-por-dia.tsx`) y el mini-gráfico solo pintan.
 *
 * - «Mejor carga» de una sesión: la serie efectiva más pesada (a igual peso, la de más repeticiones).
 * - «Progreso»: no hay regla propia. El veredicto y su porcentaje salen de `calcularProgresion`
 *   (`src/lib/progresion.ts`: 60 días, 2,5 %, series efectivas), la misma llamada que usa «Cargas y 1RM».
 * - Ejercicios sin kilos (por tiempo o de peso corporal): se leen en segundos o repeticiones, nunca se
 *   dividen por una carga en cero y no se ordenan mezclados con los de kilos.
 */
import { fechaDiaMes } from "@/lib/fechas-ar";
import { formatearNumero, formatearPorcentaje } from "@/lib/formato";
import {
  calcularProgresion,
  esSerieCalentamiento,
  UMBRAL_PROGRESION_PCT,
  VENTANA_PROGRESION_DIAS,
  type TendenciaCarga,
} from "@/lib/progresion";
import type { HistoricalLoadEntry } from "@/types/historial";

/** Cuántas sesiones por ejercicio trae el servidor y dibuja el panel. */
export const MAX_SESIONES_POR_EJERCICIO = 8;
/** Desde cuántos ejercicios un día se muestra recortado, y cuántos quedan a la vista. */
export const DIA_LARGO_DESDE = 12;
export const MINIS_A_LA_VISTA = 9;

/* ───────── Lo que llega del servidor (`ficha_alumno.cargas_por_ejercicio`) ───────── */

/** Mejor peso de una sesión para una cantidad de repeticiones (solo series efectivas con kilos). */
export interface MarcaSesion {
  peso_kg: number;
  reps: number;
}

export interface SesionCargas {
  sesion_id: string;
  fecha: string;
  marcas: MarcaSesion[];
  /** Mayor cantidad de repeticiones (o segundos) de una serie efectiva: lo que se lee sin kilos. */
  tope: number;
}

export interface CargasEjercicio {
  ejercicio_id: string;
  nombre: string;
  bloque_num: number | null;
  tipo_registro: string | null;
  /** Últimas sesiones del ejercicio, de la más vieja a la más nueva, cada una con su fecha. */
  sesiones: SesionCargas[];
}

export interface CargasPorEjercicio {
  /** La rutina sobre la que se armó (la activa; si no hay, la más nueva). `null` sin rutinas. */
  plan_id: string | null;
  ejercicios: CargasEjercicio[];
  /** `ejercicio_id` que destacó quien mira, para este alumno. */
  destacados: string[];
}

/* ───────── La serie de un ejercicio ───────── */

export type UnidadCarga = "kg" | "reps" | "s";

export interface PuntoCarga {
  sesionId: string;
  fecha: string;
  /** Kilos, repeticiones o segundos, según la unidad de la serie. Siempre mayor que cero. */
  valor: number;
  /** Con kilos: repeticiones de esa carga. */
  reps: number | null;
}

export interface SerieCargas {
  unidad: UnidadCarga;
  /** De la más vieja a la más nueva; de 0 a `MAX_SESIONES_POR_EJERCICIO`. */
  puntos: PuntoCarga[];
  /** Última menos primera, en la unidad de la serie. `null` con menos de 2 puntos. */
  diferencia: number | null;
  /** Última sobre primera (0,05 = 5 % más). `null` con menos de 2 puntos. */
  cambioRelativo: number | null;
}

const esNumero = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const tiempoDe = (fecha: string) => {
  const t = new Date(fecha).getTime();
  return Number.isFinite(t) ? t : 0;
};

/** La marca más pesada de una sesión (a igual peso, la de más repeticiones). `null` si no tuvo kilos. */
function mejorMarca(marcas: readonly MarcaSesion[] | null | undefined): MarcaSesion | null {
  let mejor: MarcaSesion | null = null;
  for (const m of marcas ?? []) {
    const peso = Number(m?.peso_kg);
    const reps = Number(m?.reps);
    if (!esNumero(peso) || !esNumero(reps) || peso <= 0 || reps <= 0) continue;
    if (!mejor || peso > mejor.peso_kg || (peso === mejor.peso_kg && reps > mejor.reps)) mejor = { peso_kg: peso, reps };
  }
  return mejor;
}

/**
 * De las sesiones de un ejercicio a sus puntos y su cambio.
 *
 * - `porTiempo` (la línea de la rutina mide tiempo): segundos. `sinKilos` (catálogo, `ejercicioSinKilos`) o
 *   ninguna sesión con kilos (peso corporal): repeticiones. Si no, kilos.
 * - Con kilos, una sesión donde el ejercicio se hizo sin carga no es un punto: no se compara 0 kg con 40 kg.
 * - Cada ejercicio conserva sus propias fechas; quedan las últimas `MAX_SESIONES_POR_EJERCICIO`.
 */
export function serieDeCargas(
  sesiones: readonly SesionCargas[] | null | undefined,
  tipo: { porTiempo?: boolean; sinKilos?: boolean } = {},
): SerieCargas {
  const ordenadas = [...(sesiones ?? [])]
    .filter((s) => s && typeof s.sesion_id === "string" && typeof s.fecha === "string")
    .sort((a, b) => tiempoDe(a.fecha) - tiempoDe(b.fecha) || a.sesion_id.localeCompare(b.sesion_id));
  const hayKilos = ordenadas.some((s) => mejorMarca(s.marcas) !== null);
  const unidad: UnidadCarga = tipo.porTiempo ? "s" : tipo.sinKilos || !hayKilos ? "reps" : "kg";

  const puntos: PuntoCarga[] = [];
  for (const s of ordenadas) {
    if (unidad === "kg") {
      const m = mejorMarca(s.marcas);
      if (m) puntos.push({ sesionId: s.sesion_id, fecha: s.fecha, valor: m.peso_kg, reps: m.reps });
    } else {
      const tope = Number(s.tope);
      if (esNumero(tope) && tope > 0) puntos.push({ sesionId: s.sesion_id, fecha: s.fecha, valor: tope, reps: null });
    }
  }
  const ultimos = puntos.slice(-MAX_SESIONES_POR_EJERCICIO);
  const primero = ultimos[0];
  const ultimo = ultimos[ultimos.length - 1];
  const comparable = ultimos.length >= 2 && primero !== undefined && ultimo !== undefined;
  return {
    unidad,
    puntos: ultimos,
    diferencia: comparable ? redondear(ultimo.valor - primero.valor, 2) : null,
    // `primero.valor` nunca es cero (los puntos son mayores que cero); la guarda queda por si cambia el filtro.
    cambioRelativo: comparable && primero.valor > 0 ? ultimo.valor / primero.valor - 1 : null,
  };
}

function redondear(v: number, decimales: number): number {
  const f = 10 ** decimales;
  return Math.round(v * f) / f;
}

/* ───────── Progreso: la regla que ya existe ───────── */

export interface ProgresoEjercicio {
  tendencia: TendenciaCarga;
  /** Porcentaje con signo de `calcularProgresion` (4,2 = sube 4,2 %). */
  cambioPct: number;
}

/**
 * Veredicto de cada ejercicio con la regla de la ficha (`calcularProgresion`, sin opciones: la misma llamada
 * que «Cargas y 1RM»). Se le pasan las marcas de todos los ejercicios juntas, así la ventana de 60 días
 * termina en la última sesión del alumno y no en la de cada ejercicio. Quien no entra en la regla (una sola
 * semana de datos, nada en la ventana, sin kilos) no figura en el resultado.
 */
export function progresoPorEjercicio(ejercicios: readonly CargasEjercicio[] | null | undefined): Map<string, ProgresoEjercicio> {
  const planas = (ejercicios ?? []).flatMap((e) =>
    (e.sesiones ?? []).flatMap((s) =>
      (s.marcas ?? []).map((m) => ({
        fecha: s.fecha,
        ejercicio_id: e.ejercicio_id,
        // La regla agrupa por nombre: se le da el id para que dos ejercicios con el mismo nombre no se mezclen.
        ejercicioNombre: e.ejercicio_id,
        peso_kg: Number(m.peso_kg),
        reps_hechas: Number(m.reps),
        completada: true,
      })),
    ),
  );
  const salida = new Map<string, ProgresoEjercicio>();
  if (planas.length === 0) return salida;
  for (const e of calcularProgresion(planas).ejercicios) {
    salida.set(e.nombre, { tendencia: e.tendencia, cambioPct: e.cambioPct });
  }
  return salida;
}

/* ───────── Los mini-gráficos de un día ───────── */

/** Un ejercicio del día elegido, como lo arma el panel desde la rutina y el catálogo. */
export interface EjercicioDelDia {
  ejercicioId: string;
  nombre: string;
  /** La línea de la rutina mide tiempo (`tipo_medicion = 'TIEMPO'`). */
  porTiempo: boolean;
  /** El catálogo dice que se registra sin kilos (`ejercicioSinKilos`). */
  sinKilos: boolean;
}

export interface MiniEjercicio extends SerieCargas {
  ejercicioId: string;
  nombre: string;
  /** Veredicto de la regla de progreso; `null` si la regla no lo analiza (pocos datos o sin kilos). */
  tendencia: TendenciaCarga | null;
  cambioPct: number | null;
  destacado: boolean;
  /** Lugar en la rutina: desempate estable de todos los órdenes. */
  lugar: number;
}

/** Los ejercicios del día, en el orden de la rutina y sin repetir, cada uno con su serie y su veredicto. */
export function minisDelDia(
  ejercicios: readonly EjercicioDelDia[],
  cargas: Pick<CargasPorEjercicio, "ejercicios" | "destacados"> | null | undefined,
): MiniEjercicio[] {
  const porId = new Map((cargas?.ejercicios ?? []).map((e) => [e.ejercicio_id, e]));
  const progreso = progresoPorEjercicio(cargas?.ejercicios);
  const destacados = new Set(cargas?.destacados ?? []);
  const vistos = new Set<string>();
  const minis: MiniEjercicio[] = [];
  for (const ej of ejercicios) {
    if (vistos.has(ej.ejercicioId)) continue;
    vistos.add(ej.ejercicioId);
    const serie = serieDeCargas(porId.get(ej.ejercicioId)?.sesiones, ej);
    // La regla es de sobrecarga con kilos: un ejercicio que se lee en repeticiones o segundos no lleva veredicto.
    const p = serie.unidad === "kg" && serie.puntos.length >= 2 ? progreso.get(ej.ejercicioId) : undefined;
    minis.push({
      ...serie,
      ejercicioId: ej.ejercicioId,
      nombre: ej.nombre,
      tendencia: p?.tendencia ?? null,
      cambioPct: p?.cambioPct ?? null,
      destacado: destacados.has(ej.ejercicioId),
      lugar: minis.length,
    });
  }
  return minis;
}

export type OrdenMinis = "cambio" | "nombre" | "carga";
export const ORDENES_MINIS: readonly { value: OrdenMinis; label: string }[] = [
  { value: "cambio", label: "Más cambió" },
  { value: "nombre", label: "A–Z" },
  { value: "carga", label: "Más carga" },
];

const GRUPO_UNIDAD: Readonly<Record<UnidadCarga, number>> = { kg: 0, reps: 1, s: 2 };

/**
 * - `cambio`: primero los que tienen veredicto, por porcentaje (sin signo); después los que solo tienen
 *   primera y última, por su cambio relativo; al final los de una sesión o ninguna.
 * - `nombre`: alfabético, en castellano.
 * - `carga`: por la última marca, sin mezclar unidades: kilos, después repeticiones, después segundos.
 * A igualdad queda el orden de la rutina.
 */
export function ordenarMinis(minis: readonly MiniEjercicio[], orden: OrdenMinis): MiniEjercicio[] {
  const copia = [...minis];
  if (orden === "nombre") {
    return copia.sort((a, b) => a.nombre.localeCompare(b.nombre, "es", { sensitivity: "base" }) || a.lugar - b.lugar);
  }
  if (orden === "carga") {
    const grupo = (m: MiniEjercicio) => (m.puntos.length === 0 ? 3 : GRUPO_UNIDAD[m.unidad]);
    const ultima = (m: MiniEjercicio) => m.puntos[m.puntos.length - 1]?.valor ?? 0;
    return copia.sort((a, b) => grupo(a) - grupo(b) || ultima(b) - ultima(a) || a.lugar - b.lugar);
  }
  const grupo = (m: MiniEjercicio) => (m.cambioPct !== null ? 0 : m.cambioRelativo !== null ? 1 : 2);
  const tamano = (m: MiniEjercicio) => Math.abs(m.cambioPct ?? (m.cambioRelativo ?? 0) * 100);
  return copia.sort((a, b) => grupo(a) - grupo(b) || tamano(b) - tamano(a) || a.lugar - b.lugar);
}

/* ───────── Escala y trazo ───────── */

export type EscalaMinis = "misma" | "propia";
export const ESCALAS_MINIS: readonly { value: EscalaMinis; label: string }[] = [
  { value: "misma", label: "Misma escala" },
  { value: "propia", label: "Escala propia" },
];

/** Lienzo del mini-gráfico (unidades del `viewBox`). */
export const MINI_ANCHO = 224;
export const MINI_ALTO = 60;
const MARGEN_X = 6;
const MARGEN_Y = 8;

export type Rango = readonly [number, number];

/** Cada punto como cambio sobre la primera sesión del ejercicio (0 = igual, 0,1 = 10 % más). */
function relativos(puntos: readonly PuntoCarga[]): number[] {
  const base = puntos[0]?.valor ?? 0;
  return puntos.map((p) => (base > 0 ? p.valor / base - 1 : 0));
}

/** Rango común a varios ejercicios: todos en cambio sobre su primera sesión, así las pendientes se comparan. */
export function rangoCompartido(minis: readonly Pick<MiniEjercicio, "puntos">[]): Rango {
  const todos = minis.flatMap((m) => relativos(m.puntos));
  return [Math.min(0, ...todos), Math.max(0, ...todos)];
}

export interface TrazoMini {
  /** Un lugar por punto, en unidades del lienzo. */
  puntos: { x: number; y: number }[];
  /** `d` de la línea; vacío con un solo punto. */
  linea: string;
  /** `d` del área entre la línea y la primera sesión; vacío con un solo punto. */
  area: string;
  /** Altura de la primera sesión (la línea de referencia). */
  base: number;
}

/**
 * Dónde va cada punto. Sin `rango`, el ejercicio usa el suyo (escala propia). Con un punto solo no hay línea:
 * queda el punto a la derecha, donde va la última sesión. Sin puntos, `null`.
 */
export function trazoMini(puntos: readonly PuntoCarga[], rango?: Rango | null): TrazoMini | null {
  if (puntos.length === 0) return null;
  const rel = relativos(puntos);
  const lo = rango ? rango[0] : Math.min(...rel);
  const hi = rango ? rango[1] : Math.max(...rel);
  const alto = MINI_ALTO - MARGEN_Y * 2;
  const y = (q: number) =>
    redondear(hi === lo ? MINI_ALTO / 2 : MINI_ALTO - MARGEN_Y - ((Math.min(hi, Math.max(lo, q)) - lo) / (hi - lo)) * alto, 1);
  const pasos = puntos.length - 1;
  const x = (i: number) => redondear(pasos === 0 ? MINI_ANCHO - MARGEN_X : MARGEN_X + (i * (MINI_ANCHO - MARGEN_X * 2)) / pasos, 1);
  const lugares = rel.map((q, i) => ({ x: x(i), y: y(q) }));
  const base = y(0);
  if (pasos === 0) return { puntos: lugares, linea: "", area: "", base };
  const linea = lugares.map((p, i) => `${i === 0 ? "M" : "L"}${p.x} ${p.y}`).join(" ");
  const fin = lugares[lugares.length - 1]!;
  const inicio = lugares[0]!;
  return { puntos: lugares, linea, area: `${linea} L${fin.x} ${base} L${inicio.x} ${base} Z`, base };
}

/** El punto más cercano a una posición horizontal (0 a 1) dentro del gráfico. */
export function puntoMasCercano(fraccion: number, cantidad: number): number {
  if (cantidad <= 1 || !Number.isFinite(fraccion)) return 0;
  const ancho = MINI_ANCHO - MARGEN_X * 2;
  const enLienzo = (Math.min(1, Math.max(0, fraccion)) * MINI_ANCHO - MARGEN_X) / ancho;
  return Math.min(cantidad - 1, Math.max(0, Math.round(enLienzo * (cantidad - 1))));
}

/* ───────── Textos ───────── */

const SIGNO_MENOS = "\u2212";
const conSigno = (v: number, texto: string) => (v > 0 ? `+${texto}` : v < 0 ? `${SIGNO_MENOS}${texto}` : texto);

/** «92,5 kg», «12 reps», «1 rep», «45 s». */
export function valorConUnidad(valor: number, unidad: UnidadCarga): string {
  if (unidad === "kg") return `${formatearNumero(valor)} kg`;
  if (unidad === "s") return `${formatearNumero(valor, 0)} s`;
  return `${formatearNumero(valor, 0)} ${Math.round(valor) === 1 ? "rep" : "reps"}`;
}

/** Lo que se lee de una sesión: «92,5 kg × 5», «45 s». */
export function lecturaDePunto(punto: PuntoCarga, unidad: UnidadCarga): string {
  const valor = valorConUnidad(punto.valor, unidad);
  return unidad === "kg" && punto.reps ? `${valor} × ${formatearNumero(punto.reps, 0)}` : valor;
}

/** «+4,2 %» o «−3 %»: el porcentaje de la regla, con su signo escrito. */
export function porcentajeConSigno(cambioPct: number): string {
  return conSigno(cambioPct, formatearPorcentaje(Math.abs(cambioPct)));
}

const PALABRA: Readonly<Record<TendenciaCarga, string>> = { sube: "Sube", baja: "Baja", mantiene: "Se mantiene" };

/**
 * El cambio, en corto, para la cabecera del mini-gráfico:
 * - con veredicto, el porcentaje de la regla («+4,2 %»);
 * - sin veredicto y con dos sesiones o más, la diferencia en su unidad («+2,5 kg», «+15 s», «Sin cambio»);
 * - con una sesión o ninguna, cuántas hay.
 */
export function textoCambio(mini: Pick<MiniEjercicio, "tendencia" | "cambioPct" | "diferencia" | "unidad" | "puntos">): string {
  if (mini.tendencia && mini.cambioPct !== null) return porcentajeConSigno(mini.cambioPct);
  if (mini.diferencia !== null) {
    if (mini.diferencia === 0) return "Sin cambio";
    return conSigno(mini.diferencia, valorConUnidad(Math.abs(mini.diferencia), mini.unidad));
  }
  return mini.puntos.length === 1 ? "1 sesión" : "Sin sesiones";
}

/** La lectura completa del gráfico (`aria-label` del `role="img"`): nada depende del color ni del trazo. */
export function lecturaMini(mini: MiniEjercicio): string {
  const primero = mini.puntos[0];
  const ultimo = mini.puntos[mini.puntos.length - 1];
  if (!primero || !ultimo) return `${mini.nombre}: sin sesiones registradas.`;
  if (mini.puntos.length === 1) {
    return `${mini.nombre}: ${lecturaDePunto(ultimo, mini.unidad)} el ${fechaDiaMes(ultimo.fecha)}, en su única sesión.`;
  }
  const tramo =
    `${mini.nombre}: de ${valorConUnidad(primero.valor, mini.unidad)} a ${valorConUnidad(ultimo.valor, mini.unidad)} ` +
    `en ${mini.puntos.length} sesiones, del ${fechaDiaMes(primero.fecha)} al ${fechaDiaMes(ultimo.fecha)}.`;
  if (mini.tendencia && mini.cambioPct !== null) {
    return `${tramo} ${PALABRA[mini.tendencia]}: ${porcentajeConSigno(mini.cambioPct)} según la regla de progreso.`;
  }
  return `${tramo} ${mini.diferencia === 0 ? "Sin cambio" : `Diferencia: ${textoCambio(mini)}`}.`;
}

function enumerar(nombres: readonly string[]): string {
  if (nombres.length <= 1) return nombres[0] ?? "";
  return `${nombres.slice(0, -1).join(", ")} y ${nombres[nombres.length - 1]}`;
}

export interface ResumenDelDia {
  /** Ejercicios del día que la regla pudo analizar. */
  conVeredicto: number;
  /** De esos, cuántos suben. */
  enProgresion: number;
  /** Una frase en lenguaje llano; vacía si el día no tiene ninguna sesión. */
  frase: string;
}

/** «2 de 5 en progresión» y la frase que lo cuenta con nombres. */
export function resumenDelDia(minis: readonly MiniEjercicio[]): ResumenDelDia {
  const conVeredicto = minis.filter((m) => m.tendencia !== null);
  const suben = conVeredicto
    .filter((m) => m.tendencia === "sube")
    .sort((a, b) => (b.cambioPct ?? 0) - (a.cambioPct ?? 0) || a.lugar - b.lugar)
    .map((m) => m.nombre);
  const bajan = conVeredicto
    .filter((m) => m.tendencia === "baja")
    .sort((a, b) => (a.cambioPct ?? 0) - (b.cambioPct ?? 0) || a.lugar - b.lugar)
    .map((m) => m.nombre);
  let frase = "";
  if (conVeredicto.length === 0) {
    frase = minis.some((m) => m.puntos.length > 0)
      ? "Todavía no hay sesiones en más de una semana para decir si sube o baja."
      : "";
  } else if (suben.length === 0 && bajan.length === 0) {
    frase = `Ninguno cambió más de ${formatearPorcentaje(UMBRAL_PROGRESION_PCT)} en los últimos ${VENTANA_PROGRESION_DIAS} días.`;
  } else {
    frase = `${[
      suben.length ? `${enumerar(suben)} ${suben.length > 1 ? "suben" : "sube"}` : "",
      bajan.length ? `${enumerar(bajan)} ${bajan.length > 1 ? "bajan" : "baja"}` : "",
    ]
      .filter(Boolean)
      .join("; ")}.`;
  }
  return { conVeredicto: conVeredicto.length, enProgresion: suben.length, frase };
}

/** La regla, dicha una vez para quien mira el panel. */
export const NOTA_REGLA_PROGRESO =
  `El porcentaje es el de la regla de progreso de la ficha: la mejor serie de las últimas dos semanas contra la de las ` +
  `primeras dos, dentro de los últimos ${VENTANA_PROGRESION_DIAS} días. Sube o baja a partir de ${formatearPorcentaje(UMBRAL_PROGRESION_PCT)}.`;

export const NOTA_ESCALA: Readonly<Record<EscalaMinis, string>> = {
  misma:
    "Misma escala: cada línea es el cambio sobre la primera sesión de ese ejercicio y todas comparten el rango, así que la más empinada es la que más cambió.",
  propia: "Escala propia: cada gráfico usa su rango. Se ve mejor la forma, pero las pendientes no se comparan entre ejercicios.",
};

/* ───────── Sin base en vivo: el mismo bloque, armado con el historial que recibió la ficha ───────── */

/**
 * Lo mismo que agrega el servidor, sobre las sesiones ya cargadas (demo o vista suelta). Serie efectiva:
 * completada, con repeticiones y que no es de calentamiento, como en la migración.
 */
export function cargasDesdeHistorial(
  historial: readonly HistoricalLoadEntry[] | null | undefined,
  ejercicioIds: Iterable<string>,
): CargasEjercicio[] {
  const pedidos = new Set(ejercicioIds);
  const porEjercicio = new Map<string, { nombre: string; sesiones: Map<string, { fecha: string; marcas: Map<number, number>; tope: number }> }>();
  for (const entrada of historial ?? []) {
    const sesionId = entrada?.sesion?.id;
    const fecha = entrada?.sesion?.fecha;
    if (!sesionId || !fecha) continue;
    for (const s of entrada.series ?? []) {
      if (!s || !pedidos.has(s.ejercicio_id)) continue;
      const reps = Number(s.reps_hechas);
      if (s.completada === false || !esNumero(reps) || reps <= 0 || esSerieCalentamiento(s)) continue;
      let ej = porEjercicio.get(s.ejercicio_id);
      if (!ej) porEjercicio.set(s.ejercicio_id, (ej = { nombre: s.ejercicioNombre || "Ejercicio", sesiones: new Map() }));
      let sesion = ej.sesiones.get(sesionId);
      if (!sesion) ej.sesiones.set(sesionId, (sesion = { fecha, marcas: new Map(), tope: 0 }));
      sesion.tope = Math.max(sesion.tope, reps);
      const peso = Number(s.peso_kg);
      if (esNumero(peso) && peso > 0) sesion.marcas.set(reps, Math.max(sesion.marcas.get(reps) ?? 0, peso));
    }
  }
  return [...porEjercicio.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([ejercicio_id, ej]) => ({
      ejercicio_id,
      nombre: ej.nombre,
      bloque_num: null,
      tipo_registro: null,
      sesiones: [...ej.sesiones.entries()]
        .map(([sesion_id, s]) => ({
          sesion_id,
          fecha: s.fecha,
          marcas: [...s.marcas.entries()]
            .map(([reps, peso_kg]) => ({ peso_kg, reps }))
            .sort((a, b) => b.peso_kg - a.peso_kg || b.reps - a.reps),
          tope: s.tope,
        }))
        .sort((a, b) => tiempoDe(a.fecha) - tiempoDe(b.fecha) || a.sesion_id.localeCompare(b.sesion_id))
        .slice(-MAX_SESIONES_POR_EJERCICIO),
    }));
}
