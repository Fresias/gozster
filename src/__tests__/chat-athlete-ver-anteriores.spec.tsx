import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1439: el alumno abre el chat con la página más reciente y pide los anteriores a demanda.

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
// SSR / React 19: los hooks Zustand se resuelven vía getState() (AGENTS.md).
vi.mock("@/store/use-chat-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-chat-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) => (sel ? sel(mod.useChatStore.getState()) : mod.useChatStore.getState()),
    mod.useChatStore,
  );
  return { ...mod, useChatStore: hook };
});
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
import { fireEvent, render } from "@/test-utils/no-demo-literals";

const ALUMNO_ID = "11111111-1111-4111-8111-111111111439";
const CONV_ID = "33333333-3333-4333-8333-333333331439";

const mensaje = (i: number): ChatMessage => ({
  id: `50000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
  conversacion_id: CONV_ID,
  remitente_id: ALUMNO_ID,
  remitente_nombre: "Atleta Prueba",
  remitente_rol: "ALUMNO",
  contenido: `Mensaje ${i}`,
  leido: true,
  created_at: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
  hora: "10:00",
  es_staff: false,
  estado_envio: "enviado",
});

function conversacion(desde: number, hayMasMensajes: boolean): ChatConversation {
  return {
    id: CONV_ID,
    alumno_id: ALUMNO_ID,
    alumno_nombre: "Atleta Prueba",
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T10:00:00.000Z",
    unreadCount: 0,
    mensajes: Array.from({ length: 500 - desde }, (_, k) => mensaje(desde + k)),
    mensajesCargados: true,
    hayMasMensajes,
  };
}

beforeEach(() => {
  useOfflineQueueStore.setState({ isOnline: true });
  useChatStore.setState({
    isAthleteChatOpen: true,
    chatSyncError: null,
    conversations: { [ALUMNO_ID]: conversacion(450, true) },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GOZS-1439 · chat del alumno: «Ver anteriores»", () => {
  it("GIVEN quedan mensajes más viejos WHEN el alumno toca «Ver anteriores» THEN pide la página anterior", () => {
    const cargarSpy = vi.fn().mockResolvedValue(undefined);
    useChatStore.setState({ cargarMensajesConversacion: cargarSpy });
    const { getByTestId, container } = render(<AthleteChat athleteId={ALUMNO_ID} athleteName="Atleta Prueba" />);

    expect(container.textContent).toContain("Mensaje 450");
    expect(container.textContent).not.toContain("Mensaje 449");
    const boton = getByTestId("athlete-chat-ver-anteriores");
    expect(boton.textContent).toBe("Ver anteriores");
    expect(boton.hasAttribute("disabled")).toBe(false);
    fireEvent.click(boton);
    expect(cargarSpy).toHaveBeenCalledWith(ALUMNO_ID, { anteriores: true });
  });

  it("GIVEN la página anterior ya llegó THEN el chat muestra los mensajes más viejos", () => {
    useChatStore.setState({ conversations: { [ALUMNO_ID]: conversacion(400, true) } });
    const { container } = render(<AthleteChat athleteId={ALUMNO_ID} athleteName="Atleta Prueba" />);
    expect(container.textContent).toContain("Mensaje 400");
    expect(container.textContent).toContain("Mensaje 449");
  });

  it("GIVEN no quedan mensajes más viejos THEN no ofrece «Ver anteriores»", () => {
    useChatStore.setState({ conversations: { [ALUMNO_ID]: conversacion(0, false) } });
    const { queryByTestId, container } = render(<AthleteChat athleteId={ALUMNO_ID} athleteName="Atleta Prueba" />);
    expect(queryByTestId("athlete-chat-ver-anteriores")).toBeNull();
    expect(container.textContent).toContain("Mensaje 0");
  });

  it("GIVEN sin señal THEN «Ver anteriores» queda deshabilitado", () => {
    useOfflineQueueStore.setState({ isOnline: false });
    const { getByTestId } = render(<AthleteChat athleteId={ALUMNO_ID} athleteName="Atleta Prueba" />);
    expect(getByTestId("athlete-chat-ver-anteriores").hasAttribute("disabled")).toBe(true);
  });
});
