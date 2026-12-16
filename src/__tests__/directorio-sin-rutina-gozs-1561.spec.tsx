import * as React from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1561 (B1 de T08): en /studio los planes del store se cargan diferidos (ADR-007 T05b), así que
// el directorio y el KPI «Sin rutina» tienen que leer `plan_activo` de la fila de `vista_alumnos`
// (proyección) hasta que lleguen. Antes decían «Sin rutina» a un alumno con rutina vigente.

const h = vi.hoisted(() => {
  const COACH = "00000000-0000-4000-8000-00000c0c1561";
  const X = "00000000-0000-4000-8000-0000000a1561";
  const PLAN = "00000000-0000-4000-8000-0000000b1561";
  const hoy = new Date().toISOString();
  const alumnoX = {
    id: X,
    nombre_completo: "Alumno Equis",
    email: "x@correo.test",
    rol: "ALUMNO",
    estado_membresia: "ACTIVA",
    estado_cuenta: "ACTIVO",
    profesor_asignado_id: COACH,
    profesor_apoyo_id: null,
    fecha_baja: null,
    ultimo_entreno_at: hoy,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    plan_activo: { id: PLAN, nombre: "Fuerza Vigente" },
    cuota: "AL_DIA",
    actividades: ["RUTINAS"],
  };
  const estado = { filas: [alumnoX] as unknown[] };
  const builder = (): any =>
    new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") return (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok);
          if (prop === "maybeSingle" || prop === "single") return () => Promise.resolve({ data: null, error: null });
          return () => builder();
        },
      },
    );
  const conteo = () => {
    const n = estado.filas.length;
    return { todos: n, al_dia: n, pendiente: 0, nuevos: 0, activos: n, baja: 0 };
  };
  const cliente = {
    from: () => builder(),
    rpc: (nombre: string) => {
      if (nombre === "vista_alumnos") return Promise.resolve({ data: { filas: estado.filas, siguiente: null }, error: null });
      if (nombre === "contar_alumnos") return Promise.resolve({ data: conteo(), error: null });
      return Promise.resolve({ data: [], error: null });
    },
    auth: {
      getUser: async () => ({ data: { user: { id: COACH } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
    channel: () => {
      const ch: any = { on: () => ch, subscribe: () => ch };
      return ch;
    },
    removeChannel: () => Promise.resolve(),
  };
  return { COACH, X, alumnoX, estado, conteo, cliente };
});

vi.mock("@/lib/supabase/client", () => ({ supabase: h.cliente, createClient: () => h.cliente }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => h.cliente }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));

import { render } from "@/test-utils/no-demo-literals";
import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { invalidarVistaAlumnos, useVistaAlumnos } from "@/store/use-vista-alumnos";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import type { SemillaDirectorio } from "@/services/vista-alumnos-service";
import { precargarSupabaseDiferido } from "@/__tests__/helpers/supabase-diferido";

(globalThis as any).React = React;

/** Lo que arma `sync_studio` (o el snapshot) al arrancar: filas del directorio y planes diferidos. */
function datasetArranque(filas: unknown[], cargados?: { planes: unknown[] }): LiveSupabaseDataset {
  return {
    alumnos: filas,
    planes: cargados?.planes ?? [],
    dias: [],
    ejerciciosEnRutina: [],
    ejercicios: [],
    planesPendientes: !cargados,
    arbolRutinasPendiente: !cargados,
    accesoFinanciero: true,
  } as unknown as LiveSupabaseDataset;
}

function semilla(): SemillaDirectorio {
  return {
    userId: h.COACH,
    filtro: { pestana: "activos" },
    pagina: { filas: h.estado.filas as SemillaDirectorio["pagina"]["filas"], siguiente: null },
    conteo: h.conteo(),
  };
}

// Con un solo alumno, el cuerpo del directorio es su fila (el encabezado dice «Rutina», no «Sin rutina»).
const filaDe = (c: HTMLElement) =>
  c.querySelector(`[data-testid="btn-acciones-alumno-${h.X}"]`)
    ? (c.querySelector('[id="directorio-alumnos-body"]') as HTMLElement | null)
    : null;
const textoDe = (c: HTMLElement, testId: string) => c.querySelector(`[data-testid="${testId}"]`)?.textContent ?? "";

beforeAll(async () => {
  await precargarSupabaseDiferido();
});

describe("GOZS-1561 · directorio de /studio con planes diferidos", () => {
  beforeEach(() => {
    invalidarVistaAlumnos();
    useVistaAlumnos.setState({ porClave: {}, version: 0 });
  });
  // Desmonta aunque una aserción falle, para que un caso no contamine al siguiente.
  let montada: { unmount: () => void } | null = null;
  afterEach(() => {
    montada?.unmount();
    montada = null;
  });

  it("GIVEN X con rutina vigente WHEN el entrenador abre el directorio desde el snapshot THEN la fila muestra la rutina y «Sin rutina» no lo cuenta", () => {
    h.estado.filas = [h.alumnoX];
    const vista = (montada = render(
      <CoachStudioView initialDataset={datasetArranque(h.estado.filas)} userId={h.COACH} userRole="ENTRENADOR" semillaDirectorio={semilla()} />,
    ));
    const c = vista.container;
    const fila = filaDe(c);
    expect(fila).not.toBeNull();
    expect(fila!.textContent).toContain("Fuerza Vigente");
    expect(fila!.textContent).not.toContain("Sin rutina");

    const kpi = textoDe(c, "kpi-sin-rutina");
    expect(kpi).toContain("Todos los alumnos con rutina asignada");
    expect(kpi).not.toContain("Asignales una desde Rutinas");
  });

  it("GIVEN X sin rutina WHEN abre el directorio en frío THEN la fila dice «Sin rutina» y el KPI lo cuenta", () => {
    h.estado.filas = [{ ...h.alumnoX, plan_activo: null }];
    const vista = (montada = render(
      <CoachStudioView initialDataset={datasetArranque(h.estado.filas)} userId={h.COACH} userRole="ENTRENADOR" semillaDirectorio={semilla()} />,
    ));
    const c = vista.container;
    const fila = filaDe(c);
    expect(fila!.textContent).toContain("Sin rutina");
    expect(textoDe(c, "kpi-sin-rutina")).toContain("1 sin rutina");
  });

  it("GIVEN un entrenador con 0 alumnos WHEN abre /studio THEN «Alumnos al día» y «Sin rutina» marcan 0", () => {
    h.estado.filas = [];
    const vista = (montada = render(
      <CoachStudioView initialDataset={datasetArranque([])} userId={h.COACH} userRole="ENTRENADOR" semillaDirectorio={semilla()} />,
    ));
    const c = vista.container;
    expect(textoDe(c, "kpi-alumnos-al-dia").trim()).toBe("0");
    expect(textoDe(c, "kpi-sin-rutina")).toContain("Todos los alumnos con rutina asignada");
  });

  it("TRAMPA (QA ronda 1): GIVEN planes ya cargados sin el plan de X (otra página o rutina de otro entrenador) WHEN aparece X en el directorio THEN la fila muestra su rutina y el KPI no lo cuenta", () => {
    h.estado.filas = [h.alumnoX];
    const vista = (montada = render(
      <CoachStudioView initialDataset={datasetArranque(h.estado.filas, { planes: [] })} userId={h.COACH} userRole="ENTRENADOR" semillaDirectorio={semilla()} />,
    ));
    const c = vista.container;
    expect(filaDe(c)!.textContent).toContain("Fuerza Vigente");
    expect(filaDe(c)!.textContent).not.toContain("Sin rutina");
    expect(textoDe(c, "kpi-sin-rutina")).toContain("Todos los alumnos con rutina asignada");
  });

  it("GIVEN la rutina de X se finalizó en esta sesión (el store la tiene INACTIVO) WHEN la fila todavía trae plan_activo THEN dice «Sin rutina» y el KPI lo cuenta", () => {
    h.estado.filas = [h.alumnoX];
    const finalizado = {
      id: h.alumnoX.plan_activo.id,
      alumno_id: h.X,
      profesor_id: h.COACH,
      nombre: "Fuerza Vigente",
      estado: "INACTIVO",
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-16T00:00:00Z",
    };
    const vista = (montada = render(
      <CoachStudioView initialDataset={datasetArranque(h.estado.filas, { planes: [finalizado] })} userId={h.COACH} userRole="ENTRENADOR" semillaDirectorio={semilla()} />,
    ));
    const c = vista.container;
    expect(filaDe(c)!.textContent).toContain("Sin rutina");
    expect(textoDe(c, "kpi-sin-rutina")).toContain("1 sin rutina");
  });
});
