import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1276: el SSR de /studio resuelve la identidad con getClaims() (sin viaje a Auth), Inicio y
// Dashboard no leen el árbol días → ejercicios y Rutinas lo trae anidado en una sola lectura.
// GOZS-1299: esa carga la hace una sola vez el layout (`cargarDatosStudio`); las páginas no leen el dataset.
// El cliente simulado resuelve cada petición en un macrotask y anota su "tanda": 1 + la tanda más
// alta ya resuelta cuando se emitió. Peticiones en paralelo comparten tanda; en fila, la suman.

const clientes = vi.hoisted(() => ({ server: null as unknown, browser: null as unknown }));

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => clientes.server }));
vi.mock("@/lib/supabase/client", () => ({
  get supabase() {
    return clientes.browser;
  },
}));
vi.mock("@/lib/kpis-negocio", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/kpis-negocio")>();
  return {
    ...mod,
    obtenerKpisNegocio: vi.fn(async (_c: unknown, opts?: { rol?: string }) =>
      mod.crearKpisNegocioVacios(opts?.rol ?? "ENTRENADOR"),
    ),
  };
});

import { fetchArbolRutinas, fetchLiveDatasetFromSupabase } from "@/services/alumnos-service";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { cargarDatosStudio } from "@/components/coach/studio-datos-servidor";
import CoachStudioPage from "@/app/(coach)/studio/page";
import CoachDashboardPage from "@/app/(coach)/studio/dashboard/page";
import StudioRutinasPage from "@/app/(coach)/studio/rutinas/page";

(globalThis as any).React = React;

const COACH = "00000000-0000-4000-8000-00000000c0ac";
const ALUMNO = "11111111-1111-4111-8111-111111111101";
const PLAN_A = "22222222-2222-4222-8222-2222222222a1";
const PLAN_B = "22222222-2222-4222-8222-2222222222b1";

const dia = (id: string, plan_id: string, orden: number) => ({ id, plan_id, nombre: `Día ${orden}`, orden });
const eer = (id: string, dia_id: string, orden: number) => ({ id, dia_id, ejercicio_id: "e1", orden });

const DIAS_A = [
  { ...dia("d-a2", PLAN_A, 2), ejercicios_en_rutina: [eer("x3", "d-a2", 1)] },
  { ...dia("d-a1", PLAN_A, 1), ejercicios_en_rutina: [eer("x2", "d-a1", 2), eer("x1", "d-a1", 1)] },
];
const DIAS_B = [{ ...dia("d-b1", PLAN_B, 1), ejercicios_en_rutina: [] }];
const plan = (id: string, alumno_id: string | null) => ({ id, profesor_id: COACH, alumno_id, nombre: id, created_at: "2026-12-01" });

interface Peticion {
  tabla: string;
  select: string;
  tanda: number;
  ops: Array<[string, unknown[]]>;
}

