"use client";

import * as React from "react";
import { programarEnIdle } from "@/lib/realtime-lazy";
import { useChatStore } from "@/store/use-chat-store";
import { despuesDelArranqueStudio } from "@/lib/arranque-studio";

/**
 * ADR-007 T07 (GOZS-1545): todo lo del chat que el armazón de Studio hacía al montarse (badge de no
 * leídos, sync en idle, sync al volver la red o al abrir Mensajes y canal Realtime) vive acá, así el
 * store de chat no viaja en el JS inicial de `/studio`. El armazón carga este módulo después de
 * hidratar y recibe el conteo por `onNoLeidos`.
 */
export function ChatSincronizacion({
  isChatOpen,
  isOnline,
  onNoLeidos,
}: {
  isChatOpen: boolean;
  isOnline: boolean;
  onNoLeidos: (conteo: number) => void;
}) {
  const conversations = useChatStore((s) => s.conversations);
  // GOZS-1659 (OPT-04): más los no leídos de conversaciones que todavía no bajaron (bandeja por páginas).
  const fueraDePagina = useChatStore((s) => s.noLeidosFueraDePagina ?? 0);
  const noLeidos = React.useMemo(
    () => Object.values(conversations || {}).reduce((sum, c) => sum + (c.unreadCount || 0), fueraDePagina),
    [conversations, fueraDePagina],
  );
  React.useEffect(() => {
    onNoLeidos(noLeidos);
  }, [noLeidos, onNoLeidos]);

  React.useEffect(() => {
    const alVolverLaRed = () => {
      void useChatStore.getState().syncWithSupabase();
    };
    // GOZS-1403: el sync de badges del chat va en idle para no competir con la carga inicial.
    const cancelarIdle = navigator.onLine
      ? programarEnIdle(() => despuesDelArranqueStudio(() => void useChatStore.getState().syncWithSupabase()), {
          timeoutMs: 2000,
          fallbackDelayMs: 1200,
        })
      : null;
    // El canal se abre en idle (`programarRealtimeResync`); el cleanup lo cancela si no llegó a abrir.
    const desuscribirChat = useChatStore.getState().subscribeToRealtime();
    window.addEventListener("online", alVolverLaRed);
    return () => {
      cancelarIdle?.();
      desuscribirChat();
      window.removeEventListener("online", alVolverLaRed);
    };
  }, []);

  // Si el entrenador abre Mensajes antes del idle, sincronizar inmediatamente.
  React.useEffect(() => {
    if (isChatOpen && isOnline) {
      void useChatStore.getState().syncWithSupabase();
    }
  }, [isChatOpen, isOnline]);

  return null;
}
