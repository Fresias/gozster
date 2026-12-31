/**
 * Paneles del lienzo de la ficha del alumno: reconciliar un layout guardado con la lista vigente y, más abajo,
 * la disposición con ancho por panel (dos columnas; cada panel ocupa la suya o las dos).
 *
 * El layout se guarda por coach (`canvas_layout_entrenador`, con caché en `localStorage`) como dos listas de ids.
 * Quien lo guardó antes de que existiera un panel no lo tiene en ninguna de las dos, y la ficha dibuja solo lo
 * que está en las listas: sin reconciliar, a quien ya personalizó su ficha un panel nuevo no le aparece nunca.
 */
export interface ColumnasCanvas {
  left: string[];
  right: string[];
}

/**
 * Suma al layout guardado los paneles de `porDefecto` que no están en ninguna de sus columnas. Cada uno entra
 * en su columna y en su lugar por defecto (el mismo índice, o al final si la columna quedó más corta).
 *
 * - Lo que el coach eligió no se toca: ningún panel suyo cambia de columna ni de orden relativo.
 * - Un id que este cliente no conoce (lo guardó una versión más nueva) se conserva donde está: al guardar,
 *   nadie pierde nada.
 * - Un panel oculto sigue en su columna (lo oculta el mapa `visible`), así que no vuelve a entrar.
 * - No cambia la forma de lo guardado (las dos listas de siempre): un cliente viejo lo lee igual.
 */
export function reconciliarColumnas(guardado: ColumnasCanvas, porDefecto: ColumnasCanvas): ColumnasCanvas {
  const presentes = new Set([...guardado.left, ...guardado.right]);
  const salida: ColumnasCanvas = { left: [...guardado.left], right: [...guardado.right] };
  for (const lado of ["left", "right"] as const) {
    porDefecto[lado].forEach((id, lugar) => {
      if (presentes.has(id)) return;
      presentes.add(id);
      salida[lado].splice(Math.min(lugar, salida[lado].length), 0, id);
    });
  }
  return salida;
}

/* ───────── Ancho por panel (layout v3) ─────────
   La ficha sigue teniendo dos columnas. Un panel «medio» ocupa la suya; uno «entero» ocupa las dos y corta la
   ficha en bloques: arriba de él, un bloque de dos columnas; abajo, otro. No hay grilla libre ni altos fijos:
   lo que se dibuja sale de `tramosDe`, en el mismo orden en que se lee. */

/** Cuánto ocupa un panel: su columna (`medio`) o las dos (`entero`). Lista cerrada: se valida al leer. */
export type AnchoPanel = "medio" | "entero";
export type LadoPanel = "left" | "right";

export const esAnchoPanel = (valor: unknown): valor is AnchoPanel => valor === "medio" || valor === "entero";

/** Un panel de la ficha: en qué columna vive (a la que vuelve si deja de ser entero) y cuánto ocupa. */
export interface PanelFicha {
  id: string;
  lado: LadoPanel;
  ancho: AnchoPanel;
}

/** Lo que se dibuja, de arriba abajo: un bloque de dos columnas o un panel a lo ancho. */
export type TramoFicha = { tipo: "columnas"; left: string[]; right: string[] } | { tipo: "entero"; id: string };

export type DireccionPanel = "arriba" | "abajo" | "izquierda" | "derecha";

type Filtro = (id: string) => boolean;
const todos: Filtro = () => true;

const esEntero = (p: PanelFicha) => p.ancho === "entero";

/** Orden de lectura: entre dos paneles enteros, primero la columna izquierda y después la derecha. */
function canonizar(paneles: readonly PanelFicha[]): PanelFicha[] {
  const salida: PanelFicha[] = [];
  let izquierda: PanelFicha[] = [];
  let derecha: PanelFicha[] = [];
  const cerrar = () => {
    salida.push(...izquierda, ...derecha);
    izquierda = [];
    derecha = [];
  };
  for (const p of paneles) {
    if (esEntero(p)) {
      cerrar();
      salida.push(p);
    } else (p.lado === "left" ? izquierda : derecha).push(p);
  }
  cerrar();
  return salida;
}

