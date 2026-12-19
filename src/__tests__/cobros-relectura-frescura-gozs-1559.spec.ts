/**
 * ADR-007 T10a (GOZS-1559) · Volver a Cobros e Inicio sin repetir lecturas.
 *
 * Re-dogfood T08: al volver a Cobros se repetían sus lecturas (cobros, contrataciones, perfiles…) y al
 * volver a Inicio se repetían `vista_alumnos` y `contar_alumnos`. Lo segundo pasaba porque la lectura
 * de Cobros escribía cuotas y contrataciones en los stores como si fueran un cambio del entrenador, y
 * eso daba por viejo el directorio de Inicio.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const red = vi.hoisted(() => {
  const tablas: string[] = [];
  const query = (tabla: string) => {
    tablas.push(tabla);
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "neq", "in", "order", "limit", "range", "gte", "lte", "or", "is", "not"]) chain[m] = () => chain;
    chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok);
    return chain;
  };
  const client = {
    from: vi.fn((tabla: string) => query(tabla)),
    rpc: vi.fn(async () => ({ data: [], error: null })),
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: "00000000-0000-4000-8000-0000000c1559" } }, error: null })) },
  };
  return { tablas, client };
});

vi.mock("@/lib/supabase/perezoso", () => ({
  supabaseSiCargado: () => red.client,
  obtenerSupabase: async () => red.client,
  obtenerClienteNavegador: async () => red.client,
}));
vi.mock("@/lib/supabase/client", () => ({ supabase: red.client }));

import { SECCION_STUDIO_FRESCURA_MS } from "@/lib/frescura";
import { olvidarLecturaCobros, useCobrosStore } from "@/store/use-cobros-store";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { invalidarVistaAlumnos, useVistaAlumnos, vigilarCambiosDeAlumnos } from "@/store/use-vista-alumnos";

beforeEach(() => {
  red.tablas.length = 0;
  olvidarLecturaCobros();
  useCobrosStore.setState(useCobrosStore.getInitialState(), true);
  useCoachStudioStore.setState(useCoachStudioStore.getInitialState(), true);
  invalidarVistaAlumnos();
});

describe("GOZS-1559 · lecturas de Cobros", () => {
  it("TRAMPA · GIVEN Inicio ya leyó su directorio WHEN el coach entra a Cobros y se leen las cuotas THEN el directorio de Inicio sigue fresco (no se relee al volver)", async () => {
    vigilarCambiosDeAlumnos();
    const version = useVistaAlumnos.getState().version;

    await useCobrosStore.getState().cargarCobros({ reusarSiFresco: true });

    expect(red.tablas).toContain("cobros");
    expect(useVistaAlumnos.getState().version).toBe(version);
  });

  it("GIVEN un registro de pago (cambio del entrenador) THEN el directorio sí se da por viejo", () => {
    vigilarCambiosDeAlumnos();
    const version = useVistaAlumnos.getState().version;
    useCobrosStore.setState({ cobros: [{ id: "c-nuevo" } as never] });
    expect(useVistaAlumnos.getState().version).toBe(version + 1);
  });

  it("GIVEN Cobros leído hace instantes WHEN el coach vuelve a Cobros THEN no se releen cuotas, contrataciones ni perfiles", async () => {
    await useCobrosStore.getState().cargarCobros({ reusarSiFresco: true });
    red.tablas.length = 0;

    await useCobrosStore.getState().cargarCobros({ reusarSiFresco: true });

    expect(red.tablas).toEqual([]);
    expect(useCobrosStore.getState().cargando).toBe(false);
  });

  it("GIVEN la ventana de frescura venció WHEN el coach vuelve a Cobros THEN se vuelve a leer", async () => {
    await useCobrosStore.getState().cargarCobros({ reusarSiFresco: true });
    red.tablas.length = 0;
    const ahora = Date.now();
    const reloj = vi.spyOn(Date, "now").mockReturnValue(ahora + SECCION_STUDIO_FRESCURA_MS + 1);
    try {
      await useCobrosStore.getState().cargarCobros({ reusarSiFresco: true });
    } finally {
      reloj.mockRestore();
    }
    expect(red.tablas).toContain("cobros");
  });

  it("GIVEN un reintento explícito (sin reusarSiFresco) THEN se lee aunque la lectura sea fresca", async () => {
    await useCobrosStore.getState().cargarCobros({ reusarSiFresco: true });
    red.tablas.length = 0;
    await useCobrosStore.getState().cargarCobros();
    expect(red.tablas).toContain("cobros");
  });
});