function crearCliente(opts: {
  claims?: Record<string, unknown> | null;
  claimsError?: unknown;
  sinGetClaims?: boolean;
  rolPerfil?: string;
  errorEn?: string;
}) {
  const peticiones: Peticion[] = [];
  let tandaResuelta = 0;

  const responder = (p: Peticion, unica: boolean) =>
    new Promise((resolve) => {
      setTimeout(() => {
        tandaResuelta = Math.max(tandaResuelta, p.tanda);
        if (opts.errorEn === p.tabla) return resolve({ data: null, error: { message: "boom" } });
        if (p.tabla === "perfiles" && unica) {
          return resolve({ data: { id: COACH, rol: opts.rolPerfil ?? "ENTRENADOR", nombre_completo: "Coach" }, error: null });
        }
        if (p.tabla === "perfiles") return resolve({ data: [{ id: ALUMNO, nombre_completo: "Ana" }], error: null });
        if (p.tabla === "planes_entrenamiento") {
          const anidado = p.select.includes("dias_rutina(");
          const planes = [
            { ...plan(PLAN_A, ALUMNO), ...(anidado ? { dias_rutina: DIAS_A } : {}) },
            { ...plan(PLAN_B, null), ...(anidado ? { dias_rutina: DIAS_B } : {}) },
          ];
          return resolve({ data: planes, error: null });
        }
        // GOZS-1407 / ADR-007 T01 (GOZS-1538): el arranque de Studio es 1 llamada a `bootstrap_studio`.
        if (p.tabla === "rpc:bootstrap_studio") {
          const rol = opts.rolPerfil ?? "ENTRENADOR";
          return resolve({
            data: {
              user_id: COACH,
              rol,
              nombre_completo: "Coach",
              acceso_financiero: false,
              dataset: {
                rol,
                alumnos: [{ id: ALUMNO, nombre_completo: "Ana" }],
                planes: [plan(PLAN_A, ALUMNO), plan(PLAN_B, null)],
              },
              directorio_p1: { filas: [{ id: ALUMNO, nombre_completo: "Ana" }], siguiente: null },
              contadores: { todos: 1, activos: 1, nuevos: 0, al_dia: 0, pendiente: 0, debe: 0, inactivos: 0, baja: 0 },
            },
            error: null,
          });
        }
        // GOZS-1407: el dataset del layout (sin árbol) es 1 llamada a `obtener_dataset_studio`.
        if (p.tabla === "rpc:obtener_dataset_studio") {
          return resolve({
            data: {
              rol: opts.rolPerfil ?? "ENTRENADOR",
              alumnos: [{ id: ALUMNO, nombre_completo: "Ana" }],
              planes: [plan(PLAN_A, ALUMNO), plan(PLAN_B, null)],
            },
            error: null,
          });
        }
        if (p.tabla === "dias_rutina") {
          const ids = (p.ops.find(([n]) => n === "in")?.[1][1] as string[]) ?? [];
          return resolve({ data: [...DIAS_A, ...DIAS_B].filter((d) => ids.includes(d.plan_id)), error: null });
        }
        resolve({ data: [], error: null });
      }, 0);
    });

  const getClaims = vi.fn(async () => ({
    data: opts.claims ? { claims: opts.claims } : null,
    error: opts.claimsError ?? null,
  }));
  const getUser = vi.fn(async () => ({
    data: { user: { id: COACH, app_metadata: { rol: "ENTRENADOR" } } },
    error: null,
  }));

  const client: any = {
    auth: opts.sinGetClaims ? { getUser } : { getClaims, getUser },
    rpc: (nombre: string) => {
      const p: Peticion = { tabla: `rpc:${nombre}`, select: "", tanda: tandaResuelta + 1, ops: [] };
      peticiones.push(p);
      return responder(p, false);
    },
    from: (tabla: string) => ({
      select: (select: string) => {
        const p: Peticion = { tabla, select, tanda: tandaResuelta + 1, ops: [] };
        peticiones.push(p);
        const b: any = {};
        for (const op of ["eq", "or", "in", "order", "range", "limit"]) {
          b[op] = (...args: unknown[]) => {
            p.ops.push([op, args]);
            return b;
          };
        }
        b.maybeSingle = () => responder(p, true);
        b.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => responder(p, false).then(res, rej);
        return b;
      },
    }),
  };
  return { client, peticiones, getClaims, getUser };
}

const CLAIMS_COACH = { sub: COACH, app_metadata: { rol: "entrenador" } };
const tocaArbol = (ps: Peticion[]) =>
  ps.filter((p) => p.tabla === "dias_rutina" || p.tabla === "ejercicios_en_rutina" || p.select.includes("dias_rutina("));