const insertar = (paneles: readonly PanelFicha[], lugar: number, panel: PanelFicha): PanelFicha[] => [
  ...paneles.slice(0, lugar),
  panel,
  ...paneles.slice(lugar),
];

const iguales = (a: readonly PanelFicha[], b: readonly PanelFicha[]) =>
  a.length === b.length && a.every((p, i) => p.id === b[i]!.id && p.lado === b[i]!.lado && p.ancho === b[i]!.ancho);

/** Deja la disposición en su orden de lectura; `null` si quedó igual que antes (no hay nada que guardar). */
const siCambia = (antes: readonly PanelFicha[], despues: readonly PanelFicha[]): PanelFicha[] | null => {
  const salida = canonizar(despues);
  return iguales(antes, salida) ? null : salida;
};

/**
 * Lugar de cada panel de una columna en el orden guardado. Uno que no figura (un panel nuevo, recién
 * reconciliado) se pega al que le sigue en su columna, o al anterior si es el último.
 */
function lugaresDe(columna: readonly string[], orden: ReadonlyMap<string, number>, sinDatos: number): number[] {
  const lugares = columna.map((id) => orden.get(id));
  let siguiente: number | undefined;
  for (let i = lugares.length - 1; i >= 0; i -= 1) {
    if (lugares[i] === undefined) lugares[i] = siguiente === undefined ? undefined : siguiente - 0.5;
    else siguiente = lugares[i];
  }
  let anterior: number | undefined;
  return lugares.map((lugar) => {
    anterior = lugar ?? (anterior === undefined ? sinDatos : anterior + 0.5);
    return anterior;
  });
}

/**
 * Arma la disposición a partir de lo guardado: las dos columnas (a qué lado va cada panel y en qué orden dentro
 * de su lado), el ancho de cada uno y el orden de lectura (`order`), que dice dónde corta cada panel entero.
 *
 * - Sin ningún panel entero el orden guardado no se mira: es la ficha de dos columnas de siempre.
 * - El orden dentro de cada columna sale siempre de las columnas: un `order` viejo o roto solo puede correr
 *   el corte de un panel entero, nunca desordenar una columna ni perder un panel.
 * - Un id repetido se queda con su primera aparición.
 */
export function armarDisposicion(
  columnas: ColumnasCanvas,
  anchos: Readonly<Record<string, AnchoPanel | undefined>> = {},
  orden: readonly string[] = [],
): PanelFicha[] {
  const vistos = new Set<string>();
  const sinRepetir = (ids: readonly string[]) => ids.filter((id) => !vistos.has(id) && Boolean(vistos.add(id)));
  const aPanel = (lado: LadoPanel) => (id: string): PanelFicha => ({ id, lado, ancho: anchos[id] === "entero" ? "entero" : "medio" });
  const izquierda = sinRepetir(columnas.left).map(aPanel("left"));
  const derecha = sinRepetir(columnas.right).map(aPanel("right"));
  if (![...izquierda, ...derecha].some(esEntero)) return [...izquierda, ...derecha];

  const lugarEnOrden = new Map<string, number>();
  orden.forEach((id, i) => {
    if (!lugarEnOrden.has(id)) lugarEnOrden.set(id, i);
  });
  // Sin ningún dato de una columna: la izquierda va antes y la derecha después, como sin paneles enteros.
  const lugarIzq = lugaresDe(izquierda.map((p) => p.id), lugarEnOrden, -1);
  const lugarDer = lugaresDe(derecha.map((p) => p.id), lugarEnOrden, Number.POSITIVE_INFINITY);
  const mezcla: PanelFicha[] = [];
  let i = 0;
  let j = 0;
  while (i < izquierda.length || j < derecha.length) {
    const tomaIzquierda = j >= derecha.length || (i < izquierda.length && lugarIzq[i]! <= lugarDer[j]!);
    mezcla.push(tomaIzquierda ? izquierda[i++]! : derecha[j++]!);
  }
  return canonizar(mezcla);
}

