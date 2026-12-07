import { beforeEach, describe, expect, it, vi } from "vitest";

const rpcMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    rpc: (...args: unknown[]) => rpcMock(...args),
  },
}));

import { cargarFeriados, feriadosDemo, limpiarCacheFeriados } from "@/lib/feriados";

describe("feriadosDemo (GOZS-248)", () => {
  it("GIVEN feriados 2026 WHEN se indexan por dia THEN 25 de mayo existe y no habilita clases", () => {
    const f = feriadosDemo();
    expect(f["2026-05-25"]).toEqual({ nombre: "Día de la Revolución de Mayo", hay_clases: false });
    expect(f["2026-05-26"]).toBeUndefined();
    expect(Object.keys(f)).toHaveLength(19);
  });
});

describe("cargarFeriados — caché por año y deduplicación (GOZS-1247)", () => {
  beforeEach(() => {
    limpiarCacheFeriados();
    rpcMock.mockReset();
  });

  it("cachea por año y hace como máximo 1 llamada RPC por año consultado", async () => {
    rpcMock.mockResolvedValue({
      data: [{ fecha: "2026-12-08", nombre: "Inmaculada Concepción de María", hay_clases: false }],
      error: null,
    });

    const primero = await cargarFeriados(2026);
    const segundo = await cargarFeriados(2026);

    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).toHaveBeenCalledWith("feriados_en_rango", {
      p_desde: "2026-01-01",
      p_hasta: "2026-12-31",
    });
    expect(primero).toEqual({
      "2026-12-08": { nombre: "Inmaculada Concepción de María", hay_clases: false },
    });
    expect(segundo).toBe(primero);
  });

  it("deduplica solicitudes concurrentes en vuelo para el mismo año (StrictMode / doble montaje)", async () => {
    let resolver!: (v: unknown) => void;
    rpcMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolver = resolve;
        }),
    );

    const p1 = cargarFeriados(2027);
    const p2 = cargarFeriados(2027);

    expect(rpcMock).toHaveBeenCalledTimes(1);
    resolver({
      data: [{ fecha: "2027-01-01", nombre: "Año Nuevo", hay_clases: false }],
      error: null,
    });

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual({ "2027-01-01": { nombre: "Año Nuevo", hay_clases: false } });
    expect(r2).toBe(r1);
    expect(rpcMock).toHaveBeenCalledTimes(1);
  });

  it("no envenena el caché cuando hay error o respuesta no-array y permite reintento posterior", async () => {
    rpcMock
      .mockResolvedValueOnce({ data: null, error: { message: "db error" } })
      .mockResolvedValueOnce({ data: {}, error: null })
      .mockResolvedValueOnce({
        data: [{ fecha: "2026-05-25", nombre: "Revolución de Mayo", hay_clases: false }],
        error: null,
      });

    expect(await cargarFeriados(2026)).toEqual({});
    expect(await cargarFeriados(2026)).toEqual({});
    const ok = await cargarFeriados(2026);
    expect(ok).toEqual({ "2026-05-25": { nombre: "Revolución de Mayo", hay_clases: false } });
    expect(await cargarFeriados(2026)).toBe(ok);
    expect(rpcMock).toHaveBeenCalledTimes(3);
  });

  it("cachea una respuesta válida vacía ([]) para evitar llamadas repetidas en años sin feriados cargados", async () => {
    rpcMock.mockResolvedValue({ data: [], error: null });

    expect(await cargarFeriados(2028)).toEqual({});
    expect(await cargarFeriados(2028)).toEqual({});
    expect(rpcMock).toHaveBeenCalledTimes(1);
  });
});
