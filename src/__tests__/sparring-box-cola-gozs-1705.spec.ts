import { beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1705: un sparring guardado sin señal se reenvía al volver la conexión. El envío vive en
// `src/lib/sparring-cola.ts` y la cola lo carga con `import()` para no sumar al JS inicial de Studio.

const ALUMNO = "00000000-0000-4000-8000-000000170511";
const RESERVA = "00000000-0000-4000-8000-000000170531";

const m = vi.hoisted(() => ({ upsert: vi.fn() }));

vi.mock("@/lib/supabase/perezoso", () => {
  const client = { from: () => ({ upsert: m.upsert }), auth: {} };
  return { supabaseSiCargado: () => client, obtenerSupabase: async () => client };
});

import { useOfflineQueueStore } from "@/store/use-offline-queue";

const evento = (payload: Record<string, unknown>) => ({ id: `sparring-${RESERVA}`, action: "SPARRING_BOX", payload });
const valido = { reservaId: RESERVA, alumnoId: ALUMNO, fecha: "2026-12-20T21:00:00.000Z", rounds: 6, sensacion: 4 };

beforeEach(() => {
  m.upsert.mockReset().mockResolvedValue({ error: null });
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
});

describe("GOZS-1705 cola offline: SPARRING_BOX", () => {
  it("GIVEN un sparring en cola WHEN vuelve la señal THEN hace upsert por reserva y lo saca de la cola", async () => {
    useOfflineQueueStore.getState().enqueueEvent(evento(valido));
    await useOfflineQueueStore.getState().flushQueue();

    expect(m.upsert).toHaveBeenCalledWith(
      { reserva_id: RESERVA, alumno_id: ALUMNO, fecha: valido.fecha, rounds: 6, sensacion: 4 },
      { onConflict: "reserva_id" },
    );
    expect(useOfflineQueueStore.getState().pendingEvents).toHaveLength(0);
  });

  it("GIVEN un error de red THEN el sparring queda en cola para reintentar", async () => {
    m.upsert.mockResolvedValue({ error: { message: "Failed to fetch" } });
    useOfflineQueueStore.getState().enqueueEvent(evento(valido));
    await useOfflineQueueStore.getState().flushQueue();
    expect(useOfflineQueueStore.getState().pendingEvents.map((e) => e.action)).toEqual(["SPARRING_BOX"]);
  });

  it("GIVEN un payload inválido (sensación 6) THEN no lo envía y no bloquea la cola", async () => {
    useOfflineQueueStore.getState().enqueueEvent(evento({ ...valido, sensacion: 6 }));
    await useOfflineQueueStore.getState().flushQueue();
    expect(m.upsert).not.toHaveBeenCalled();
    expect(useOfflineQueueStore.getState().pendingEvents).toHaveLength(0);
  });
});
