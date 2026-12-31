"use client";

import { create } from "zustand";
import { useInicioStudioSync } from "@/store/use-inicio-studio-sync";

/**
 * Avisos de «Actividad» que esta persona descartó en esta pantalla y que la copia del servidor todavía
 * puede traer (un `sync_studio` que salió antes). En memoria y por cuenta: se vacía cuando cambia o se
 * olvida la cuenta de los bloques de Inicio (cambio de usuario, `SIGNED_OUT`; R-01).
 * GOZS-1853: vive en el chunk diferido de Inicio en vivo, no en el store del JS inicial de Studio.
 */
interface EstadoDescartes {
  userId: string | null;
  ids: ReadonlySet<string>;
}

const SIN_DESCARTES: ReadonlySet<string> = new Set();

const useDescartes = create<EstadoDescartes>(() => ({ userId: null, ids: SIN_DESCARTES }));

useInicioStudioSync.subscribe((estado, previo) => {
  if (estado.userId !== previo.userId) useDescartes.setState({ userId: null, ids: SIN_DESCARTES });
});

export function useDescartesActividad(userId: string | null): ReadonlySet<string> {
  return useDescartes((s) => (userId && s.userId === userId ? s.ids : SIN_DESCARTES));
}

/** Oculta en el acto un aviso de «Actividad» que la persona acaba de descartar (`id` del aviso). */
export function marcarDescarteActividad(userId: string | null, avisoId: string): void {
  if (!userId) return;
  const s = useDescartes.getState();
  const previo = s.userId === userId ? s.ids : SIN_DESCARTES;
  if (previo.has(avisoId)) return;
  useDescartes.setState({ userId, ids: new Set(previo).add(avisoId) });
}

/** El descarte no llegó a guardarse: el aviso vuelve a verse. */
export function desmarcarDescarteActividad(userId: string | null, avisoId: string): void {
  const s = useDescartes.getState();
  if (!userId || s.userId !== userId || !s.ids.has(avisoId)) return;
  const ids = new Set(s.ids);
  ids.delete(avisoId);
  useDescartes.setState({ ids });
}
