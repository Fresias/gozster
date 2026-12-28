import { beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1408 · Ranking Funcional: el navegador no pregunta dos veces a Auth.
// GOZS-1448 (T-21d): inscriptos y marcas de la clase (o el ranking general) salen de una sola RPC,
// `vista_ranking`, acotada a la clase y al ejercicio; antes eran `reservas` y `v_prs`. Volver a una
// clase o ejercicio dentro de la ventana de frescura no repite la lectura.

const CLASE = "00000000-0000-4000-8000-0000000c1408";
const CLASE_VACIA = "00000000-0000-4000-8000-0000000c1409";
const EJERCICIO = "00000000-0000-4000-8000-0000000e1408";
const OTRO_EJERCICIO = "00000000-0000-4000-8000-0000000e1409";
const ANA = "00000000-0000-4000-8000-0000000a1408";
const BETO = "00000000-0000-4000-8000-0000000b1408";

type Consulta = { tabla: string; filtros: Array<[string, unknown, unknown]> };
type Vista = { modo: string; ejercicio_id: string | null; reservas: unknown[]; filas: unknown[]; cursor: unknown };

const m = vi.hoisted(() => ({
  consultas: [] as Consulta[],
  rpcs: [] as Array<Record<string, unknown>>,
  getUser: null as any,
  respuestas: [] as Array<{ data: unknown; error: unknown }>,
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
          Promise.resolve({ data: [], error: null }).then(ok, ko),
      };
      for (const op of ["eq", "in", "neq", "gte", "lte", "order"]) {
        b[op] = (col: unknown, val: unknown) => {
          c.filtros.push([op, col, val]);
          return b;
        };
      }
      return b;
    },
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      if (fn !== "vista_ranking") return { data: [], error: null };
      m.rpcs.push(args);
      return m.respuestas.shift() ?? { data: vista({}), error: null };
    }),
  };
}

const cliente = { actual: crearCliente() };
vi.mock("@/lib/supabase/client", () => ({
  supabase: new Proxy({}, { get: (_t, k) => (cliente.actual as any)[k] }),
}));

import { olvidarIdentidadAlumno, publicarIdentidadValidada } from "@/lib/identidad-alumno";
import { supabase } from "@/lib/supabase/client";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import {
  RANKING_FRESCURA_MS,
  RANKING_GENERAL_ID,
  RANKING_PAGINA,
  useRankingStore,
} from "@/store/use-ranking-store";
import { getRegisteredScopedStores } from "@/lib/session-store-registry";

const filaPr = (alumno_id: string, peso_kg: number, ejercicio_id = EJERCICIO) => ({
  serie_id: `s-${alumno_id}-${ejercicio_id}`,
  alumno_id,
  ejercicio_id,
  peso_kg,
  reps: 1,
  fecha: "2026-12-01",
});
const reserva = (alumno_id: string) => ({
  id: `r-${alumno_id}`,
  clase_id: CLASE,
  alumno_id,
  estado: "ANOTADO",
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
});
function vista(v: Partial<Vista>): Vista {
  return { modo: "clase", ejercicio_id: EJERCICIO, reservas: [reserva(ANA), reserva(BETO)], filas: [filaPr(BETO, 55), filaPr(ANA, 40)], cursor: null, ...v };
}
const marcas = (clase: string) =>
  useRankingStore
    .getState()
    .prs.filter((p) => p.clase_id === clase)
    .map((p) => [p.alumno_id, p.ejercicio_id, p.peso_kg])
    .sort();

