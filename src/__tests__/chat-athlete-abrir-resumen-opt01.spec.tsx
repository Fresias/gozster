import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1652 (OPT-01): el arranque deja en el teléfono solo los últimos mensajes (bloque `chat` de
// `sync_alumno`, `mensajesCargados: false`). Al abrir el chat con señal se baja la página completa;
// sin señal se leen los guardados sin pedir nada.

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/athlete",
}));
vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) },
  }),
  SUPABASE_URL: "http://localhost",
  SUPABASE_ANON_KEY: "x",
}));
// SSR / React 19: la cola offline se resuelve vía getState() (AGENTS.md). El chat usa el hook real para que
// el componente se vuelva a pintar cuando llega la página (con getState() no se suscribe y nunca la mostraba).
vi.mock("@/store/use-offline-queue", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-offline-queue")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      sel ? sel(mod.useOfflineQueueStore.getState()) : mod.useOfflineQueueStore.getState(),
    mod.useOfflineQueueStore,
  );
  return { ...mod, useOfflineQueueStore: hook };
});

import { AthleteChat } from "@/components/athlete/athlete-chat";
import { useChatStore, type ChatConversation, type ChatMessage } from "@/store/use-chat-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { render } from "@/test-utils/no-demo-literals";

const ALUMNO_ID = "11111111-1111-4111-8111-111111111652";
const COACH_ID = "22222222-2222-4222-8222-222222221652";
const CONV_ID = "33333333-3333-4333-8333-333333331652";

const mensaje = (i: number): ChatMessage => ({
  id: `50000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
  conversacion_id: CONV_ID,
  remitente_id: i % 2 ? COACH_ID : ALUMNO_ID,
  remitente_nombre: i % 2 ? "Coach" : "Atleta Prueba",
  remitente_rol: i % 2 ? "ENTRENADOR" : "ALUMNO",
  contenido: `Mensaje ${i}`,
  leido: true,
  created_at: new Date(Date.UTC(2026, 11, 19, 10, i)).toISOString(),
  hora: "10:00",
  es_staff: i % 2 === 1,
  estado_envio: "enviado",
});

/** Conversación como la deja `aplicarBloqueChatAlumno`: los 5 últimos y sin la página bajada. */
const desdeElBloque = (): ChatConversation => ({
  id: CONV_ID,
  alumno_id: ALUMNO_ID,
  alumno_nombre: "Atleta Prueba",
  created_at: "2026-12-01T00:00:00.000Z",
  updated_at: "2026-12-19T10:00:00.000Z",
  unreadCount: 0,
  mensajes: [16, 17, 18, 19, 20].map(mensaje),
  mensajesCargados: false,
  hayMasMensajes: true,
  cursorAnteriores: null,
  noLeidosSinCargar: 0,
});

beforeEach(() => {
  useChatStore.setState({
    isAthleteChatOpen: true,
    chatSyncError: null,
    conversations: { [ALUMNO_ID]: desdeElBloque() },
  });
});

const montados: (() => void)[] = [];
const montar = (ui: React.ReactElement) => {
  const r = render(ui);
  montados.push(r.unmount);
  return r;
};

afterEach(() => {
  // Sin desmontar, el chat del caso anterior sigue suscripto y vuelve a pedir la página en el siguiente.
  while (montados.length) montados.pop()!();
  vi.restoreAllMocks();
});

describe("GOZS-1652 (OPT-01) · chat del alumno abierto con solo el resumen del arranque", () => {
  it("GIVEN la conversación vino del bloque y hay señal WHEN abre el chat THEN pide la página y muestra los mensajes", async () => {
    useOfflineQueueStore.setState({ isOnline: true });
    // Simula la página que devuelve el servidor (los 20 más recientes).
    const cargarSpy = vi.fn(async (alumnoId: string) => {
      const actual = useChatStore.getState().conversations[alumnoId]!;
      useChatStore.setState({
        conversations: {
          [alumnoId]: { ...actual, mensajes: Array.from({ length: 20 }, (_, k) => mensaje(k + 1)), mensajesCargados: true },
        },
      });
    });
    useChatStore.setState({ cargarMensajesConversacion: cargarSpy });

    const { container } = montar(<AthleteChat athleteId={ALUMNO_ID} athleteName="Atleta Prueba" />);

    // "Mensaje 3" solo existe en la página bajada: "Mensaje 1" también pasaba con "Mensaje 16" del resumen (GOZS-1666).
    await vi.waitFor(() => expect(container.textContent).toContain("Mensaje 3"));
    expect(cargarSpy).toHaveBeenCalledTimes(1);
    expect(cargarSpy).toHaveBeenCalledWith(ALUMNO_ID);
    expect(container.textContent).toContain("Mensaje 20");
  });

  it("GIVEN la conversación vino del bloque y no hay señal WHEN abre el chat THEN no pide nada y muestra los 5 guardados", () => {
    useOfflineQueueStore.setState({ isOnline: false });
    const cargarSpy = vi.fn().mockResolvedValue(undefined);
    useChatStore.setState({ cargarMensajesConversacion: cargarSpy });

    const { container } = montar(<AthleteChat athleteId={ALUMNO_ID} athleteName="Atleta Prueba" />);

    expect(cargarSpy).not.toHaveBeenCalled();
    for (const i of [16, 17, 18, 19, 20]) expect(container.textContent).toContain(`Mensaje ${i}`);
    expect(container.textContent).not.toContain("Mensaje 15");
  });

  it("GIVEN la página ya está bajada WHEN abre el chat THEN no la vuelve a pedir", () => {
    useOfflineQueueStore.setState({ isOnline: true });
    useChatStore.setState({ conversations: { [ALUMNO_ID]: { ...desdeElBloque(), mensajesCargados: true } } });
    const cargarSpy = vi.fn().mockResolvedValue(undefined);
    useChatStore.setState({ cargarMensajesConversacion: cargarSpy });

    montar(<AthleteChat athleteId={ALUMNO_ID} athleteName="Atleta Prueba" />);

    expect(cargarSpy).not.toHaveBeenCalled();
  });
});
