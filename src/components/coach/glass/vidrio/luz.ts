import { GLOW, GLOW_SMALL, LIGHT, MORPH_GLOW, MORPH_GLOW_SMALL } from "@/components/liquid-glass/engine";

/**
 * Luz al presionar, con GPU. La de la librería (GLOW) multiplica el brillo de lo que hay: «negro sigue negro y
 * blanco sigue blanco», pero lo casi negro pasaba a gris medio y el texto claro quedaba en 2,4:1 (contorno, de
 * noche), 2,5:1 (principal, de día) y 1,2:1 (peligro suave, de noche). Se apaga esa luz y queda la otra (LIGHT):
 * un velo blanco donde cae el dedo, más tenue. El gesto de crecer y estirarse no cambia. En los botones de
 * peligro, que no tienen margen, 14-vidrio.css oscurece el vidrio mientras se presiona.
 * Son las perillas que exporta la librería: el motor las lee en cada cuadro.
 */
export function moderarLuzAlPresionar(): void {
  for (const luz of [GLOW, GLOW_SMALL, MORPH_GLOW, MORPH_GLOW_SMALL]) luz.amount = 0;
  LIGHT.strength = 0.16;
  LIGHT.strengthDark = 0.12;
}
