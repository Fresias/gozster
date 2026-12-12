/**
 * GOZS-1408: vidrio seguro sin GPU.
 *
 * Con WebGL2 por software (SwiftShader, llvmpipe, «Microsoft Basic Render Driver»…) el motor de
 * Liquid Glass compila y dibuja en la CPU y bloquea el hilo principal 3–4 s. La librería ya trae su
 * respaldo: si no hay WebGL2 (`getGlassEngine()` devuelve null) usa el aspecto CSS. Como la copia de
 * la librería no se edita (ver liquid-glass/ORIGEN.json), acá se detecta el render por software antes
 * de cargarla y, si lo es, `getContext("webgl2")` devuelve null: el vidrio queda en CSS y no se
 * compila ningún shader. Con GPU real no se toca nada.
 */

const RENDER_POR_SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render|mesa offscreen/i;

type Lienzo = { getContext: (tipo: string, opciones?: Record<string, unknown>) => unknown };

interface ContextoGl {
  getExtension: (nombre: string) => unknown;
  getParameter: (p: number) => unknown;
  RENDERER: number;
}

/** Devuelve true si el WebGL2 del navegador corre por software (o no hay WebGL2 acelerado). */
export function webgl2PorSoftware(crearLienzo: () => Lienzo): boolean {
  // Los contextos de prueba se sueltan enseguida: el navegador limita cuántos hay vivos.
  const soltar = (gl: ContextoGl | null) => {
    (gl?.getExtension("WEBGL_lose_context") as { loseContext?: () => void } | null)?.loseContext?.();
  };
  // Sin aceleración, el navegador niega el contexto si se pide sin «major performance caveat».
  const acelerado = crearLienzo().getContext("webgl2", { failIfMajorPerformanceCaveat: true }) as ContextoGl | null;
  if (!acelerado) {
    const cualquiera = crearLienzo().getContext("webgl2") as ContextoGl | null;
    soltar(cualquiera);
    return cualquiera !== null;
  }
  const info = acelerado.getExtension("WEBGL_debug_renderer_info") as { UNMASKED_RENDERER_WEBGL: number } | null;
  const renderer = String(
    acelerado.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : acelerado.RENDERER) ?? "",
  );
  soltar(acelerado);
  return RENDER_POR_SOFTWARE.test(renderer);
}

let decidido = false;
let sinGpu = false;

/** true si ya se detectó render por software en esta pestaña. */
export function vidrioSinGpu(): boolean {
  return sinGpu;
}

/**
 * Se llama una vez, antes de que el módulo del vidrio use WebGL. En el servidor no hace nada.
 * `entorno` es inyectable para las pruebas.
 */
export function degradarVidrioSinGpu(
  entorno: {
    crearLienzo: () => Lienzo;
    prototipo: { getContext: (...args: any[]) => unknown };
    raiz?: { dataset: Record<string, string | undefined> } | null;
  } | null = typeof document === "undefined" || typeof HTMLCanvasElement === "undefined"
    ? null
    : {
        crearLienzo: () => document.createElement("canvas") as unknown as Lienzo,
        prototipo: HTMLCanvasElement.prototype,
        raiz: document.documentElement,
      },
): boolean {
  if (decidido || !entorno) return sinGpu;
  decidido = true;
  try {
    sinGpu = webgl2PorSoftware(entorno.crearLienzo);
  } catch {
    sinGpu = false;
  }
  if (!sinGpu) return false;
  const original = entorno.prototipo.getContext;
  entorno.prototipo.getContext = function (this: unknown, tipo: string, ...resto: unknown[]) {
    if (tipo === "webgl2") return null;
    return original.call(this, tipo, ...resto);
  };
  if (entorno.raiz) entorno.raiz.dataset.vidrioGpu = "no";
  return true;
}

/** Solo pruebas: olvida la decisión tomada. */
export function reiniciarVidrioSinGpuParaPruebas(): void {
  decidido = false;
  sinGpu = false;
}
