/**
 * ADR-007 T07 (GOZS-1545): el store de Studio abre conversaciones de chat sin importar el store de
 * chat (que no viaja en el JS inicial de `/studio`). `use-chat-store` se anota acá al cargarse.
 */
interface ChatStoreMinimo {
  getState: () => { setAlumnoConversacionId: (alumnoId: string | null) => void };
}

let chatStore: ChatStoreMinimo | null = null;

export function registrarChatStore(store: ChatStoreMinimo): void {
  chatStore = store;
}

/** Elige la conversación del alumno: en el acto si el store ya cargó; si no, cuando baja. */
export function elegirConversacionChat(alumnoId: string | null): void {
  if (chatStore) {
    chatStore.getState().setAlumnoConversacionId(alumnoId);
    return;
  }
  void import("@/store/use-chat-store").then(
    (m) => m.useChatStore.getState().setAlumnoConversacionId(alumnoId),
    () => {},
  );
}
