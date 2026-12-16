/**
 * ADR-007 T07 (GOZS-1545) — catálogo de ejercicios fuera del arranque de `/studio`.
 *
 * - El primer paint no pide el catálogo completo: se precarga en idle (o al abrir Rutinas,
 *   Ejercicios o un selector) y un cierre de sesión antes del idle lo cancela.
 * - La biblioteca global llega de la caché remota (`/api/catalogo-ejercicios`, `'use cache: remote'`)
 *   y solo las filas con dueño se leen con la sesión (RLS); sin caché se lee todo como antes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Ejercicio } from "@/types/database.types";

const red = vi.hoisted(() => {
  const estado = {
    lecturas: [] as Array<{ soloConDueno: boolean }>,
    todos: [] as unknown[],
    conDueno: [] as unknown[],
  };
  const consulta = (soloConDueno: boolean): Record<string, unknown> => ({
    not: () => consulta(true),
    order: () => {
      estado.lecturas.push({ soloConDueno });
      return Promise.resolve({ data: soloConDueno ? estado.conDueno : estado.todos, error: null });
    },
  });
  const cliente = {
    from: (tabla: string) => {
      if (tabla !== "ejercicios") throw new Error(`tabla inesperada: ${tabla}`);
      return { select: () => consulta(false) };
    },
    auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
  };
  return { estado, cliente };
});

vi.mock("@/lib/supabase/client", () => ({ supabase: red.cliente }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => red.cliente }));

import { abrirRealtimeDiferido, instalarIdleManual } from "@/__tests__/helpers/supabase-diferido";
import { fetchCatalogoEjercicios, RUTA_CATALOGO_GLOBAL, type LiveSupabaseDataset } from "@/services/alumnos-service";
import { hidratarStudioUnaVez, resetearHidratacionStudio } from "@/lib/studio-hidratacion";
import { useCoachStudioStore } from "@/store/use-coach-studio";

const COACH = "11111111-1111-4111-8111-111111111111";
const ej = (id: string, nombre: string, creado_por: string | null = null) =>
  ({ id, nombre, creado_por }) as unknown as Ejercicio;

const dataset = (): LiveSupabaseDataset =>
  ({
    alumnos: [],
    planes: [],
    dias: [],
    ejerciciosEnRutina: [],
    ejercicios: [],
    contrataciones: [],
    alumnoActividades: [],
    currentUserId: COACH,
    currentUserRol: "ENTRENADOR",
    catalogoPendiente: true,
    syncVersiones: { catalogo: "v1" },
  }) as unknown as LiveSupabaseDataset;

const vaciar = async () => {
  await vi.dynamicImportSettled();
  for (let i = 0; i < 30; i++) await Promise.resolve();
};

beforeEach(() => {
  instalarIdleManual();
  red.estado.lecturas = [];
  red.estado.todos = [ej("g1", "Sentadilla"), ej("p1", "Propio", COACH)];
  red.estado.conDueno = [ej("p1", "Propio", COACH)];
  resetearHidratacionStudio();
  useCoachStudioStore.setState(useCoachStudioStore.getInitialState(), true);
  // Sin caché remota (como en los tests): la ruta relativa no resuelve fuera del navegador.
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 503 })));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GOZS-1545 · el catálogo no viaja en el arranque de /studio", () => {
  it("GIVEN una carga inicial WHEN se hidrata el dataset (primer paint) THEN no hay lectura del catálogo hasta el idle", async () => {
    hidratarStudioUnaVez(dataset());
    await vaciar();
    expect(red.estado.lecturas).toHaveLength(0);
    expect(useCoachStudioStore.getState().ejercicios).toHaveLength(0);

    await abrirRealtimeDiferido(); // corre los callbacks idle pendientes
    await vaciar();
    expect(red.estado.lecturas).toHaveLength(1);
    expect(useCoachStudioStore.getState().ejercicios.map((e) => e.id)).toEqual(["g1", "p1"]);
  });

  it("GIVEN la precarga programada WHEN el usuario cierra sesión antes del idle THEN no se lee el catálogo", async () => {
    hidratarStudioUnaVez(dataset());
    resetearHidratacionStudio(); // cerrarSesion / SIGNED_OUT / cambio de cuenta
    await abrirRealtimeDiferido();
    await vaciar();
    expect(red.estado.lecturas).toHaveLength(0);
  });
});

describe("GOZS-1545 · biblioteca global desde 'use cache: remote'", () => {
  it("GIVEN la caché remota responde THEN solo las filas con dueño se leen con la sesión y se fusionan por nombre", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({
        version: "825:2026-12-01",
        ejercicios: [ej("g2", "Remo"), ej("g1", "Bíceps"), ej("x9", "Ajeno colado", "otro-coach")],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    red.estado.conDueno = [ej("p1", "Cuádriceps propio", COACH)];

    const res = await fetchCatalogoEjercicios();

    expect(fetchMock).toHaveBeenCalledWith(RUTA_CATALOGO_GLOBAL, { credentials: "same-origin" });
    expect(red.estado.lecturas).toEqual([{ soloConDueno: true }]);
    expect(res.error).toBeNull();
    // Una fila con dueño nunca se acepta desde la caché compartida.
    expect(res.ejercicios.map((e) => e.id)).toEqual(["g1", "p1", "g2"]);
  });

  it("GIVEN la caché remota no está (503, sin señal o sin clave de servicio) THEN se lee el catálogo completo como antes", async () => {
    const res = await fetchCatalogoEjercicios();
    expect(red.estado.lecturas).toEqual([{ soloConDueno: false }]);
    expect(res.ejercicios.map((e) => e.id)).toEqual(["g1", "p1"]);
  });

  it("GIVEN una respuesta con forma inválida THEN no se usa y se lee todo con la sesión", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ejercicios: [{ id: 1 }] })));
    const res = await fetchCatalogoEjercicios();
    expect(red.estado.lecturas).toEqual([{ soloConDueno: false }]);
    expect(res.error).toBeNull();
  });
});
