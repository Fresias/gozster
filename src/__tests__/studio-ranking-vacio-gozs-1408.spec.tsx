import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1408 (punto 0 y CHANGES_REQUESTED 1/2 de QA): en gozster-dev el Ranking se veía vacío con 11 marcas
// en v_prs. Causa: `reservas` estaba vacía y el ranking por clase solo mostraba inscriptos; además el
// ejercicio por defecto (el primero del catálogo) no tenía marcas, y una clase guardada de otra visita,
// fuera del rango, dejaba la vista sin participantes.
// GOZS-1448 (T-21d): inscriptos, marcas y ejercicio sugerido salen de `vista_ranking`; el mock la responde
// como la RPC (modo general si la clase no tiene inscriptos; sin ejercicio, el de más marcas).

const COACH = "00000000-0000-4000-8000-0000000c0ach";
const ANA = "00000000-0000-4000-8000-0000000a1408";
const BETO = "00000000-0000-4000-8000-0000000b1408";
const CLASE = "00000000-0000-4000-8000-0000000c1408";
const A_MARCH = "00000000-0000-4000-8000-0000000e0001";
const SENTADILLA = "00000000-0000-4000-8000-0000000e0002";

const m = vi.hoisted(() => ({
  datos: {} as Record<string, any[]>,
  tablas: [] as string[],
  rpcs: [] as Array<Record<string, any>>,
}));

