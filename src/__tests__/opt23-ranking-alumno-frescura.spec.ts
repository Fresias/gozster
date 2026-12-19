import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// OPT-23 (23.4 paso 1 y 23.5, GOZS-1661): el ranking de Funcional del alumno no se repite dentro de 60 s
// (salvo reintento o marca propia enviada) y la cola de marcas se envía por par (alumno, ejercicio), en
// orden dentro del par y hasta 4 pares a la vez.

const rpc = vi.fn();
vi.mock("@/lib/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import { RANKING_ALUMNO_FRESCURA_MS, useRankingStore, type MarcaPendiente } from "@/store/use-ranking-store";

const A = "11111111-1111-4111-8111-111111111111";
const ej = (n: number) => `22222222-2222-4222-8222-${String(n).padStart(12, "0")}`;
const marca = (n: number, extra: Partial<MarcaPendiente> = {}): MarcaPendiente => ({
  alumno_id: A,
  ejercicio_id: ej(n),
  peso_kg: 50 + n,
  reps: 5,
  fecha: "2026-12-19",
  ...extra,
});
const llamadasRanking = () => rpc.mock.calls.filter(([fn]) => fn === "obtener_ranking_funcional_alumno").length;

beforeEach(() => {
  rpc.mockReset();
  Object.defineProperty(globalThis, "navigator", { value: { onLine: true }, configurable: true });
  useRankingStore.setState({ rankingAlumno: [], rankingAlumnoFecha: null, rankingAlumnoError: null, pendientesMarcas: [], aviso: null, error: null });
});
afterEach(() => vi.useRealTimers());

describe("23.4 · Progreso no repite el ranking dentro de la ventana", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-19T12:00:00Z"));
    rpc.mockImplementation(async (fn: string) =>
      fn === "obtener_ranking_funcional_alumno" ? { data: [], error: null } : { data: null, error: null },
    );
  });

  it("GIVEN cargó el ranking hace 10 s WHEN vuelve a entrar THEN no se llama obtener_ranking_funcional_alumno", async () => {
    await useRankingStore.getState().cargarRankingAlumno();
    vi.setSystemTime(new Date(Date.now() + 10_000));
    await useRankingStore.getState().cargarRankingAlumno();
    expect(llamadasRanking()).toBe(1);
  });

  it("GIVEN pasó la ventana de 60 s THEN vuelve a pedir", async () => {
    await useRankingStore.getState().cargarRankingAlumno();
    vi.setSystemTime(new Date(Date.now() + RANKING_ALUMNO_FRESCURA_MS));
    await useRankingStore.getState().cargarRankingAlumno();
    expect(llamadasRanking()).toBe(2);
  });

  it("GIVEN dentro de la ventana WHEN se reintenta (forzar) THEN vuelve a pedir", async () => {
    await useRankingStore.getState().cargarRankingAlumno();
    await useRankingStore.getState().cargarRankingAlumno({ forzar: true });
    expect(llamadasRanking()).toBe(2);
  });

  it("GIVEN dentro de la ventana WHEN registra una marca propia THEN sí se vuelve a pedir", async () => {
    await useRankingStore.getState().cargarRankingAlumno();
    await useRankingStore.getState().registrarMarcaRanking({
      alumno_id: A, ejercicio_id: ej(1), peso_kg: 60, reps: 5, actividad: "FUNCIONAL",
    } as Parameters<ReturnType<typeof useRankingStore.getState>["registrarMarcaRanking"]>[0]);
    await useRankingStore.getState().cargarRankingAlumno();
    expect(llamadasRanking()).toBe(2);
  });

  it("GIVEN la cola envió marcas al reconectar WHEN Progreso recarga THEN pide el ranking aunque esté en la ventana", async () => {
    await useRankingStore.getState().cargarRankingAlumno();
    useRankingStore.setState({ pendientesMarcas: [marca(1)] });
    await useRankingStore.getState().sincronizarMarcasPendientes();
    await useRankingStore.getState().cargarRankingAlumno();
    expect(llamadasRanking()).toBe(2);
  });

  it("GIVEN la carga falló THEN no queda fresca y la siguiente visita vuelve a pedir", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "caída" } });
    await useRankingStore.getState().cargarRankingAlumno();
    await useRankingStore.getState().cargarRankingAlumno();
    expect(llamadasRanking()).toBe(2);
  });
});

describe("23.5 · marcas pendientes por par y en paralelo", () => {
  it("GIVEN 6 marcas de 6 ejercicios WHEN sincroniza THEN van en 2 tandas (máx. 4 a la vez) y la cola queda vacía", async () => {
    // Cada envío queda en vuelo hasta que el test lo suelta: así se cuentan las tandas.
    let enVuelo: Array<() => void> = [];
    rpc.mockImplementation(
      () => new Promise((ok) => enVuelo.push(() => ok({ data: "ok", error: null }))),
    );
    const vaciarMicrotareas = async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve();
    };
    const soltarTanda = async () => {
      const tanda = enVuelo;
      enVuelo = [];
      tanda.forEach((soltar) => soltar());
      await vaciarMicrotareas();
    };
    useRankingStore.setState({ pendientesMarcas: [1, 2, 3, 4, 5, 6].map((n) => marca(n)) });
    const sync = useRankingStore.getState().sincronizarMarcasPendientes();
    await vaciarMicrotareas();
    expect(enVuelo).toHaveLength(4); // primera tanda
    await soltarTanda();
    expect(rpc).toHaveBeenCalledTimes(6);
    expect(enVuelo).toHaveLength(2); // segunda tanda
    await soltarTanda();
    await sync;
    expect(enVuelo).toHaveLength(0);
    expect(useRankingStore.getState().pendientesMarcas).toHaveLength(0);
  });

  it("GIVEN dos marcas del mismo ejercicio THEN se envían en orden, la segunda después de la primera", async () => {
    const orden: string[] = [];
    rpc.mockImplementation(async (_fn: string, args: { p_peso_kg: number }) => {
      orden.push(`inicio:${args.p_peso_kg}`);
      await Promise.resolve();
      orden.push(`fin:${args.p_peso_kg}`);
      return { data: "ok", error: null };
    });
    useRankingStore.setState({ pendientesMarcas: [marca(1, { peso_kg: 70 }), marca(1, { peso_kg: 80 })] });
    await useRankingStore.getState().sincronizarMarcasPendientes();
    expect(orden).toEqual(["inicio:70", "fin:70", "inicio:80", "fin:80"]);
  });

  it("GIVEN una marca falla THEN ella y las siguientes de su par quedan en la cola en orden; las de otros pares se envían", async () => {
    rpc.mockImplementation(async (_fn: string, args: { p_peso_kg: number }) =>
      args.p_peso_kg === 70 ? { data: null, error: { message: "boom", code: "57014" } } : { data: "ok", error: null },
    );
    const falla = marca(1, { peso_kg: 70 });
    const siguienteDelPar = marca(1, { peso_kg: 80 });
    const otra = marca(2);
    useRankingStore.setState({ pendientesMarcas: [falla, siguienteDelPar, otra] });
    await useRankingStore.getState().sincronizarMarcasPendientes();
    expect(useRankingStore.getState().pendientesMarcas).toEqual([falla, siguienteDelPar]);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls.map(([, a]) => (a as { p_peso_kg: number }).p_peso_kg).sort()).toEqual([52, 70]);
  });
});