describe("GOZS-1408 / GOZS-1448 · Ranking: una vista_ranking por clase y ejercicio, 1 solo auth/user", () => {
  beforeEach(() => {
    cliente.actual = crearCliente();
    m.consultas.length = 0;
    m.rpcs.length = 0;
    m.respuestas = [];
    olvidarIdentidadAlumno();
    useOfflineQueueStore.setState({ isOnline: true });
    // El reset de sesión también vacía la frescura de las vistas.
    getRegisteredScopedStores().find((s) => s.id === "ranking")!.reset();
  });

  it("GIVEN la identidad publicada por el layout THEN 0 auth/user, 0 lecturas de tablas y 1 vista_ranking acotada a la clase y al ejercicio", async () => {
    publicarIdentidadValidada(supabase as any, "coach-1408");

    await useRankingStore.getState().cargarVistaRanking(CLASE, EJERCICIO);

    expect(m.getUser).not.toHaveBeenCalled();
    expect(m.consultas).toHaveLength(0);
    expect(m.rpcs).toEqual([{ p_ejercicio_id: EJERCICIO, p_clase_id: CLASE, p_cursor: undefined, p_limite: RANKING_PAGINA }]);
    expect(marcas(CLASE)).toEqual([
      [ANA, EJERCICIO, 40],
      [BETO, EJERCICIO, 55],
    ]);
    expect(useRankingStore.getState().inscriptosPorClase[CLASE]!.map((r) => r.alumno_id)).toEqual([ANA, BETO]);
    expect(useRankingStore.getState().syncError).toBeNull();
  });

  it("GIVEN dos cargas seguidas sin identidad publicada THEN hay un solo auth/user", async () => {
    await Promise.all([
      useRankingStore.getState().cargarVistaRanking(CLASE, EJERCICIO),
      useRankingStore.getState().cargarVistaRanking(CLASE, EJERCICIO),
    ]);
    await useRankingStore.getState().cargarVistaRanking(CLASE, EJERCICIO, { forzar: true });

    expect(m.getUser).toHaveBeenCalledTimes(1);
  });

  it("GIVEN se vuelve a la clase y al ejercicio antes de que venza su frescura THEN no se vuelve a pedir; otro ejercicio o `forzar` sí", async () => {
    publicarIdentidadValidada(supabase as any, "coach-1408");
    await useRankingStore.getState().cargarVistaRanking(CLASE, EJERCICIO);
    await useRankingStore.getState().cargarVistaRanking(CLASE, EJERCICIO);
    expect(m.rpcs).toHaveLength(1);

    m.respuestas = [{ data: vista({ ejercicio_id: OTRO_EJERCICIO, filas: [filaPr(ANA, 90, OTRO_EJERCICIO)] }), error: null }];
    await useRankingStore.getState().cargarVistaRanking(CLASE, OTRO_EJERCICIO);
    expect(m.rpcs).toHaveLength(2);
    // La caché de navegación conserva las marcas del ejercicio anterior.
    expect(marcas(CLASE)).toEqual([
      [ANA, EJERCICIO, 40],
      [ANA, OTRO_EJERCICIO, 90],
      [BETO, EJERCICIO, 55],
    ]);

    await useRankingStore.getState().cargarVistaRanking(CLASE, EJERCICIO, { forzar: true });
    expect(m.rpcs).toHaveLength(3);
  });

  it("GIVEN la frescura venció THEN vuelve a pedir", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      publicarIdentidadValidada(supabase as any, "coach-1408");
      await useRankingStore.getState().cargarVistaRanking(CLASE, EJERCICIO);
      vi.setSystemTime(Date.now() + RANKING_FRESCURA_MS + 1);
      await useRankingStore.getState().cargarVistaRanking(CLASE, EJERCICIO);
      expect(m.rpcs).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("GIVEN una respuesta con cursor THEN pide las páginas siguientes con el cursor y el ejercicio que resolvió la primera, y suma todas las marcas", async () => {
    publicarIdentidadValidada(supabase as any, "coach-1408");
    const cursor = { peso_kg: 40, alumno_id: ANA };
    m.respuestas = [
      { data: vista({ modo: "general", reservas: [], filas: [filaPr(BETO, 55), filaPr(ANA, 40)], cursor }), error: null },
      { data: vista({ modo: "general", reservas: [], filas: [filaPr("00000000-0000-4000-8000-0000000d1408", 40)], cursor: null }), error: null },
    ];

    await useRankingStore.getState().cargarVistaRanking(null, null);

    expect(m.rpcs).toHaveLength(2);
    expect(m.rpcs[0]).toMatchObject({ p_ejercicio_id: undefined, p_clase_id: undefined, p_cursor: undefined });
    expect(m.rpcs[1]).toMatchObject({ p_ejercicio_id: EJERCICIO, p_cursor: cursor });
    expect(marcas(RANKING_GENERAL_ID).map((f) => f[0])).toEqual([ANA, BETO, "00000000-0000-4000-8000-0000000d1408"].sort());
    // Sin ejercicio pedido, guarda el que sugirió el servidor y marca fresca la vista resuelta.
    expect(useRankingStore.getState().ejercicioSugerido[RANKING_GENERAL_ID]).toBe(EJERCICIO);
    await useRankingStore.getState().cargarVistaRanking(null, EJERCICIO);
    expect(m.rpcs).toHaveLength(2);
  });

  it("GIVEN una clase sin inscriptos THEN el servidor responde el ranking general: la clase queda sin inscriptos y las marcas van al general", async () => {
    publicarIdentidadValidada(supabase as any, "coach-1408");
    m.respuestas = [{ data: vista({ modo: "general", reservas: [], filas: [filaPr(ANA, 70)] }), error: null }];

    await useRankingStore.getState().cargarVistaRanking(CLASE_VACIA, EJERCICIO);

    expect(useRankingStore.getState().inscriptosPorClase[CLASE_VACIA]).toEqual([]);
    expect(marcas(CLASE_VACIA)).toEqual([]);
    expect(marcas(RANKING_GENERAL_ID)).toEqual([[ANA, EJERCICIO, 70]]);
  });

  it("GIVEN la primera página que trajo el servidor (`inicial`) sin cursor THEN se vuelca al store sin red y esa vista queda fresca", async () => {
    publicarIdentidadValidada(supabase as any, "coach-1408");

    await useRankingStore.getState().cargarVistaRanking(CLASE, null, { inicial: vista({}) as never });
    await useRankingStore.getState().cargarVistaRanking(CLASE, null);
    await useRankingStore.getState().cargarVistaRanking(CLASE, EJERCICIO);

    expect(m.rpcs).toHaveLength(0);
    expect(marcas(CLASE)).toHaveLength(2);
    expect(useRankingStore.getState().ejercicioSugerido[CLASE]).toBe(EJERCICIO);
  });

  it("GIVEN un error del servidor THEN deja syncError y conserva las marcas previas", async () => {
    publicarIdentidadValidada(supabase as any, "coach-1408");
    await useRankingStore.getState().cargarVistaRanking(CLASE, EJERCICIO);
    m.respuestas = [{ data: null, error: { message: "boom" } }];

    await useRankingStore.getState().cargarVistaRanking(CLASE, EJERCICIO, { forzar: true });

    expect(useRankingStore.getState().syncError).toBe("No pudimos actualizar el ranking.");
    expect(marcas(CLASE)).toHaveLength(2);
    expect(useRankingStore.getState().cargando).toBe(false);
  });
});