/** Las dos listas de siempre (lo que entiende un cliente v2): cada panel en su lado, enteros incluidos. */
export function columnasDe(paneles: readonly PanelFicha[]): ColumnasCanvas {
  return {
    left: paneles.filter((p) => p.lado === "left").map((p) => p.id),
    right: paneles.filter((p) => p.lado === "right").map((p) => p.id),
  };
}

/** Ancho de cada panel, para guardar. */
export function anchosDe(paneles: readonly PanelFicha[]): Record<string, AnchoPanel> {
  return Object.fromEntries(paneles.map((p) => [p.id, p.ancho]));
}

/**
 * Lo que se dibuja, en orden: bloques de dos columnas y paneles a lo ancho. Solo entran los paneles `aLaVista`
 * (visibles y conocidos por este cliente): un panel entero oculto no corta nada.
 */
export function tramosDe(paneles: readonly PanelFicha[], aLaVista: Filtro = todos): TramoFicha[] {
  const tramos: TramoFicha[] = [];
  let abierto: { tipo: "columnas"; left: string[]; right: string[] } | null = null;
  for (const p of paneles) {
    if (!aLaVista(p.id)) continue;
    if (esEntero(p)) {
      abierto = null;
      tramos.push({ tipo: "entero", id: p.id });
      continue;
    }
    if (!abierto) {
      abierto = { tipo: "columnas", left: [], right: [] };
      tramos.push(abierto);
    }
    abierto[p.lado].push(p.id);
  }
  return tramos;
}

/**
 * Mueve un panel un paso. Devuelve la disposición nueva, o `null` si no hay adónde ir.
 *
 * - Arriba y abajo, un panel medio cambia de lugar con su vecino a la vista en su columna; si el vecino es un
 *   panel entero, lo salta y queda en el bloque de al lado.
 * - Un panel entero cambia de lugar con otro entero, o pasa de un salto el bloque de dos columnas vecino.
 * - Izquierda y derecha llevan un panel medio al final de la otra columna, dentro de su bloque. Un panel
 *   entero ya ocupa las dos.
 */
export function moverPanel(
  paneles: readonly PanelFicha[],
  id: string,
  direccion: DireccionPanel,
  aLaVista: Filtro = todos,
): PanelFicha[] | null {
  const lugar = paneles.findIndex((p) => p.id === id);
  if (lugar < 0) return null;
  const panel = paneles[lugar]!;
  const sin = paneles.filter((p) => p.id !== id);
  const seVe = (p: PanelFicha) => aLaVista(p.id);
  const antes = paneles.slice(0, lugar);
  const despues = paneles.slice(lugar + 1);
  const lugarEnSin = (otro: PanelFicha) => sin.findIndex((p) => p.id === otro.id);
  /** Dónde termina el bloque del panel: justo antes del próximo panel entero a la vista. */
  const finDelBloque = () => {
    const corte = despues.find((p) => esEntero(p) && seVe(p));
    return corte ? lugarEnSin(corte) : sin.length;
  };

  if (direccion === "izquierda" || direccion === "derecha") {
    const destino: LadoPanel = direccion === "izquierda" ? "left" : "right";
    if (esEntero(panel) || panel.lado === destino) return null;
    return siCambia(paneles, insertar(sin, finDelBloque(), { ...panel, lado: destino }));
  }

  const sube = direccion === "arriba";
  // La columna como se ve: los paneles medios de su lado y los enteros, que cruzan las dos.
  const enSuColumna = (p: PanelFicha) => seVe(p) && (esEntero(panel) || esEntero(p) || p.lado === panel.lado);
  const vecino = sube ? antes.filter(enSuColumna).at(-1) : despues.find(enSuColumna);
  if (!vecino) return null;
  if (!esEntero(panel) || esEntero(vecino)) {
    return siCambia(paneles, insertar(sin, lugarEnSin(vecino) + (sube ? 0 : 1), panel));
  }
  if (!sube) return siCambia(paneles, insertar(sin, finDelBloque(), panel));
  const corte = antes.filter((p) => esEntero(p) && seVe(p)).at(-1);
  return siCambia(paneles, insertar(sin, corte ? lugarEnSin(corte) + 1 : 0, panel));
}

