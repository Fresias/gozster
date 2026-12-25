"use client";

import * as React from "react";
import { StudioToaster } from "@/components/coach/glass";
import { toast, type ToastVariant } from "@/components/ui/toast";
import { useCoachStudioStore, type ToastNotification } from "@/store/use-coach-studio";

const VARIANTE: Record<ToastNotification["type"], ToastVariant> = {
  success: "success",
  info: "neutral",
  // En el store, `warning` es siempre algo que no pudimos guardar.
  warning: "error",
};

/** Título y mensaje en una sola frase. «¡Listo!» ya cierra la suya: el punto va solo si el título no trae su signo. */
export function textoAviso(titulo: string, mensaje?: string): string {
  const t = titulo.trim();
  if (!mensaje) return t;
  return `${t}${/[.!?…]$/.test(t) ? " " : ". "}${mensaje}`;
}

/**
 * Avisos pasajeros de Studio: el único lugar que los dibuja. Se lanzan con `toast()` de
 * `@/components/ui/toast`; los que deja el store de Studio (`toast`) pasan por acá. Lo que tiene que
 * quedar a la vista en la página va en `Alert`, no acá.
 */
export function AvisosStudio() {
  const pendiente = useCoachStudioStore((s) => s.toast);
  React.useEffect(() => {
    if (!pendiente) return;
    toast(textoAviso(pendiente.title, pendiente.message), { id: pendiente.id, variant: VARIANTE[pendiente.type] });
    useCoachStudioStore.getState().dismissToast();
  }, [pendiente]);
  return <StudioToaster titulo="Avisos" data-testid="studio-avisos" />;
}

/**
 * Pasa a los avisos flotantes el mensaje de éxito que un store deja en su estado. `alMostrar` lo
 * limpia, así no vuelve a salir al volver a la pantalla.
 */
export function useAvisoPasajero(
  mensaje: string | null | undefined,
  alMostrar: () => void,
  opciones?: { variant?: ToastVariant; testId?: string },
): void {
  const alMostrarRef = React.useRef(alMostrar);
  alMostrarRef.current = alMostrar;
  const variant = opciones?.variant ?? "success";
  const testId = opciones?.testId;
  React.useEffect(() => {
    if (!mensaje) return;
    toast(mensaje, { variant, "data-testid": testId });
    alMostrarRef.current();
  }, [mensaje, variant, testId]);
}