describe("GOZS-1276 · Datos de Studio (layout): getClaims y ≤ 2 tandas", () => {
  beforeEach(() => vi.clearAllMocks());

  it("GIVEN claims con sub y app_metadata.rol WHEN renderiza THEN no llama getUser, ≤ 2 tandas y sin árbol de rutinas", async () => {
    const { client, peticiones, getClaims, getUser } = crearCliente({ claims: CLAIMS_COACH });
    clientes.server = client;

    const datos = await cargarDatosStudio();

    expect(getClaims).toHaveBeenCalledTimes(1);
    expect(getUser).not.toHaveBeenCalled();
    expect(Math.max(...peticiones.map((p) => p.tanda))).toBeLessThanOrEqual(2);
    expect(tocaArbol(peticiones)).toEqual([]);
    // ADR-007 T01 (GOZS-1538): el arranque de Studio es 1 única RPC (`bootstrap_studio`);
    // el alcance del coach lo pone Postgres con el JWT (auth.uid() + RLS).
    expect(peticiones.filter((p) => p.tabla === "rpc:bootstrap_studio")).toHaveLength(1);
    expect(peticiones.filter((p) => p.tabla === "perfiles")).toHaveLength(0);
    expect(datos.dataset.alumnos.map((a) => a.id)).toEqual([ALUMNO]);
    const ds = datos.dataset;
    expect(ds.arbolRutinasPendiente).toBe(true);
    expect(ds.planes.map((p) => p.id)).toEqual([PLAN_A, PLAN_B]);
    expect(ds.dias).toEqual([]);
    expect(datos.userId).toBe(COACH);
    expect(datos.userRole).toBe("ENTRENADOR");
  });

  it("GIVEN claims sin app_metadata.rol WHEN renderiza THEN resuelve rol vía bootstrap_studio (sin getUser ni rest:perfiles)", async () => {
    const { client, peticiones, getUser } = crearCliente({ claims: { sub: COACH } });
    clientes.server = client;

    const datos = await cargarDatosStudio();

    expect(getUser).not.toHaveBeenCalled();
    expect(peticiones.filter((p) => p.tabla === "perfiles")).toHaveLength(0);
    expect(peticiones.filter((p) => p.tabla === "rpc:bootstrap_studio")).toHaveLength(1);
    expect(datos.userRole).toBe("ENTRENADOR");
  });

  it("GIVEN getClaims devuelve error WHEN renderiza THEN cae a getUser como respaldo", async () => {
    const { client, getUser } = crearCliente({ claims: null, claimsError: new Error("jwks") });
    clientes.server = client;

    const datos = await cargarDatosStudio();

    expect(getUser).toHaveBeenCalledTimes(1);
    expect(datos.userId).toBe(COACH);
  });

  it("GIVEN un cliente sin getClaims WHEN renderiza THEN usa getUser", async () => {
    const { client, getUser } = crearCliente({ sinGetClaims: true });
    clientes.server = client;

    await cargarDatosStudio();

    expect(getUser).toHaveBeenCalledTimes(1);
  });
});

describe("GOZS-1299 · Inicio y Rutinas no leen la base (el dataset es del layout)", () => {
  it("GIVEN el layout ya cargó WHEN se renderiza Inicio o Rutinas THEN ninguna petición", async () => {
    const { client, peticiones, getClaims, getUser } = crearCliente({ claims: CLAIMS_COACH });
    clientes.server = client;

    CoachStudioPage();
    StudioRutinasPage();

    expect(peticiones).toEqual([]);
    expect(getClaims).not.toHaveBeenCalled();
    expect(getUser).not.toHaveBeenCalled();
  });
});

describe("GOZS-1276 · Dashboard: sin árbol de rutinas ni getUser", () => {
  it("GIVEN claims de coach WHEN renderiza THEN no consulta el dataset (GOZS-1299: solo KPIs)", async () => {
    const { client, peticiones, getUser } = crearCliente({ claims: CLAIMS_COACH });
    clientes.server = client;

    await CoachDashboardPage();

    expect(getUser).not.toHaveBeenCalled();
    expect(peticiones.some((p) => p.tabla === "perfiles" && p.select === "rol")).toBe(false);
    expect(tocaArbol(peticiones)).toEqual([]);
    expect(peticiones).toEqual([]);
  });
});

