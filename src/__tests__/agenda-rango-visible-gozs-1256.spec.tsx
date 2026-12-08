import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    rpc: async () => ({ data: [], error: null }),
    channel: () => ({ on: () => ({ subscribe: () => ({}) }), subscribe: () => ({}) }),
    removeChannel: () => {},
  },
}));

import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { ClassAgenda } from "@/components/coach/class-agenda";
import { limpiarCacheFeriados } from "@/lib/feriados";
import { useClasesStore } from "@/store/use-clases-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

async function flush(rondas = 6) {
  for (let i = 0; i < rondas; i++) await Promise.resolve();
}

describe("GOZS-1256 · Agenda pide solo el rango visible", () => {
  const cargarAgenda = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    limpiarCacheFeriados();
    cargarAgenda.mockClear();
    useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
    useClasesStore.setState({
      vista: "semana",
      clases: [],
      agendaReservas: [],
      profesoresPorClase: {},
      feedbacksPorReserva: {},
      testAhora: null,
      cargando: false,
      error: null,
      cargarAgenda,
      subscribeToRealtime: () => () => {},
    });
  });

  it("GIVEN la semana 21–27 dic WHEN carga y navega a la siguiente THEN llama cargarAgenda con cada rango [lunes 00:00, lunes siguiente 00:00)", async () => {
    const { getByLabelText, unmount } = render(
      <ClassAgenda isLiveMode testAhora="2026-12-22T12:00:00-03:00" initialClases={[]} initialReservas={[]} />,
    );
    await flush();

    expect(cargarAgenda).toHaveBeenCalledTimes(1);
    expect(cargarAgenda).toHaveBeenLastCalledWith({
      desde: "2026-12-21T03:00:00.000Z",
      hasta: "2026-12-28T03:00:00.000Z",
    });

    fireEvent.click(getByLabelText("Semana siguiente"));
    await flush();

    expect(cargarAgenda).toHaveBeenCalledTimes(2);
    expect(cargarAgenda).toHaveBeenLastCalledWith({
      desde: "2026-12-28T03:00:00.000Z",
      hasta: "2027-01-04T03:00:00.000Z",
    });
    unmount();
  });
});
