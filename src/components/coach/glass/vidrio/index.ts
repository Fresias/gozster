// Módulo del vidrio de Studio: la librería Liquid Glass, sus dependencias y su hoja de estilos (./hoja.ts,
// que cada pieza pone en la página con <HojaVidrio />).
// Solo se descarga con el vidrio prendido (ver ../contexto.tsx). Las pantallas no importan de acá:
// usan los envoltorios `Studio*` de ../index.ts.
import { setGlassTempo } from "@/components/liquid-glass/engine";
import { degradarVidrioSinGpu } from "../sin-gpu";
import { moderarLuzAlPresionar } from "./luz";

// GOZS-1408: con WebGL2 por software el vidrio queda en su aspecto CSS (sin shaders en la CPU).
degradarVidrioSinGpu();

// Tempo «quick» para toda la página (regla de rendimiento medida en el prototipo).
setGlassTempo("quick");

// Presionar aclara el vidrio lo justo para notarse, sin comerse el contraste del texto.
moderarLuzAlPresionar();

export { BotonIconoVidrio, RielVidrio, TemaVidrio } from "./armazon";
export { AcordeonVidrio } from "./acordeon";
export { AvisosVidrio } from "./avisos";
export {
  AccionesFilaVidrio,
  MenuCasillaVidrio,
  MenuContenidoVidrio,
  MenuDisparadorVidrio,
  MenuGrupoVidrio,
  MenuItemVidrio,
  MenuRotuloVidrio,
  MenuSeparadorVidrio,
  MenuVidrio,
} from "./menu";
export { BotonVidrio, BuscadorVidrio, CampoVidrio, KpiVidrio, PestanasVidrio, SelectorVidrio } from "./piezas";
