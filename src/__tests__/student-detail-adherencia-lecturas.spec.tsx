import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// OPT-11 (d) (GOZS-1646): la ficha lee la adherencia (2 lecturas de registro_sesiones con
// select=fecha) una vez por alumno. Que lleguen los días de la rutina cambia el objetivo y recalcula
// el modelo, pero no repite las lecturas.

const sb = vi.hoisted(() => ({ lecturas: [] as Array<{ tabla: string; columnas: string }> }));

vi.mock("@/lib/supabase/client", () => {
  const consulta = (tabla: string) => {
    const q: Record<string, unknown> = {};
    for (const m of ["eq", "gte", "lte", "in", "is", "not", "order", "limit", "or", "neq", "range"]) q[m] = () => q;
    q.select = (columnas: string) => {
      sb.lecturas.push({ tabla, columnas });
      return q;
    };
    q.maybeSingle = async () => ({ data: null, error: null });
    q.single = async () => ({ data: null, error: null });
    q.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) =>
      Promise.resolve({ data: [], error: null }).then(ok, ko);
    return q;
  };
  return {
    supabase: {
      auth: { getUser: async () => ({ data: { user: { id: "coach-1" } } }) },
      from: (tabla: string) => consulta(tabla),
      rpc: async () => ({ data: null, error: null }),
    },
  };
});
vi.mock("@/lib/supabase/browser", () => ({
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_ANON_KEY: "anon",
  createClient: () => ({ from: () => ({ select: () => Promise.resolve({ data: [], error: null }) }) }),
}));
vi.mock("@/lib/reportar-error-app", () => ({ reportarErrorApp: vi.fn().mockResolvedValue(undefined) }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));

import { render } from "@/test-utils/no-demo-literals";
import { StudentDetail } from "@/components/coach/student-detail";
import type { DiaRutina, Perfil, PlanEntrenamiento } from "@/types/database.types";

const ALUMNO = { id: "00000000-0000-4000-8000-000000001646", nombre_completo: "Alumna Real", rol: "ALUMNO" } as Perfil;
const PLAN = { id: "plan-1646", alumno_id: ALUMNO.id, nombre: "Rutina A", estado: "ACTIVA" } as unknown as PlanEntrenamiento;
const DIAS = [
  { id: "d1", plan_id: PLAN.id, nombre_dia: "Día 1", orden: 1 },
  { id: "d2", plan_id: PLAN.id, nombre_dia: "Día 2", orden: 2 },
  { id: "d3", plan_id: PLAN.id, nombre_dia: "Día 3", orden: 3 },
] as unknown as DiaRutina[];

const flush = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};

const lecturasAdherencia = () =>
  sb.lecturas.filter((l) => l.tabla === "registro_sesiones" && l.columnas === "fecha").length;

const ficha = (dias: DiaRutina[]) => (
  <StudentDetail
    alumno={ALUMNO}
    activeTab="rutina_actual"
    onTabChange={vi.fn()}
    onBack={vi.fn()}
    rutinaActiva={PLAN}
    historialPlanes={[PLAN]}
    dias={dias}
    ejerciciosEnRutina={[]}
    ejerciciosCatalogo={[]}
    onOpenHistoricalLoads={vi.fn()}
    onClonarUltimaRutina={vi.fn().mockResolvedValue(null)}
    isOffline={false}
    cuestionario={null}
  />
);

beforeEach(() => {
  sb.lecturas = [];
});

describe("OPT-11 (d) · adherencia de la ficha", () => {
  it("la llegada de los días de rutina no repite las lecturas de adherencia", async () => {
    const v = render(ficha([]));
    await flush();
    expect(lecturasAdherencia()).toBe(2);

    // Llega el árbol de rutinas: el objetivo pasa de 0 a 3 días.
    v.rerender(ficha(DIAS));
    await flush();
    expect(lecturasAdherencia()).toBe(2);
  });
});
