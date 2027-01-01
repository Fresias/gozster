import { ETIQUETAS_ACTIVIDAD, type FiltroActividad } from "@/lib/alumno-actividades";
import { mesAnio } from "@/lib/fechas-ar";
import { formatearNumero, formatearPorcentaje } from "@/lib/formato";
import { textoConteoLista } from "@/lib/inicio-fichas";

/**
 * Métricas · «Alumnos que siguen»: la permanencia de las altas de un mes (una cohorte), mes a mes.
 * Todo lo que la tarjeta dibuja y escribe sale de acá, en funciones puras: la pantalla no calcula.
 *
 * El dato lo trae `public.obtener_permanencia_cohortes` (migración 20261231268000): los 12 últimos meses
 * cerrados de alta, cada uno con sus altas y cuántos siguen al cierre de cada mes ya cerrado, hasta 6.
 * «Sigue» = no estaba dado de baja al cierre de ese mes. Límite del dato: la baja es el estado de hoy,
 * así que quien se fue y volvió cuenta como que siguió.
 */

/** Meses que se sigue a cada cohorte después del alta. */
export const MESES_SEGUIMIENTO = 6;

/**
 * Regla de números de Inicio (`docs/specs/inicio-fichas-definiciones.md`): personas hasta 999; desde
 * 1.000, porcentajes. Acá decide la cohorte entera por sus altas, que son el máximo de la curva: una misma
 * curva no mezcla personas y porcentajes.
 */
export const UMBRAL_PORCENTAJE = 1000;

/** Tramo «firme» (regla del prototipo): desde ahí ningún mes pierde más de esta cantidad de alumnos. */
export const PERDIDA_FIRME = 1;

export interface CohortePermanencia {
  /** Primer día del mes de alta: «2026-06-01». */
  cohorte: string;
  /** Meses ya cerrados después del alta, de 0 a 6. Con menos de 6 la cohorte está en curso. */
  mesesCumplidos: number;
  /** `conteos[0]` son las altas; `conteos[k]`, cuántos siguen al cierre del mes k. Largo = mesesCumplidos + 1. */
  conteos: number[];
}

const RE_MES = /^\d{4}-(?:0[1-9]|1[0-2])-01$/;
const esEntero = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

/**
 * Valida lo que devolvió la RPC y lo ordena del mes más viejo al más nuevo. Lanza si la forma no es la
 * esperada: la pantalla muestra su error con «Reintentar» y no una curva armada con datos a medias.
 */
export function normalizarCohortes(datos: unknown): CohortePermanencia[] {
  if (!Array.isArray(datos)) throw new Error("permanencia: se esperaba una lista de cohortes");
  const cohortes = datos.map((fila): CohortePermanencia => {
    const f = (fila ?? {}) as Record<string, unknown>;
    const { cohorte, meses_cumplidos: cumplidos, altas, siguen } = f;
    if (
      typeof cohorte !== "string" ||
      !RE_MES.test(cohorte) ||
      !esEntero(cumplidos) ||
      cumplidos > MESES_SEGUIMIENTO ||
      !esEntero(altas) ||
      !Array.isArray(siguen) ||
      siguen.length < cumplidos ||
      !siguen.every(esEntero)
    ) {
      throw new Error("permanencia: cohorte con forma inesperada");
    }
    // La curva nunca sube: nadie «vuelve» a una cohorte. Si el dato lo dijera, se achata al mes anterior.
    const conteos = [altas];
    for (const v of siguen.slice(0, cumplidos)) conteos.push(Math.min(v, conteos[conteos.length - 1]!));
    return { cohorte, mesesCumplidos: cumplidos, conteos };
  });
  return cohortes.sort((a, b) => a.cohorte.localeCompare(b.cohorte));
}

/**
 * Cohorte que se muestra al entrar: la más nueva que ya cumplió los 6 meses y tiene altas. Si ninguna
 * llegó, la más nueva con altas y algún mes cerrado; después, la más nueva con altas; si no hay altas, la
 * más nueva completa (dibuja el vacío). `null` sin cohortes.
 */
