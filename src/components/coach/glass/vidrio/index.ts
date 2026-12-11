// Módulo del vidrio de Studio: la librería Liquid Glass, sus dependencias y su hoja de estilos (./hoja.ts,
// que cada pieza pone en la página con <HojaVidrio />).
// Solo se descarga con el vidrio prendido (ver ../contexto.tsx). Las pantallas no importan de acá:
// usan los envoltorios `Studio*` de ../index.ts.
import { setGlassTempo } from "@/components/liquid-glass/engine";

// Tempo «quick» para toda la página (regla de rendimiento medida en el prototipo).
setGlassTempo("quick");

export { BotonIconoVidrio, RielVidrio, TemaVidrio } from "./armazon";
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
