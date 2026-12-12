import { beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1408 · Ranking Funcional: el navegador no pregunta dos veces a Auth y las marcas de la clase
// salen en un solo viaje a v_prs cuando los inscriptos ya están en pantalla (antes: reservas → v_prs).

const CLASE = "00000000-0000-4000-8000-0000000c1408";
const EJERCICIO = "00000000-0000-4000-8000-0000000e1408";
const ANA = "00000000-0000-4000-8000-0000000a1408";
const BETO = "00000000-0000-4000-8000-0000000b1408";

type Consulta = { tabla: string; filtros: Array<[string, unknown, unknown]> };

const m = vi.hoisted(() => ({
  consultas: [] as Consulta[],
  getUser: null as any,
  datos: {} as Record<string, unknown[]>,
}));

function crearCliente() {
  m.getUser = vi.fn(async () => ({ data: { user: { id: "coach-1408" } }, error: null }));
  return {
    auth: { getUser: m.getUser, onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe() {} } } })) },
    from(tabla: string) {
      const c: Consulta = { tabla, filtros: [] };
      m.consultas.push(c);
      const b: any = {
        select: () => b,
        then: (ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) =>
          Promise.resolve({ data: m.datos[tabla] ?? [], error: null }).then(ok, ko),
      };
      for (const op of ["eq", "in", "neq", "gte", "lte", "order"]) {
        b[op] = (col: unknown, val: unknown) => {
          c.filtros.push([op, col, val]);
          return b;
        };
      }
      return b;
    },
    rpc: vi.fn(async () => ({ data: [], error: null })),
  };
}

const cliente = { actual: crearCliente() };
vi.mock("@/lib/supabase/client", () => ({
  supabase: new Proxy({}, { get: (_t, k) => (cliente.actual as any)[k] }),
}));

import { olvidarIdentidadAlumno, publicarIdentidadValidada } from "@/lib/identidad-alumno";
import { supabase } from "@/lib/supabase/client";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { useRankingStore } from "@/store/use-ranking-store";

const filaPr = (alumno_id: string, peso_kg: number) => ({
  serie_id: `s-${alumno_id}`,
  alumno_id,
  ejercicio_id: EJERCICIO,
  peso_kg,
  reps: 1,
  fecha: "2026-12-01",
});

describe("GOZS-1408 · Ranking: marcas de la clase en un viaje y 1 solo auth/user", () => {
  beforeEach(() => {
    cliente.actual = crearCliente();
    m.consultas.length = 0;
    m.datos = { v_prs: [filaPr(ANA, 40), filaPr(BETO, 55)], reservas: [{ clase_id: CLASE, alumno_id: ANA }] };
    olvidarIdentidadAlumno();
    useOfflineQueueStore.setState({ isOnline: true });
    useRankingStore.setState({ prs: [], syncError: null });
  });

  it("GIVEN la identidad publicada por el layout y los inscriptos en pantalla THEN 0 auth/user, 0 reservas y 1 v_prs acotado a la clase y al ejercicio", async () => {
    publicarIdentidadValidada(supabase as any, "coach-1408");

    await useRankingStore.getState().cargarPrsClase(CLASE, EJERCICIO, [ANA, BETO]);

    expect(m.getUser).not.toHaveBeenCalled();
    expect(m.consultas.map((c) => c.tabla)).toEqual(["v_prs"]);
    const prs = m.consultas[0]!;
    expect(prs.filtros).toContainEqual(["in", "alumno_id", [ANA, BETO]]);
    expect(prs.filtros).toContainEqual(["eq", "ejercicio_id", EJERCICIO]);
    const marcas = useRankingStore.getState().prs.filter((p) => p.clase_id === CLASE);
    expect(marcas.map((p) => [p.alumno_id, p.peso_kg]).sort()).toEqual([
      [ANA, 40],
      [BETO, 55],
    ]);
  });

  it("GIVEN dos cargas seguidas sin identidad publicada THEN hay un solo auth/user", async () => {
    await Promise.all([
      useRankingStore.getState().cargarPrsClase(CLASE, EJERCICIO, [ANA]),
      useRankingStore.getState().cargarPrsClase(CLASE, EJERCICIO, [ANA]),
    ]);
    await useRankingStore.getState().cargarPrsClase(CLASE, EJERCICIO, [ANA]);

    expect(m.getUser).toHaveBeenCalledTimes(1);
  });

  it("GIVEN sin inscriptos conocidos THEN lee las reservas de esa clase y después v_prs (camino de respaldo)", async () => {
    publicarIdentidadValidada(supabase as any, "coach-1408");

    await useRankingStore.getState().cargarPrsClase(CLASE, EJERCICIO);

    expect(m.consultas.map((c) => c.tabla)).toEqual(["reservas", "v_prs"]);
    expect(m.consultas[0]!.filtros).toContainEqual(["eq", "clase_id", CLASE]);
  });

  it("GIVEN una clase sin inscriptos THEN no consulta v_prs y deja la clase sin marcas", async () => {
    publicarIdentidadValidada(supabase as any, "coach-1408");

    await useRankingStore.getState().cargarPrsClase(CLASE, EJERCICIO, []);

    expect(m.consultas).toHaveLength(0);
    expect(useRankingStore.getState().prs.filter((p) => p.clase_id === CLASE)).toHaveLength(0);
  });
});