export function cohortePorDefecto(cohortes: readonly CohortePermanencia[]): string | null {
  const deNuevaAVieja = [...cohortes].sort((a, b) => b.cohorte.localeCompare(a.cohorte));
  const conAltas = deNuevaAVieja.filter((c) => (c.conteos[0] ?? 0) > 0);
  const elegida =
    conAltas.find((c) => c.mesesCumplidos === MESES_SEGUIMIENTO) ??
    conAltas.find((c) => c.mesesCumplidos > 0) ??
    conAltas[0] ??
    deNuevaAVieja.find((c) => c.mesesCumplidos === MESES_SEGUIMIENTO) ??
    deNuevaAVieja[0];
  return elegida?.cohorte ?? null;
}

/** «junio de 2026»: el mes de la cohorte dentro de una frase. */
export function mesEnFrase(cohorte: string): string {
  return mesAnio(cohorte).toLowerCase();
}

/** El mes que sigue a una cohorte («2026-12-01» → «2027-01-01»). */
export function mesSiguiente(cohorte: string): string {
  const anio = Number(cohorte.slice(0, 4));
  const mes = Number(cohorte.slice(5, 7));
  return mes === 12 ? `${anio + 1}-01-01` : `${anio}-${String(mes + 1).padStart(2, "0")}-01`;
}

/** Opciones del selector de cohorte, de la más nueva a la más vieja: «Junio de 2026». */
export function opcionesCohorte(cohortes: readonly CohortePermanencia[]): { value: string; label: string }[] {
  return [...cohortes]
    .sort((a, b) => b.cohorte.localeCompare(a.cohorte))
    .map((c) => ({ value: c.cohorte, label: mesAnio(c.cohorte) }));
}

export type ModoNumeros = "personas" | "porcentaje";

export interface PuntoCurva {
  /** 0 es el alta; k, el cierre del mes k. */
  paso: number;
  /** «Alta», «Mes 3». */
  rotulo: string;
  /** Personas que siguen. */
  valor: number;
  /** Lo que se muestra según la regla de números: «29 alumnos» o «76 %». */
  texto: string;
  /** «Mes 3: 29 alumnos»: la lectura flotante y el valor que anuncia el lector de pantalla. */
  lectura: string;
  /** Posición en % del ancho (escala de 6 meses) y del alto (0 = todas las altas, 100 = ninguno). */
  x: number;
  y: number;
}

export interface CurvaCalculada {
  modo: ModoNumeros;
  altas: number;
  mesesCumplidos: number;
  /** Ya cumplió los 6 meses. */
  completa: boolean;
  /** Un punto por mes cerrado, con el alta primero. */
  puntos: PuntoCurva[];
  /**
   * Paso donde empieza el tramo firme. Igual al último paso cuando todavía no hay tramo firme (el último
   * mes perdió más de un alumno, no hay ningún mes cerrado o ya no sigue nadie).
   */
  corte: number;
  /** Hay tramo firme: de `corte` al último punto. */
  firme: boolean;
  /** Trazos del SVG en un lienzo de 100 × 100 que se estira (sin texto adentro). Vacío = no se dibuja. */
  lineaBaja: string;
  lineaFirme: string;
  areaBaja: string;
  areaFirme: string;
}

const dosDecimales = (n: number): number => Math.round(n * 100) / 100;
const rotuloPaso = (paso: number): string => (paso === 0 ? "Alta" : `Mes ${paso}`);

/** Paso del gráfico más cercano a un punto del ancho (0 a 1), sin pasar del último mes cerrado. */
export function pasoMasCercano(fraccion: number, ultimo: number): number {
  if (!Number.isFinite(fraccion)) return 0;
  return Math.min(Math.max(0, ultimo), Math.max(0, Math.round(fraccion * MESES_SEGUIMIENTO)));
}

/**
 * Paso donde la curva se pone firme: el primero desde el cual ningún mes pierde más de `PERDIDA_FIRME`
 * alumnos. Devuelve el último paso si el último mes todavía perdió más, o si ya no sigue nadie (una
 * curva en cero no está «firme»: no queda a quién seguir).
 */
