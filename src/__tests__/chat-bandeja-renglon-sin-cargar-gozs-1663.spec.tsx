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
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { render } from "@/test-utils/no-demo-literals";
import type { Perfil } from "@/types/database.types";

const CON_CONV = "11111111-1111-4111-8111-111111111663";
const SIN_CARGAR = "11111111-1111-4111-8111-111111112663";

function perfil(id: string, nombre: string): Perfil {
  return {
    id,
    nombre_completo: nombre,
    rol: "ALUMNO",
    estado_membresia: "ACTIVA",
    email: `${id.slice(0, 8)}@gym.test`,
    profesor_asignado_id: null,
    fecha_baja: null,
    created_at: "2026-12-01T00:00:00.000Z",
    updated_at: "2026-12-01T00:00:00.000Z",
  } as Perfil;
}

/** Conversación que bajó en la bandeja y no tiene ningún mensaje. */
function conversacionVacia(alumnoId: string): ChatConversation {
  return {
    id: "33333333-3333-4333-8333-333333331663",
    alumno_id: alumnoId,
    alumno_nombre: "Ana Cargada",
    created_at: "2026-12-01T00:00:00.000Z",
    updated_at: "2026-12-01T00:00:00.000Z",
    mensajes: [],
    unreadCount: 0,
    estado: "ABIERTA",
    mensajesCargados: false,
    hayMasMensajes: true,
    cursorAnteriores: null,
    noLeidosSinCargar: 0,
  };
}

function renderBandeja() {
  return render(<ChatFab alumno={null} isOpen onToggle={vi.fn()} isLiveMode />);
}

beforeEach(() => {
  useChatStore.getState().resetToDefaults();
  useChatStore.setState({
    conversations: { [CON_CONV]: conversacionVacia(CON_CONV) },
    versionBandeja: "v1",
    siguienteBandeja: null,
    loadStaffCoaches: vi.fn().mockResolvedValue(undefined),
  });
  useOfflineQueueStore.setState({ isOnline: true });
  useCoachStudioStore.setState({
    alumnos: [perfil(CON_CONV, "Ana Cargada"), perfil(SIN_CARGAR, "Bruno Pendiente")],
    asegurarAlumnosDirectorio: vi.fn().mockResolvedValue(undefined),
  } as never);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GOZS-1663: renglón de la bandeja hasta que baja la conversación", () => {
  it("GIVEN páginas de la bandeja sin bajar WHEN se renderiza THEN el alumno sin conversación cargada queda con el renglón vacío", () => {
    useChatStore.setState({ siguienteBandeja: { created_at: "2026-12-01T00:00:00.000Z", id: "x" } as never });
    const { getByTestId } = renderBandeja();
    const detalle = getByTestId(`chat-inbox-detail-${SIN_CARGAR}`);
    expect(detalle.textContent?.trim()).toBe("");
    expect(getByTestId(`chat-inbox-item-${SIN_CARGAR}`).textContent).not.toContain("Sin mensajes previos");
    // La conversación que sí bajó, sin mensajes, conserva el texto.
    expect(getByTestId(`chat-inbox-detail-${CON_CONV}`).textContent).toBe("Sin mensajes previos");
  });

  it("GIVEN la bandeja todavía sin primera respuesta WHEN se renderiza THEN tampoco dice «Sin mensajes previos»", () => {
    useChatStore.setState({ versionBandeja: null });
    const { getByTestId } = renderBandeja();
    expect(getByTestId(`chat-inbox-detail-${SIN_CARGAR}`).textContent?.trim()).toBe("");
  });

  it("GIVEN la bandeja completa WHEN un alumno no tiene conversación THEN dice «Sin mensajes previos»", () => {
    const { getByTestId } = renderBandeja();
    expect(getByTestId(`chat-inbox-detail-${SIN_CARGAR}`).textContent).toBe("Sin mensajes previos");
    expect(getByTestId(`chat-inbox-detail-${CON_CONV}`).textContent).toBe("Sin mensajes previos");
  });
});
