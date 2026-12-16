import { beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1374 (QA ronda 1, nivel 4): la baja/reactivación manda solo `estado_cuenta`; la membresía
// y la fecha las decide el trigger y se toman de la fila devuelta. Si el cliente mandara
// `estado_membresia` explícito, un alumno INACTIVA volvería ACTIVA al reactivarse.

const updates: Array<Record<string, unknown>> = [];
let filaServidor: Record<string, unknown> = {};

vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    from: () => ({
      update: (payload: Record<string, unknown>) => {
        updates.push(payload);
        return {
          eq: () => ({ select: async () => ({ data: [filaServidor], error: null }) }),
        };
      },
    }),
  },
}));

import { useCoachStudioStore } from "@/store/use-coach-studio";
import { MOCK_ALUMNOS } from "@/__tests__/fixtures/coach-mock-data";
import type { Perfil } from "@/types/database.types";

const ID = "13740000-0000-4000-8000-0000000000aa";

function alumno(extra: Partial<Perfil>): Perfil {
  return {
    ...MOCK_ALUMNOS[0]!,
    id: ID,
    nombre_completo: "Juan Pérez",
    estado_cuenta: "ACTIVO",
    estado_membresia: "INACTIVA",
    fecha_baja: null,
    ...extra,
  } as Perfil;
}

describe("GOZS-1374 · cambiarEstadoCuentaAlumno", () => {
  beforeEach(() => {
    updates.length = 0;
    useCoachStudioStore.setState({ alumnos: [alumno({})], toast: null });
  });

  it("dar de baja manda solo estado_cuenta y adopta membresía y fecha de la fila devuelta", async () => {
    filaServidor = { estado_cuenta: "BAJA_ADMINISTRATIVA", estado_membresia: "INACTIVA", fecha_baja: "2026-12-12T10:00:00Z" };
    const r = await useCoachStudioStore.getState().cambiarEstadoCuentaAlumno(ID, "BAJA_ADMINISTRATIVA");
    expect(r).toEqual({ ok: true });
    expect(updates).toEqual([{ estado_cuenta: "BAJA_ADMINISTRATIVA" }]);
    expect(useCoachStudioStore.getState().alumnos[0]).toMatchObject(filaServidor);
  });

  it("reactivar a un alumno INACTIVA no lo vuelve ACTIVA: manda solo estado_cuenta", async () => {
    useCoachStudioStore.setState({
      alumnos: [alumno({ estado_cuenta: "BAJA_ADMINISTRATIVA", fecha_baja: "2026-12-12T10:00:00Z" })],
    });
    filaServidor = { estado_cuenta: "ACTIVO", estado_membresia: "INACTIVA", fecha_baja: null };
    await useCoachStudioStore.getState().cambiarEstadoCuentaAlumno(ID, "ACTIVO");
    expect(updates).toEqual([{ estado_cuenta: "ACTIVO" }]);
    expect(useCoachStudioStore.getState().alumnos[0]).toMatchObject({
      estado_cuenta: "ACTIVO",
      estado_membresia: "INACTIVA",
      fecha_baja: null,
    });
  });
});