vi.mock("@/lib/supabase/client", () => {
  const cliente = {
    auth: {
      getUser: async () => ({ data: { user: { id: "00000000-0000-4000-8000-0000000c0ach" } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
    from(tabla: string) {
      m.tablas.push(tabla);
      const b: any = {
        then: (ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) =>
          Promise.resolve({ data: m.datos[tabla] ?? [], error: null }).then(ok, ko),
      };
      for (const op of ["select", "eq", "in", "neq", "order"]) b[op] = () => b;
      return b;
    },
    rpc: async (fn: string, args: Record<string, any>) => {
      if (fn !== "vista_ranking") return { data: [], error: null };
      m.rpcs.push(args);
      const reservas = (m.datos.reservas ?? []).filter((r) => r.clase_id === args.p_clase_id);
      const inscriptos = new Set(reservas.map((r) => r.alumno_id));
      const aLaVista = (m.datos.v_prs ?? []).filter((f) => inscriptos.size === 0 || inscriptos.has(f.alumno_id));
      const cuenta = new Map<string, number>();
      for (const f of aLaVista) cuenta.set(f.ejercicio_id, (cuenta.get(f.ejercicio_id) ?? 0) + 1);
      const ejercicio = args.p_ejercicio_id ?? [...cuenta.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
      return {
        data: {
          modo: inscriptos.size > 0 ? "clase" : "general",
          ejercicio_id: ejercicio,
          reservas,
          filas: aLaVista.filter((f) => f.ejercicio_id === ejercicio),
          cursor: null,
        },
        error: null,
      };
    },
    channel: () => ({ on() { return this; }, subscribe() { return this; } }),
    removeChannel: () => {},
  };
  return { supabase: cliente, createClient: () => cliente };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/studio/ranking-funcional",
}));

import { render } from "@/test-utils/no-demo-literals";
import { RankingFuncional } from "@/components/coach/ranking-funcional";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { useRankingStore } from "@/store/use-ranking-store";
import { getRegisteredScopedStores } from "@/lib/session-store-registry";
import type { Clase, Ejercicio, Perfil } from "@/types/database.types";

const alumno = (id: string, nombre: string, sexo: "M" | "F" | null, peso: number | null) =>
  ({ id, nombre_completo: nombre, rol: "ALUMNO", email: `${id}@x.test`, sexo, peso_corporal_kg: peso }) as unknown as Perfil;
const ejercicio = (id: string, nombre: string) => ({ id, nombre, grupo_muscular: "Piernas" }) as unknown as Ejercicio;
const clase = { id: CLASE, actividad: "FUNCIONAL", estado: "PROGRAMADA", inicio: new Date().toISOString(), capacidad: 10 } as unknown as Clase;
const fila = (alumno_id: string, ejercicio_id: string, peso_kg: number) => ({
  alumno_id,
  ejercicio_id,
  peso_kg,
  reps: 1,
  fecha: "2026-12-01",
  serie_id: `s-${alumno_id}-${ejercicio_id}`,
});

const ALUMNOS = [alumno(ANA, "Ana Prueba", "F", 60), alumno(BETO, "Beto Prueba", null, 80)];
// «A-March» va primero en el catálogo y nadie tiene marcas en ese ejercicio (como en dev).
const EJERCICIOS = [ejercicio(A_MARCH, "A-March"), ejercicio(SENTADILLA, "Sentadilla")];

// Se espera la carga real del store (vista_ranking), no un tiempo fijo.
const cargas: Promise<unknown>[] = [];
const original = useRankingStore.getState().cargarVistaRanking;
function registrarCargas() {
  useRankingStore.setState({
    cargarVistaRanking: (...args: Parameters<typeof original>) => {
      const p = original(...args);
      cargas.push(p);
      return p;
    },
  });
}
const flush = async () => {
  while (cargas.length > 0) await Promise.all(cargas.splice(0));
};

// El render de prueba no desmonta solo: un árbol de un test anterior reaccionaría al reset del store.
const montados: Array<() => void> = [];
afterEach(() => {
  while (montados.length > 0) montados.pop()!();
});

function abrir(props: Partial<React.ComponentProps<typeof RankingFuncional>> = {}) {
  const r = render(
    <RankingFuncional
      isLiveMode
      alumnosDisponibles={ALUMNOS}
      ejerciciosDisponibles={EJERCICIOS}
      clasesDisponibles={[clase]}
      reservasDisponibles={[]}
      {...props}
    />,
  );
  montados.push(r.unmount);
  return r;
}

describe("GOZS-1408 · Ranking con marcas y sin inscriptos no queda vacío", () => {
  beforeEach(() => {
    m.tablas.length = 0;
    m.rpcs.length = 0;
    m.datos = { v_prs: [fila(ANA, SENTADILLA, 70), fila(BETO, SENTADILLA, 100)] };
    useOfflineQueueStore.setState({ isOnline: true });
    // El reset de sesión vacía también la frescura de las vistas del ranking.
    getRegisteredScopedStores().find((e) => e.id === "ranking")!.reset();
    useRankingStore.setState({ prs: [], claseIdSeleccionada: null, ejercicioIdSeleccionado: null, syncError: null });
    cargas.length = 0;
    registrarCargas();
  });

  it("GIVEN v_prs con marcas y la clase sin reservas WHEN abre Ranking THEN muestra a esos alumnos (ranking general) y no el estado vacío", async () => {
    const { queryByTestId, container } = abrir();
    await flush();

    expect(queryByTestId("ranking-estado-vacio")).toBeNull();
    expect(queryByTestId("ranking-general-aviso")).not.toBeNull();
    // Ana tiene sexo y peso: entra al ranking; Beto tiene marca pero le falta el sexo: queda pendiente.
    expect(queryByTestId(`ranking-row-f-${ANA}`)).not.toBeNull();
    expect(container.textContent).toContain("Beto Prueba");
    // GOZS-1448: ni `v_prs` ni `reservas`; la vista de la clase sin ejercicio (lo sugiere el servidor).
    expect(m.tablas).toEqual([]);
    expect(m.rpcs).toEqual([{ p_ejercicio_id: undefined, p_clase_id: CLASE, p_cursor: undefined, p_limite: 100 }]);
  });

  it("GIVEN el primer ejercicio del catálogo sin marcas WHEN abre Ranking THEN elige por defecto el ejercicio que tiene marcas", async () => {
    const { container } = abrir();
    await flush();

    expect(container.textContent).toContain("Sentadilla");
    expect(container.querySelector('[data-testid="ranking-estado-vacio"]')).toBeNull();
  });

  it("GIVEN de verdad no hay marcas WHEN abre Ranking THEN sí aparece el estado vacío", async () => {
    m.datos = { v_prs: [] };
    const { queryByTestId } = abrir();
    await flush();

    expect(queryByTestId("ranking-estado-vacio")).not.toBeNull();
  });

  it("GIVEN una clase guardada de otra visita que ya no está en la lista WHEN abre Ranking THEN la ignora y muestra los inscriptos de la clase vigente", async () => {
    useRankingStore.setState({ claseIdSeleccionada: "00000000-0000-4000-8000-0000000dead0" });
    m.datos.reservas = [{ id: "r-1", clase_id: CLASE, alumno_id: ANA, estado: "ANOTADO", created_at: "", updated_at: "" }];
    const { queryByTestId } = abrir();
    await flush();

    expect(queryByTestId(`student-row-${ANA}`)).not.toBeNull();
    expect(queryByTestId("ranking-general-aviso")).toBeNull();
    expect(m.rpcs.every((a) => a.p_clase_id === CLASE)).toBe(true);
  });

  it("GIVEN la primera página que trajo el servidor WHEN abre Ranking THEN la muestra sin volver a pedirla", async () => {
    const { queryByTestId, container } = abrir({
      vistaInicial: {
        claseId: CLASE,
        ejercicioId: null,
        vista: {
          modo: "clase",
          ejercicio_id: SENTADILLA,
          reservas: [{ id: "r-1", clase_id: CLASE, alumno_id: ANA, estado: "ANOTADO", created_at: "", updated_at: "" }],
          filas: [fila(ANA, SENTADILLA, 70)],
          cursor: null,
        },
      },
    });
    await flush();

    expect(m.rpcs).toHaveLength(0);
    expect(queryByTestId(`student-row-${ANA}`)).not.toBeNull();
    expect(queryByTestId(`ranking-row-f-${ANA}`)).not.toBeNull();
    expect(container.textContent).toContain("Sentadilla");
  });

  it("GIVEN otra clase elegida WHEN cambia THEN pide la vista de esa clase (sus inscriptos) y no reusa los de la anterior", async () => {
    const OTRA = "00000000-0000-4000-8000-0000000c1499";
    const otra = { ...clase, id: OTRA, inicio: new Date(Date.now() + 3600_000).toISOString() } as Clase;
    m.datos.reservas = [{ id: "r-2", clase_id: OTRA, alumno_id: BETO, estado: "ANOTADO", created_at: "", updated_at: "" }];
    useRankingStore.setState({ claseIdSeleccionada: OTRA });
    const { queryByTestId } = abrir({ clasesDisponibles: [clase, otra] });
    await flush();

    expect(m.rpcs.map((a) => a.p_clase_id)).toContain(OTRA);
    expect(queryByTestId(`student-row-${BETO}`)).not.toBeNull();
    expect(queryByTestId(`student-row-${ANA}`)).toBeNull();
  });
});