export function pasoFirme(conteos: readonly number[]): number {
  const ultimo = conteos.length - 1;
  if (ultimo <= 0 || conteos[ultimo] === 0) return Math.max(0, ultimo);
  let corte = ultimo;
  for (let i = ultimo - 1; i >= 0; i -= 1) {
    if (conteos[i]! - conteos[i + 1]! <= PERDIDA_FIRME) corte = i;
    else break;
  }
  return corte;
}

export function calcularCurva(cohorte: CohortePermanencia): CurvaCalculada {
  const altas = cohorte.conteos[0] ?? 0;
  const modo: ModoNumeros = altas >= UMBRAL_PORCENTAJE ? "porcentaje" : "personas";
  const porcentaje = (v: number) => (altas > 0 ? (v / altas) * 100 : 0);
  const puntos = cohorte.conteos.map((valor, paso): PuntoCurva => {
    const texto =
      modo === "porcentaje" ? formatearPorcentaje(porcentaje(valor), 0) : (textoConteoLista(valor) ?? String(valor));
    return {
      paso,
      rotulo: rotuloPaso(paso),
      valor,
      texto,
      lectura: `${rotuloPaso(paso)}: ${texto}`,
      x: dosDecimales((paso / MESES_SEGUIMIENTO) * 100),
      y: altas > 0 ? dosDecimales((1 - valor / altas) * 100) : 100,
    };
  });
  const ultimo = puntos.length - 1;
  const corte = pasoFirme(cohorte.conteos);
  const tramo = (desde: number, hasta: number) =>
    puntos
      .slice(desde, hasta + 1)
      .map((p, i) => `${i === 0 ? "M" : "L"}${p.x} ${p.y}`)
      .join(" ");
  const area = (desde: number, hasta: number) =>
    `${tramo(desde, hasta)} L${puntos[hasta]!.x} 100 L${puntos[desde]!.x} 100 Z`;
  const hayBaja = ultimo > 0 && corte > 0;
  const firme = ultimo > 0 && corte < ultimo;
  return {
    modo,
    altas,
    mesesCumplidos: cohorte.mesesCumplidos,
    completa: cohorte.mesesCumplidos >= MESES_SEGUIMIENTO,
    puntos,
    corte,
    firme,
    lineaBaja: hayBaja ? tramo(0, corte) : "",
    lineaFirme: firme ? tramo(corte, ultimo) : "",
    areaBaja: hayBaja ? area(0, corte) : "",
    areaFirme: firme ? area(corte, ultimo) : "",
  };
}

export interface FilaTablaCurva {
  rotulo: string;
  /** El valor del mes, o «Todavía no cerró» para los meses que faltan. */
  texto: string;
}

export interface TextosCurva {
  /** «Altas de junio de 2026 · Boxeo · 38 alumnos» (desde 1.000 altas, sin cifra). */
  subtitulo: string;
  /** «27 de 38» o «71 %». Vacío si todavía no cerró ningún mes. */
  cifra: string;
  /** «siguen después de 6 meses». */
  detalle: string;
  /** Qué pasa con la curva, con el mes escrito: nada depende del color. */
  frase: string;
  /** Rótulo del quiebre sobre el gráfico («Mes 3»); `null` si no hay tramo firme. */
  rotuloCorte: string | null;
  /** Cifras de los extremos, escritas sobre el gráfico: «38» y «27», o «100 %» y «71 %». */
  valorInicio: string;
  valorFin: string;
  /** Nombre accesible del gráfico: el alta, el quiebre y el final, más la frase. */
  resumen: string;
  /** Los 7 puntos para la tabla alternativa. */
  tabla: FilaTablaCurva[];
  tituloTabla: string;
  /** Nota al pie: qué es «seguir» y cómo se muestran los números (lo mismo que se ve). */
  nota: string;
}

const plural = (n: number, uno: string, varios: string): string => (n === 1 ? uno : varios);

