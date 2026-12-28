"use client";

import * as React from "react";
import { GlassToaster, toast as avisoVidrio } from "@/components/liquid-glass/glass-toast";
import { removeToast, toastStore, type ToastRecord } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { AMBITO_VIDRIO } from "../interruptor";
import { HojaVidrio } from "./estilo";
import type { StudioToasterProps } from "../tipos";

/**
 * Cuánto tapa el aviso lo que tiene detrás (la librería trae 0,6). Un aviso cae en cualquier lado: en el celular,
 * sobre el botón negro de una hoja. Con 0,88 el texto pasa 4,5:1 sobre negro y sobre blanco, también el atenuado.
 */
export const TINTE_AVISO = 0.88;

/** Margen sobre la duración del aviso antes de sacarlo del almacén de siempre. */
const MARGEN_MS = 400;

function lanzar(aviso: ToastRecord): string {
  const opciones = {
    duration: aviso.duration === 0 ? Infinity : aviso.duration,
    action: aviso.action
      ? { label: aviso.action.label as string, onAction: () => aviso.action?.onClick() }
      : undefined,
  };
  const titulo = aviso.message as string;
  if (aviso.variant === "success") return avisoVidrio.success(titulo, opciones);
  if (aviso.variant === "error") return avisoVidrio.error(titulo, opciones);
  return avisoVidrio(titulo, opciones);
}

/**
 * Avisos de vidrio conectados al almacén de siempre (`toast()` de components/ui/toast): las pantallas
 * siguen llamando a la misma función. Cada aviso nuevo se muestra en vidrio; `toast.dismiss(id)` y la
 * repetición de un `id` se respetan.
 */
export function AvisosVidrio({ titulo = "Avisos", "data-testid": dataTestId }: StudioToasterProps) {
  const avisos = React.useSyncExternalStore(
    toastStore.subscribe,
    toastStore.getSnapshot,
    toastStore.getServerSnapshot,
  );
  // id del almacén → { aviso mostrado, id del aviso de vidrio, temporizador de limpieza }
  const mostrados = React.useRef(
    new Map<string, { aviso: ToastRecord; vidrio: string; reloj?: ReturnType<typeof setTimeout> }>(),
  );

  React.useEffect(() => {
    const mapa = mostrados.current;
    const vigentes = new Set<string>();
    for (const aviso of avisos) {
      vigentes.add(aviso.id);
      const previo = mapa.get(aviso.id);
      if (aviso.leaving) {
        // Lo cerraron con toast.dismiss(): se cierra el de vidrio y sale del almacén.
        if (previo) {
          clearTimeout(previo.reloj);
          avisoVidrio.dismiss(previo.vidrio);
          mapa.delete(aviso.id);
        }
        removeToast(aviso.id);
        continue;
      }
      if (previo && previo.aviso === aviso) continue;
      if (previo) {
        // Mismo `id`, aviso nuevo: reemplaza al anterior.
        clearTimeout(previo.reloj);
        avisoVidrio.dismiss(previo.vidrio);
      }
      const vidrio = lanzar(aviso);
      const reloj =
        aviso.duration > 0
          ? setTimeout(() => {
              mapa.delete(aviso.id);
              removeToast(aviso.id);
            }, aviso.duration + MARGEN_MS)
          : undefined;
      mapa.set(aviso.id, { aviso, vidrio, reloj });
    }
    for (const [id, previo] of mapa) {
      if (!vigentes.has(id) && previo.aviso.duration === 0) {
        // Un aviso sin vencimiento que alguien quitó del almacén.
        avisoVidrio.dismiss(previo.vidrio);
        mapa.delete(id);
      }
    }
  }, [avisos]);

  React.useEffect(() => {
    const mapa = mostrados.current;
    return () => {
      for (const previo of mapa.values()) clearTimeout(previo.reloj);
      mapa.clear();
    };
  }, []);

  return (
    <div data-testid={dataTestId} className={cn(AMBITO_VIDRIO, "s-vidrio-avisos")}>
      <HojaVidrio />
      <GlassToaster side="bottom" align="end" tint={TINTE_AVISO} title={titulo} labels={{ less: "Mostrar menos", clear: "Borrar todos" }} />
    </div>
  );
}
