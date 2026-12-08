import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio",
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
    (sel?: (s: any) => unknown) => (sel ? sel(mod.useOfflineQueueStore.getState()) : mod.useOfflineQueueStore.getState()),
    mod.useOfflineQueueStore,
  );
  return { ...mod, useOfflineQueueStore: hook };
});

vi.mock("@/store/use-coach-studio", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-coach-studio")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) => (sel ? sel(mod.useCoachStudioStore.getState()) : mod.useCoachStudioStore.getState()),
    mod.useCoachStudioStore,
  );
  return { ...mod, useCoachStudioStore: hook };
});

import { ChatFab } from "@/components/coach/chat-fab";
import { useChatStore, type ChatConversation } from "@/store/use-chat-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import type { Perfil } from "@/types/database.types";

const ALUMNO_ID = "11111111-1111-4111-8111-111111111256";
const CONV_ID = "33333333-3333-4333-8333-333333333256";

function conversacion(hayMasMensajes: boolean): ChatConversation {
  return {
    id: CONV_ID,
    alumno_id: ALUMNO_ID,
    alumno_nombre: "Atleta Prueba",
    created_at: "2026-11-27T10:00:00.000Z",
    updated_at: "2026-11-27T10:00:00.000Z",
    unreadCount: 0,
    hayMasMensajes,
    mensajes: [
      {
        id: "m-1",
        conversacion_id: CONV_ID,
        remitente_id: ALUMNO_ID,
        remitente_nombre: "Atleta Prueba",
        remitente_rol: "ALUMNO",
        contenido: "Hola",
        leido: true,
        created_at: "2026-11-27T10:00:00.000Z",
        hora: "10:00",
        es_staff: false,
        estado_envio: "enviado",
      },
    ],
  };
}

const alumno = { id: ALUMNO_ID, nombre_completo: "Atleta Prueba" } as Perfil;

beforeEach(() => {
  useChatStore.getState().resetToDefaults();
  useOfflineQueueStore.setState({ isOnline: true });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GOZS-1256: «Ver anteriores» en el chat del Studio", () => {
  it("GIVEN hayMasMensajes WHEN toca «Ver anteriores» THEN pide la página anterior de esa conversación", () => {
    const cargar = vi.fn().mockResolvedValue(undefined);
    useChatStore.setState({
      conversations: { [ALUMNO_ID]: conversacion(true) },
      cargarMensajesConversacion: cargar,
    });
    const { getByTestId } = render(<ChatFab alumno={alumno} isOpen onToggle={vi.fn()} isLiveMode />);
    fireEvent.click(getByTestId("coach-chat-ver-anteriores"));
    expect(cargar).toHaveBeenCalledWith(ALUMNO_ID, { anteriores: true });
  });

  it("GIVEN que no hay más mensajes THEN no muestra el botón", () => {
    useChatStore.setState({ conversations: { [ALUMNO_ID]: conversacion(false) } });
    const { queryByTestId } = render(<ChatFab alumno={alumno} isOpen onToggle={vi.fn()} isLiveMode />);
    expect(queryByTestId("coach-chat-ver-anteriores")).toBeNull();
  });
});
