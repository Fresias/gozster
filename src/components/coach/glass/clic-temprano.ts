/**
 * Clic temprano con el vidrio prendido. El HTML de Studio se ve antes de que React lo tome, y con vidrio
 * eso espera a que baje la librería: un clic en «Mensajes» en ese rato se perdía. Un script en el HTML anota
 * el último botón tocado y, cuando el armazón ya responde, el clic se repite sobre ese mismo botón.
 * Los enlaces no se anotan: sin React navegan igual. Con el vidrio apagado no se escribe el script.
 */
export const SCRIPT_CLIC_TEMPRANO = `(function(){var b=null;function anotar(e){var o=e.target;var t=o&&o.closest&&o.closest("button,a,input,select,textarea,label");b=t&&t.tagName==="BUTTON"&&t.closest(".theme-studio")?t:null}document.addEventListener("click",anotar,true);window.__gozsClicTemprano=function(){document.removeEventListener("click",anotar,true);delete window.__gozsClicTemprano;return b}})();`;

type VentanaConClic = Window & { __gozsClicTemprano?: () => HTMLElement | null };

/** Cuántos cuadros se espera a que React tome el botón (su sección puede hidratar después que el armazón). */
const CUADROS_MAX = 300;

const tomadoPorReact = (el: HTMLElement) => Object.keys(el).some((k) => k.startsWith("__reactProps$"));

/** Repite el clic anotado, una sola vez. Se llama cuando el armazón de vidrio ya está montado. */
export function repetirClicTemprano(ventana: VentanaConClic = window as VentanaConClic): void {
  const boton = ventana.__gozsClicTemprano?.();
  if (!boton) return;
  let cuadros = 0;
  const intentar = () => {
    if (!boton.isConnected || ++cuadros > CUADROS_MAX) return;
    if (tomadoPorReact(boton)) boton.click();
    else ventana.requestAnimationFrame(intentar);
  };
  // Un cuadro después: los efectos del armazón ya corrieron y el clic encuentra todo en su lugar.
  ventana.requestAnimationFrame(intentar);
}