/**
 * Cambia el ancho de un panel. Devuelve la disposición nueva, o `null` si ya lo tenía.
 *
 * - A `entero`: el panel se queda en su lugar de su columna. Lo que tenía arriba queda arriba junto con la
 *   otra columna del bloque; lo que tenía abajo queda abajo. Si era el primero de su columna, sube arriba del
 *   bloque entero (no deja media columna vacía encima).
 * - A `medio`: vuelve a su columna, entre lo que tenía arriba y lo que tenía abajo. Ir y volver deja la ficha
 *   como estaba.
 */
export function cambiarAnchoPanel(
  paneles: readonly PanelFicha[],
  id: string,
  ancho: AnchoPanel,
  aLaVista: Filtro = todos,
): PanelFicha[] | null {
  const lugar = paneles.findIndex((p) => p.id === id);
  if (lugar < 0 || paneles[lugar]!.ancho === ancho) return null;
  const panel = paneles[lugar]!;
  if (ancho === "medio") return siCambia(paneles, paneles.map((p) => (p.id === id ? { ...p, ancho } : p)));

  let inicio = lugar;
  while (inicio > 0 && !esEntero(paneles[inicio - 1]!)) inicio -= 1;
  let fin = lugar;
  while (fin < paneles.length - 1 && !esEntero(paneles[fin + 1]!)) fin += 1;
  const bloque = paneles.slice(inicio, fin + 1);
  const enBloque = lugar - inicio;
  const suyosArriba = bloque.slice(0, enBloque).filter((p) => p.lado === panel.lado);
  const suyosAbajo = bloque.slice(enBloque + 1).filter((p) => p.lado === panel.lado);
  const otraColumna = bloque.filter((p) => p.lado !== panel.lado);
  const entero: PanelFicha = { ...panel, ancho };
  const nuevo = suyosArriba.some((p) => aLaVista(p.id))
    ? [...suyosArriba, ...otraColumna, entero, ...suyosAbajo]
    : [entero, ...suyosArriba, ...suyosAbajo, ...otraColumna];
  return siCambia(paneles, [...paneles.slice(0, inicio), ...nuevo, ...paneles.slice(fin + 1)]);
}

/**
 * Deja `origenId` justo debajo de `destinoId` (soltar un panel sobre otro, o apoyarlo con el asa).
 *
 * - Sobre un panel medio, pasa a la columna de ese panel. Si el que se mueve es entero, no parte el bloque:
 *   queda debajo del bloque del destino.
 * - Sobre un panel entero, queda debajo de él y conserva su columna.
 */
export function soltarDebajoDe(paneles: readonly PanelFicha[], origenId: string, destinoId: string): PanelFicha[] | null {
  if (origenId === destinoId) return null;
  const origen = paneles.find((p) => p.id === origenId);
  const destino = paneles.find((p) => p.id === destinoId);
  if (!origen || !destino) return null;
  const sin = paneles.filter((p) => p.id !== origenId);
  const lugar = sin.findIndex((p) => p.id === destinoId);
  if (esEntero(origen) && !esEntero(destino)) {
    let fin = lugar;
    while (fin < sin.length - 1 && !esEntero(sin[fin + 1]!)) fin += 1;
    return siCambia(paneles, insertar(sin, fin + 1, origen));
  }
  return siCambia(paneles, insertar(sin, lugar + 1, esEntero(destino) ? origen : { ...origen, lado: destino.lado }));
}
