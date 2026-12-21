/**
 * GOZS-1701: Atrás en Athlete vuelve a la pestaña anterior y no saca de la app desde la primera.
 *
 * WebKit (iPhone) saltea al retroceder las entradas de historial que la página creó por JS sin un
 * gesto reciente del usuario. Next escribe la entrada de la pestaña recién al terminar la navegación
 * (después de un render en transición y, sin prefetch, de un pedido de red): con señal lenta queda
 * fuera del gesto y Atrás saltaba hasta la primera pantalla (Entrenar).
 *
 * Se usa `History.prototype.pushState` y no `window.history.pushState`: Next reemplaza este último
 * y, al verlo, cambiaría la URL antes de tener la página nueva.
 */

type EstadoHistorial = Record<string, unknown> | null;

/** `pushState`/`replaceState` del navegador, sin el reemplazo que instala Next. */
function historialNativo(): Pick<History, "pushState" | "replaceState"> | undefined {
  if (typeof window === "undefined" || !window.history) return undefined;
  return typeof History === "undefined" ? window.history : History.prototype;
}

function estadoDeNext(): Record<string, unknown> {
  const estado = window.history.state as EstadoHistorial;
  if (!estado) return {};
  const { __NA, __PRIVATE_NEXTJS_INTERNALS_TREE } = estado;
  return __NA ? { __NA, __PRIVATE_NEXTJS_INTERNALS_TREE } : {};
}

/**
 * En el mismo toque de la pestaña crea su entrada de historial. Cuando Next termina la navegación
 * ve la URL ya puesta y reemplaza esta entrada (no agrega otra). Sin las marcas de overlays
 * (`gozNivel`) ni de raíz: la pestaña nueva empieza en el nivel 0.
 */
export function crearEntradaDePestana(href: string): void {
  const nativo = historialNativo();
  if (!nativo || window.location.pathname === href) return;
  nativo.pushState.call(window.history, estadoDeNext(), "", href);
}

const MARCA_RAIZ = "gozRaiz";
let raizMarcada = false;

function enLaRaiz(): boolean {
  const estado = window.history.state as EstadoHistorial;
  // Los overlays copian el estado al apilarse: los distingue su nivel.
  return estado?.[MARCA_RAIZ] === true && typeof estado.gozNivel !== "number";
}

/**
 * Marca la entrada con la que abrió Athlete y, con cada toque sobre ella, le apila una copia con la
 * misma URL. Atrás desde la primera pantalla vuelve a esa copia: no sale de la app ni recarga, y el
 * estado sigue igual. Se apila con un gesto para que el navegador no la trate como entrada sin
 * interacción; un segundo Atrás sin tocar nada sí sale (no es una trampa).
 */
export function protegerRaizDelHistorial(): () => void {
  const nativo = historialNativo();
  if (!nativo) return () => {};
  if (!raizMarcada) {
    raizMarcada = true;
    nativo.replaceState.call(
      window.history,
      { ...(window.history.state ?? {}), [MARCA_RAIZ]: true },
      "",
    );
  }
  const alInteractuar = () => {
    if (enLaRaiz()) nativo.pushState.call(window.history, estadoDeNext(), "");
  };
  window.addEventListener("pointerup", alInteractuar, true);
  window.addEventListener("keydown", alInteractuar, true);
  return () => {
    window.removeEventListener("pointerup", alInteractuar, true);
    window.removeEventListener("keydown", alInteractuar, true);
  };
}

/** Solo para tests: vuelve a marcar la raíz en el próximo montaje. */
export function reiniciarRaizParaTests(): void {
  raizMarcada = false;
}
