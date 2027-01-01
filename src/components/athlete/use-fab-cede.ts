// GOZS-1888: el botón flotante de chat se corre cuando taparía una acción marcada con `data-fab-cede`
// (p. ej. «Empezar Día» en Inicio). La posición de esa acción depende del contenido de arriba (recordatorios,
// avisos) y del scroll, así que se mide en vivo en vez de reservar un hueco fijo.
import * as React from "react";

type Caja = Pick<DOMRect, "left" | "right" | "top" | "bottom">;

export function seCruzan(a: Caja, b: Caja): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

export function useFabCede(fabRef: React.RefObject<HTMLElement | null>, activo: boolean): boolean {
  const [cede, setCede] = React.useState(false);

  React.useEffect(() => {
    if (!activo) {
      setCede(false);
      return;
    }
    let frame = 0;
    const medir = () => {
      frame = 0;
      const fab = fabRef.current;
      if (!fab) return;
      // offset* no cambia con la escala de la animación de salida/entrada: la franja medida es estable.
      const alto = fab.offsetHeight;
      const ancho = fab.offsetWidth;
      const r = fab.getBoundingClientRect();
      const cx = (r.left + r.right) / 2;
      const cy = (r.top + r.bottom) / 2;
      const franja = { left: cx - ancho / 2, right: cx + ancho / 2, top: cy - alto / 2, bottom: cy + alto / 2 };
      const tapa = Array.from(document.querySelectorAll<HTMLElement>("[data-fab-cede]")).some((el) => {
        const c = el.getBoundingClientRect();
        return c.width > 0 && c.height > 0 && seCruzan(c, franja);
      });
      setCede(tapa);
    };
    const programar = () => {
      if (!frame) frame = requestAnimationFrame(medir);
    };
    programar();
    window.addEventListener("scroll", programar, { capture: true, passive: true });
    window.addEventListener("resize", programar);
    // Contenido que aparece después (plan cargado, recordatorios) mueve la acción sin scroll.
    const mo = new MutationObserver(programar);
    mo.observe(document.body, { childList: true, subtree: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", programar, { capture: true });
      window.removeEventListener("resize", programar);
      mo.disconnect();
    };
  }, [fabRef, activo]);

  return cede;
}
