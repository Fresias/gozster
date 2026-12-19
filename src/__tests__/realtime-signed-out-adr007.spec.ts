/**
 * ADR-007 T07 (GOZS-1545, QA ronda 1): con `/studio` montado, si la sesión se cierra (SIGNED_OUT
 * en esta u otra pestaña) antes del idle, los canales Realtime de chat y clases no llegan a abrirse.
 * Recorre el camino real: el cliente diferido (`obtenerSupabase`) registra la vigilancia de Auth al
 * cargarse y `subscribeToRealtime` de los stores programa el canal en idle.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const red = vi.hoisted(() => {
  const estado = { canales: [] as string[], alCambiarAuth: [] as Array<(evento: string) => void> };
  const cliente = {
    auth: {
      onAuthStateChange: (cb: (evento: string) => void) => {
        estado.alCambiarAuth.push(cb);
        return { data: { subscription: { unsubscribe() {} } } };
      },
    },
    channel: (nombre: string) => {
      estado.canales.push(nombre);
      const ch: Record<string, unknown> = {};
      ch.on = () => ch;
      ch.subscribe = () => ch;
      return ch;
    },
    removeChannel: () => Promise.resolve(),
  };
  return { estado, cliente };
});

vi.mock("@/lib/supabase/client", () => ({ supabase: red.cliente }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => red.cliente }));

import {
  correrIdlePendientes,
  desinstalarIdleManual,
  instalarIdleManual,
  precargarSupabaseDiferido,
} from "@/__tests__/helpers/supabase-diferido";
import { useChatStore } from "@/store/use-chat-store";
import { useClasesStore } from "@/store/use-clases-store";

beforeEach(async () => {
  await precargarSupabaseDiferido(); // como en /studio: sync_studio ya trajo el SDK
  instalarIdleManual();
  red.estado.canales.length = 0;
});

afterEach(() => desinstalarIdleManual());

describe("GOZS-1545 · Realtime y SIGNED_OUT con /studio montado", () => {
  it("GIVEN chat y clases programados WHEN llega SIGNED_OUT antes del idle THEN no se abre ningún canal", async () => {
    const offChat = useChatStore.getState().subscribeToRealtime();
    const offClases = useClasesStore.getState().subscribeToRealtime();
    expect(red.estado.alCambiarAuth.length).toBeGreaterThan(0);

    red.estado.alCambiarAuth.forEach((cb) => cb("SIGNED_OUT"));
    await correrIdlePendientes();

    expect(red.estado.canales).toEqual([]);
    offChat();
    offClases();
  });

  it("GIVEN la sesión sigue WHEN llega el idle THEN chat y clases abren su canal (control)", async () => {
    const offChat = useChatStore.getState().subscribeToRealtime();
    const offClases = useClasesStore.getState().subscribeToRealtime();
    await correrIdlePendientes();
    expect(red.estado.canales).toEqual(
      expect.arrayContaining(["chat-mensajes-studio", expect.stringMatching(/^clases-reservas-global-\d+$/)]),
    );
    offChat();
    offClases();
  });
});
