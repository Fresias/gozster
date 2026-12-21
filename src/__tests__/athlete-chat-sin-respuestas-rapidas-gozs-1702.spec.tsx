import * as React from "react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1702: el chat de Athlete ya no ofrece respuestas rápidas; el atleta escribe su mensaje.
// (En Studio, el entrenador tendrá mensajes predeterminados en otro issue: GOZS-1706.)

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
import { useChatStore, type ChatConversation } from "@/store/use-chat-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { fireEvent, render } from "@/test-utils/no-demo-literals";

const ALUMNO_ID = "11111111-1111-4111-8111-111111111702";
const CONV_ID = "33333333-3333-4333-8333-333333331702";

const conversacionVacia = (): ChatConversation => ({
  id: CONV_ID,
  alumno_id: ALUMNO_ID,
  alumno_nombre: "Atleta Prueba",
  created_at: "2026-12-01T00:00:00.000Z",
  updated_at: "2026-12-21T10:00:00.000Z",
  unreadCount: 0,
  mensajes: [],
  mensajesCargados: true,
  hayMasMensajes: false,
  cursorAnteriores: null,
  noLeidosSinCargar: 0,
});

const montados: (() => void)[] = [];

beforeEach(() => {
  useOfflineQueueStore.setState({ isOnline: false });
  useChatStore.setState({
    isAthleteChatOpen: true,
    chatSyncError: null,
    conversations: { [ALUMNO_ID]: conversacionVacia() },
  });
});

afterEach(() => {
  while (montados.length) montados.pop()!();
  vi.restoreAllMocks();
});

describe("GOZS-1702 · Athlete: chat sin respuestas rápidas", () => {
  it("GIVEN el chat de Athlete abierto THEN no muestra respuestas rápidas, solo el campo para escribir y Enviar", () => {
    const r = render(<AthleteChat athleteId={ALUMNO_ID} athleteName="Atleta Prueba" />);
    montados.push(r.unmount);
    const texto = r.container.textContent ?? "";

    expect(texto).not.toContain("Respuestas rápidas");
    for (const rapida of ["¿Puedo subir 5 kg en esta serie?", "¿Cuánto descanso mantengo?", "Me molesta la rodilla"]) {
      expect(texto).not.toContain(rapida);
    }
    expect(r.container.querySelector(".a-quick")).toBeNull();

    // Los botones que quedan son los del chat (cerrar, avisos, Enviar): ninguno envía un texto armado.
    const form = r.container.querySelector("form.a-chatf");
    expect(form?.querySelector("input#chatIn")).not.toBeNull();
    expect(form?.querySelector('button[type="submit"]')?.textContent).toBe("Enviar");
  });

  it("GIVEN el atleta escribe WHEN pulsa Enviar THEN el mensaje escrito llega a la conversación", () => {
    const sendSpy = vi.fn();
    useChatStore.setState({ sendMessage: sendSpy as never });
    const r = render(<AthleteChat athleteId={ALUMNO_ID} athleteName="Atleta Prueba" />);
    montados.push(r.unmount);

    act(() => {
      fireEvent.change(r.container.querySelector("input#chatIn") as HTMLElement, {
        target: { value: "  Terminé la serie  " },
      });
    });
    // El render de test no implementa submit nativo: se dispara el onSubmit del form como lo haría Enviar.
    const form = r.container.querySelector("form.a-chatf") as unknown as {
      __reactProps?: { onSubmit?: (e: { preventDefault: () => void }) => void };
    };
    act(() => {
      form.__reactProps!.onSubmit!({ preventDefault: () => {} });
    });

    expect(sendSpy).toHaveBeenCalledTimes(1);
    expect(sendSpy.mock.calls[0]![0]).toMatchObject({ alumnoId: ALUMNO_ID, contenido: "Terminé la serie" });
  });
});