describe("GOZS-1276 · Dataset completo: árbol plan → días → ejercicios en una lectura anidada", () => {
  it("GIVEN claims de coach WHEN se pide con árbol THEN una sola lectura de planes con el árbol y los mismos datos aplanados", async () => {
    const { client, peticiones, getUser } = crearCliente({ claims: CLAIMS_COACH });

    const ds = await fetchLiveDatasetFromSupabase(client as never, { userId: COACH, userRol: "ENTRENADOR" });

    expect(getUser).not.toHaveBeenCalled();
    expect(peticiones.some((p) => p.tabla === "perfiles" && p.select.includes("rol") && !p.select.includes(","))).toBe(false);
    const arbol = tocaArbol(peticiones);
    expect(arbol).toHaveLength(1);
    expect(arbol[0]!.tabla).toBe("planes_entrenamiento");
    expect(ds.arbolRutinasPendiente).toBeUndefined();
    expect(ds.dias.map((d) => d.id)).toEqual(["d-a1", "d-b1", "d-a2"]);
    expect(ds.ejerciciosEnRutina.map((e) => e.id)).toEqual(["x3", "x1", "x2"]);
  });
});

describe("GOZS-1276 · fetchArbolRutinas y carga diferida del store", () => {
  it("devuelve el mismo árbol que la lectura anidada de Rutinas, en una lectura por lote", async () => {
    const { client: anidado } = crearCliente({ claims: CLAIMS_COACH });
    const rutinas = await fetchLiveDatasetFromSupabase(anidado as never, { userId: COACH, userRol: "ENTRENADOR" });

    const { client, peticiones } = crearCliente({});
    const arbol = await fetchArbolRutinas([PLAN_A, PLAN_B, PLAN_A], client);

    expect(peticiones).toHaveLength(1);
    expect(peticiones[0]!.tabla).toBe("dias_rutina");
    expect(peticiones[0]!.select).toContain("ejercicios_en_rutina(");
    expect(peticiones[0]!.ops.find(([n]) => n === "in")?.[1]).toEqual(["plan_id", [PLAN_A, PLAN_B]]);
    expect(arbol).toEqual({ dias: rutinas.dias, ejerciciosEnRutina: rutinas.ejerciciosEnRutina });
  });

  it("parte los planes en lotes de 150 y devuelve undefined si una lectura falla", async () => {
    const ids = Array.from({ length: 301 }, (_, i) => `p-${i}`);
    const { client, peticiones } = crearCliente({});
    await fetchArbolRutinas(ids, client);
    expect(peticiones.map((p) => (p.ops.find(([n]) => n === "in")?.[1][1] as string[]).length)).toEqual([150, 150, 1]);
    expect(new Set(peticiones.map((p) => p.tanda)).size).toBe(1);

    const { client: falla } = crearCliente({ errorEn: "dias_rutina" });
    expect(await fetchArbolRutinas([PLAN_A], falla)).toBeUndefined();
    expect(await fetchArbolRutinas([], falla)).toEqual({ dias: [], ejerciciosEnRutina: [] });
  });

  it("cargarArbolRutinas completa dias del store y no pisa una recarga posterior", async () => {
    const { client } = crearCliente({});
    clientes.browser = client;
    const planes = [plan(PLAN_A, ALUMNO), plan(PLAN_B, null)] as any;

    useCoachStudioStore.setState({ planes, dias: [], ejerciciosEnRutina: [] });
    await useCoachStudioStore.getState().cargarArbolRutinas();
    expect(useCoachStudioStore.getState().dias.map((d) => d.id)).toEqual(["d-a1", "d-b1", "d-a2"]);

    useCoachStudioStore.setState({ planes, dias: [], ejerciciosEnRutina: [] });
    const pendiente = useCoachStudioStore.getState().cargarArbolRutinas();
    useCoachStudioStore.setState({ planes: [plan(PLAN_B, null)] as any, dias: [dia("otra", PLAN_B, 1)] as any });
    await pendiente;
    expect(useCoachStudioStore.getState().dias.map((d) => d.id)).toEqual(["otra"]);
  });
});
