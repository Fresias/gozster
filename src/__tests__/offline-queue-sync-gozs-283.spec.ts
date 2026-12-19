import { beforeEach, describe, expect, it, vi } from "vitest";

const upserts: { table: string; row: Record<string, unknown> }[] = [];
let fail = false;
let failCode: string | undefined;
let authUserId: string | null = "u-auth";

vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: authUserId ? { id: authUserId } : null } }) },
    from: (table: string) => ({
      // GOZS-884: acepta fila o lote (array); cada fila queda registrada por separado.
      upsert: async (rowOrRows: Record<string, unknown> | Record<string, unknown>[]) => {
        if (fail) return { error: { message: "rls", code: failCode } };
        for (const row of [rowOrRows].flat()) upserts.push({ table, row });
        return { error: null };
      },
    }),
  },
}));

import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { olvidarIdentidadAlumno } from "@/lib/identidad-alumno";

const setEvent = (id: string, n: number) => ({
  id,
  action: "WORKOUT_SET_COMPLETED",
  payload: {
    sessionId: "s1",
    alumnoId: "a1",
    diaId: "d1",
    ejercicioId: "e1",
    setNumber: n,
    pesoKg: 50,
    reps: 8,
    rpe: 8,
  },
});

describe("GOZS-283 · flushQueue envía las series a Supabase", () => {
  beforeEach(() => {
    upserts.length = 0;
    fail = false;
    failCode = undefined;
    authUserId = "u-auth";
    useOfflineQueueStore.setState({ pendingEvents: [], syncError: null });
  });

  it("inserta sesión y serie y vacía solo lo confirmado", async () => {
    useOfflineQueueStore.getState().enqueueEvent(setEvent("x1", 1));
    await useOfflineQueueStore.getState().flushQueue();
    expect(upserts.map((u) => u.table)).toEqual(["registro_sesiones", "registro_series"]);
    expect(upserts[1]!.row).toMatchObject({ sesion_id: "s1", ejercicio_id: "e1", numero_serie: 1, completada: true });
    expect(useOfflineQueueStore.getState().pendingEvents).toHaveLength(0);
  });

  it("ante fallo de red/RLS los eventos permanecen y se reintentan", async () => {
    useOfflineQueueStore.getState().enqueueEvent(setEvent("x1", 1));
    useOfflineQueueStore.getState().enqueueEvent(setEvent("x2", 2));
    fail = true;
    await useOfflineQueueStore.getState().flushQueue();
    expect(useOfflineQueueStore.getState().pendingEvents).toHaveLength(2);
    fail = false;
    await useOfflineQueueStore.getState().flushQueue();
    expect(useOfflineQueueStore.getState().pendingEvents).toHaveLength(0);
    // Idempotencia: la serie se envía con onConflict, no con insert.
    expect(upserts.filter((u) => u.table === "registro_series")).toHaveLength(2);
  });

  it.each(["23514", "42501"])("un rechazo permanente (%s) se descarta y no bloquea la cola", async (code) => {
    useOfflineQueueStore.getState().enqueueEvent(setEvent("x1", 1));
    fail = true;
    failCode = code;
    await useOfflineQueueStore.getState().flushQueue();
    expect(useOfflineQueueStore.getState().pendingEvents).toHaveLength(0);
    expect(useOfflineQueueStore.getState().syncError).not.toBeNull();
  });

  it("un evento sin alumnoId se atribuye al usuario autenticado, no se descarta", async () => {
    const sinAlumno = setEvent("x1", 1);
    delete (sinAlumno.payload as Record<string, unknown>).alumnoId;
    useOfflineQueueStore.getState().enqueueEvent(sinAlumno);
    useOfflineQueueStore.getState().enqueueEvent(setEvent("x2", 2));
    await useOfflineQueueStore.getState().flushQueue();
    expect(useOfflineQueueStore.getState().pendingEvents).toHaveLength(0);
    expect(upserts.filter((u) => u.table === "registro_series")).toHaveLength(2);
    expect(upserts.find((u) => u.table === "registro_sesiones")?.row.alumno_id).toBe("u-auth");
  });

  it("un evento sin alumnoId y sin sesión de auth queda en cola para reintentar", async () => {
    authUserId = null;
    // GOZS-1651: la cola usa la identidad publicada en la carga; sin sesión no hay ninguna publicada.
    olvidarIdentidadAlumno();
    const sinAlumno = setEvent("y1", 1);
    delete (sinAlumno.payload as Record<string, unknown>).alumnoId;
    useOfflineQueueStore.getState().enqueueEvent(sinAlumno);
    await useOfflineQueueStore.getState().flushQueue();
    expect(useOfflineQueueStore.getState().pendingEvents).toHaveLength(1);
    expect(upserts).toHaveLength(0);
    useOfflineQueueStore.getState().clearQueue();
  });
});