function fraseDeTendencia(curva: CurvaCalculada): string {
  const ultimo = curva.puntos.length - 1;
  const fin = curva.puntos[ultimo]?.valor ?? 0;
  if (ultimo <= 0) return "";
  if (fin === 0) return "Ya no sigue ninguno de los alumnos de este mes.";
  if (!curva.firme) return "Todavía se va más de un alumno por mes.";
  const desde = curva.corte === 0 ? "desde el alta" : `desde el mes ${curva.corte}`;
  const cuerpo = `${desde} no se fue más de un alumno por mes.`;
  return curva.completa ? cuerpo.charAt(0).toUpperCase() + cuerpo.slice(1) : `Hasta ahora, ${cuerpo}`;
}

export function textosCurva(
  cohorte: CohortePermanencia,
  curva: CurvaCalculada,
  actividad: FiltroActividad = "TODAS",
): TextosCurva {
  const mes = mesEnFrase(cohorte.cohorte);
  const ultimo = curva.puntos.length - 1;
  const inicio = curva.puntos[0];
  const fin = curva.puntos[ultimo];
  const meses = curva.mesesCumplidos;
  const personas = curva.modo === "personas";

  // Sin altas no hay cifra que mostrar (lo dice el vacío); desde 1.000, tampoco (regla de números).
  const conteo = curva.altas > 0 ? textoConteoLista(curva.altas) : null;
  const subtitulo = [
    `Altas de ${mes}`,
    actividad === "TODAS" ? null : ETIQUETAS_ACTIVIDAD[actividad],
    conteo,
  ]
    .filter(Boolean)
    .join(" · ");

  const hayCurva = ultimo > 0 && Boolean(fin);
  const cifra = !hayCurva ? "" : personas ? `${fin!.valor} de ${curva.altas}` : fin!.texto;
  const detalle = !hayCurva
    ? ""
    : `${personas ? plural(fin!.valor, "sigue", "siguen") : "siguen"} después de ${meses} ${plural(meses, "mes", "meses")}`;

  const tendencia = fraseDeTendencia(curva);
  const enCurso = `${plural(meses, "Va", "Van")} ${meses} de ${MESES_SEGUIMIENTO} meses cerrados.`;
  const frase = !hayCurva ? "" : curva.completa ? tendencia : `${enCurso} ${tendencia}`;

  const corte = curva.firme ? curva.puntos[curva.corte] : undefined;
  const clave = [inicio, corte && corte.paso > 0 ? corte : undefined, hayCurva ? fin : undefined].filter(
    (p): p is PuntoCurva => Boolean(p),
  );
  const resumen = [`Altas de ${mes}.`, ...clave.map((p) => `${p.lectura}.`), frase].filter(Boolean).join(" ");

  const tabla: FilaTablaCurva[] = Array.from({ length: MESES_SEGUIMIENTO + 1 }, (_, paso) => ({
    rotulo: rotuloPaso(paso),
    texto: curva.puntos[paso]?.texto ?? "Todavía no cerró",
  }));

  const umbral = formatearNumero(UMBRAL_PORCENTAJE, 0);
  const comoSeMuestra = personas
    ? `Se muestran personas; con ${umbral} altas o más, porcentajes.`
    : `Con ${umbral} altas o más se muestran porcentajes de las altas del mes.`;

  const sinUnidad = (p: PuntoCurva | undefined) => (!p ? "" : personas ? String(p.valor) : p.texto);

  return {
    subtitulo,
    cifra,
    detalle,
    frase,
    rotuloCorte: corte ? corte.rotulo : null,
    valorInicio: sinUnidad(inicio),
    valorFin: hayCurva ? sinUnidad(fin) : "",
    resumen,
    tabla,
    tituloTabla: `Alumnos que siguen por mes, altas de ${mes}`,
    nota: `Sigue quien no estaba de baja al cierre de cada mes; quien volvió después de una baja cuenta como que siguió. ${comoSeMuestra}`,
  };
}

/** Texto del vacío de una cohorte sin altas, con la actividad del filtro si hay una. */
export function textoSinAltas(cohorte: string, actividad: FiltroActividad = "TODAS"): string {
  const de = actividad === "TODAS" ? "" : ` de ${ETIQUETAS_ACTIVIDAD[actividad]}`;
  return `Sin altas${de} en ${mesEnFrase(cohorte)}`;
}
