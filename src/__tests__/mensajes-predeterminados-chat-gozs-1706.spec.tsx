import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1706: en el chat de Studio el entrenador ve sus mensajes predeterminados, envía uno con un
// toque y puede agregar, cambiar y borrar los suyos.

const mocks = vi.hoisted(() => ({
  cargar: vi.fn(),
  crear: vi.fn(),
  actualizar: vi.fn(),
  borrar: vi.fn(),
}));

vi.mock("@/lib/mensajes-predeterminados", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/mensajes-predeterminados")>();
  return {
    ...real,
    cargarMensajesPredeterminados: mocks.cargar,
    crearMensajePredeterminado: mocks.crear,
    actualizarMensajePredeterminado: mocks.actualizar,
    borrarMensajePredeterminado: mocks.borrar,
  };
});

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
import { useChatStore } from "@/store/use-chat-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { fireEvent, render, type RenderResult } from "@/test-utils/no-demo-literals";
import { MENSAJES_PREDETERMINADOS_INICIALES } from "@/lib/mensajes-predeterminados";
import type { Perfil } from "@/types/database.types";

const ALUMNO_ID = "11111111-1111-4111-8111-111111111706";
const alumno = { id: ALUMNO_ID, nombre_completo: "Atleta Prueba" } as Perfil;

const PROPIOS = [
  { id: "p-1", texto: "¡Buen entrenamiento!", orden: 0 },
  { id: "p-2", texto: "Hoy toca piernas", orden: 1 },
];

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

const chips = (r: RenderResult) =>
  r.queryAllByTestId("chat-predeterminado").map((el) => el.textContent?.trim());

async function montar(): Promise<RenderResult> {
  const r = render(<ChatFab alumno={alumno} isOpen onToggle={vi.fn()} isLiveMode />);
  await flush();
  return r;
}

let enviar: ReturnType<typeof vi.fn>;

beforeEach(() => {
  useChatStore.getState().resetToDefaults();
  useOfflineQueueStore.setState({ isOnline: true });
  enviar = vi.fn();
  useChatStore.setState({ sendMessage: enviar });
  mocks.cargar.mockResolvedValue(PROPIOS.map((m) => ({ ...m })));
  mocks.crear.mockImplementation(async (texto: string, orden: number) => ({ id: "p-nuevo", texto, orden }));
  mocks.actualizar.mockResolvedValue(undefined);
  mocks.borrar.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("GOZS-1706: mensajes predeterminados en el chat de Studio", () => {
  it("GIVEN el chat de Studio THEN muestra los mensajes del entrenador y un toque envía uno al alumno", async () => {
    const r = await montar();
    expect(mocks.cargar).toHaveBeenCalledTimes(1);
    expect(chips(r)).toEqual(["¡Buen entrenamiento!", "Hoy toca piernas"]);

    fireEvent.click(r.getAllByTestId("chat-predeterminado")[1]!);
    expect(enviar).toHaveBeenCalledTimes(1);
    expect(enviar.mock.calls[0]![0]).toMatchObject({ alumnoId: ALUMNO_ID, contenido: "Hoy toca piernas" });
  });

  it("GIVEN la lista WHEN el entrenador agrega uno THEN se guarda y aparece como opción", async () => {
    const r = await montar();
    fireEvent.click(r.getByTestId("chat-predeterminados-editar"));
    await flush();
    fireEvent.change(r.getByTestId("chat-predeterminado-nuevo"), { target: { value: "  Nos vemos el lunes  " } });
    await flush();
    fireEvent.click(r.getByTestId("chat-predeterminado-agregar"));
    await flush();
    expect(mocks.crear).toHaveBeenCalledWith("Nos vemos el lunes", 2);
    fireEvent.click(r.getByTestId("chat-predeterminados-listo"));
    await flush();
    expect(chips(r)).toEqual(["¡Buen entrenamiento!", "Hoy toca piernas", "Nos vemos el lunes"]);
    // Agregar no envía nada al alumno.
    expect(enviar).not.toHaveBeenCalled();
  });

  it("GIVEN un texto vacío THEN no se puede agregar", async () => {
    const r = await montar();
    fireEvent.click(r.getByTestId("chat-predeterminados-editar"));
    await flush();
    fireEvent.change(r.getByTestId("chat-predeterminado-nuevo"), { target: { value: "   " } });
    await flush();
    fireEvent.click(r.getByTestId("chat-predeterminado-agregar"));
    await flush();
    expect(mocks.crear).not.toHaveBeenCalled();
  });

  it("GIVEN la lista WHEN el entrenador cambia uno THEN se guarda el texto nuevo", async () => {
    const r = await montar();
    fireEvent.click(r.getByTestId("chat-predeterminados-editar"));
    await flush();
    fireEvent.change(r.getAllByTestId("chat-predeterminado-input")[1]!, { target: { value: "Hoy toca espalda" } });
    await flush();
    fireEvent.click(r.getByTestId("chat-predeterminado-guardar"));
    await flush();
    expect(mocks.actualizar).toHaveBeenCalledWith("p-2", "Hoy toca espalda");
    fireEvent.click(r.getByTestId("chat-predeterminados-listo"));
    await flush();
    expect(chips(r)).toEqual(["¡Buen entrenamiento!", "Hoy toca espalda"]);
  });

  it("GIVEN la lista WHEN el entrenador borra uno THEN deja de aparecer", async () => {
    const r = await montar();
    fireEvent.click(r.getByTestId("chat-predeterminados-editar"));
    await flush();
    fireEvent.click(r.getAllByTestId("chat-predeterminado-borrar")[0]!);
    await flush();
    // Borrar pregunta antes: con el primer clic todavía no se borró nada.
    expect(mocks.borrar).not.toHaveBeenCalled();
    fireEvent.click(r.getByTestId("chat-predeterminado-confirmar-borrado-confirmar"));
    await flush();
    expect(mocks.borrar).toHaveBeenCalledWith("p-1");
    fireEvent.click(r.getByTestId("chat-predeterminados-listo"));
    await flush();
    expect(chips(r)).toEqual(["Hoy toca piernas"]);
  });

  it("GIVEN que la carga falla THEN avisa el error y no muestra mensajes inventados", async () => {
    mocks.cargar.mockRejectedValueOnce(new Error("sin red"));
    const r = await montar();
    expect(r.getByTestId("chat-predeterminados-error").textContent).toContain(
      "No pudimos cargar tus mensajes predeterminados.",
    );
    expect(chips(r)).toEqual([]);
  });

  it("GIVEN modo demo THEN muestra los 4 iniciales sin pedir nada a la base", async () => {
    const r = render(<ChatFab alumno={alumno} isOpen onToggle={vi.fn()} />);
    await flush();
    expect(mocks.cargar).not.toHaveBeenCalled();
    expect(chips(r)).toEqual([...MENSAJES_PREDETERMINADOS_INICIALES]);
  });
});
