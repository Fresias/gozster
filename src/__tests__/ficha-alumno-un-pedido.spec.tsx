import * as React from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// OPT-03 (GOZS-1654): abrir la ficha del alumno hace 1 pedido (`rpc/ficha_alumno`), el historial pagina con
// el cursor y el panel de clases fijas pide 1 vez (`rpc/clases_fijas_alumno`) recién al abrir su pestaña.

const red = vi.hoisted(() => {
  const estado = {
    tablas: [] as string[],
    rpc: [] as Array<[string, unknown]>,
    respuestasRpc: {} as Record<string, unknown | ((args: unknown) => unknown)>,
    erroresRpc: {} as Record<string, { code: string; message: string }>,
  };
  const builder = (tabla: string) => {
    estado.tablas.push(tabla);
    const b: any = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") {
            return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
              Promise.resolve({ data: [], error: null }).then(res, rej);
          }
          return () => b;
        },
      },
    );
    return b;
  };
  const cliente = {
    from: (tabla: string) => builder(tabla),
    rpc: (nombre: string, args?: unknown) => {
      estado.rpc.push([nombre, args]);
      const error = estado.erroresRpc[nombre] ?? null;
      const r = estado.respuestasRpc[nombre];
      const data = typeof r === "function" ? (r as (a: unknown) => unknown)(args) : (r ?? null);
      return Promise.resolve({ data: error ? null : data, error });
    },
    auth: { getUser: async () => ({ data: { user: { id: "00000000-0000-4000-8000-0000001654c1" } }, error: null }) },
    channel: () => {
      const ch: any = { on: () => ch, subscribe: () => ch };
      return ch;
    },
    removeChannel: () => Promise.resolve(),
  };
  return { estado, cliente };
});

vi.mock("@/lib/supabase/client", () => ({ supabase: red.cliente, createClient: () => red.cliente }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => red.cliente }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));

import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { IslaAdministrativa } from "@/components/coach/student-detail/islas/isla-administrativa";
import { ClasesFijasPanel } from "@/components/coach/clases-fijas-panel";
import { precargarSupabaseDiferido } from "@/__tests__/helpers/supabase-diferido";
import type { DiaRutina, EjercicioEnRutina } from "@/types/database.types";

const COACH = "00000000-0000-4000-8000-0000001654c1";
const ALUMNO = "00000000-0000-4000-8000-0000001654a1";
const PLAN_ALUMNO = "40000000-0000-4000-8000-000000165401";
const PLAN_OTRO = "40000000-0000-4000-8000-000000165499";

const sesion = (i: number) => ({
  sesion: { id: `s-${i}`, alumno_id: ALUMNO, fecha: new Date(Date.UTC(2026, 11, 1) - i * 86_400_000).toISOString() },
  series: [{ id: `r-${i}`, sesion_id: `s-${i}`, numero_serie: 1, peso_kg: 100, reps_hechas: 5, ejercicioNombre: "Sentadilla" }],
});

const diaOtro = { id: "d-otro", plan_id: PLAN_OTRO, nombre: "Día otro", orden: 1 } as unknown as DiaRutina;
const eerOtro = { id: "e-otro", dia_id: "d-otro", orden: 1 } as unknown as EjercicioEnRutina;

function respuestaFicha(pagina: number[], siguiente: { fecha: string; id: string } | null) {
  return {
    historial: { filas: pagina.map(sesion), siguiente },
    adherencia: { fechas: ["2026-11-30T10:00:00Z"], primera: "2026-01-01T10:00:00Z" },
    cuestionario: null,
    cuestionario_requerido: true,
    rutinas: {
      dias: [{ id: "d-1", plan_id: PLAN_ALUMNO, nombre: "Día 1", orden: 1 }],
      ejercicios_en_rutina: [{ id: "e-1", dia_id: "d-1", orden: 1 }],
    },
  };
}

// Vacía la cola de microtareas: las respuestas del cliente falso ya están resueltas.
const flush = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};

beforeAll(async () => {
  await precargarSupabaseDiferido();
});

beforeEach(() => {
  red.estado.tablas = [];
  red.estado.rpc = [];
  red.estado.respuestasRpc = {};
  red.estado.erroresRpc = {};
  useCoachStudioStore.setState({
    isLiveDatabase: true,
    currentUserId: COACH,
    historialCargas: {},
    fichaAlumno: {},
    dias: [diaOtro],
    ejerciciosEnRutina: [eerOtro],
    arbolRutinasPendiente: true,
  });
});

describe("OPT-03 · abrir la ficha hace un solo pedido", () => {
  it("cargarFichaAlumno hace exactamente 1 pedido a rpc/ficha_alumno y ninguna lectura de tabla", async () => {
    red.estado.respuestasRpc.ficha_alumno = respuestaFicha([1, 2, 3], { fecha: "x", id: "s-3" });
    await useCoachStudioStore.getState().cargarFichaAlumno(ALUMNO);

    expect(red.estado.rpc.map(([n]) => n)).toEqual(["ficha_alumno"]);
    expect(red.estado.rpc[0]![1]).toEqual({ p_alumno_id: ALUMNO });
    expect(red.estado.tablas).toEqual([]);
    const s = useCoachStudioStore.getState();
    expect(s.historialCargas[ALUMNO]!.map((e) => e.sesion.id)).toEqual(["s-1", "s-2", "s-3"]);
    expect(s.fichaAlumno[ALUMNO]).toMatchObject({ estado: "listo", cuestionarioRequerido: true });
    expect(s.fichaAlumno[ALUMNO]!.adherencia!.fechas).toEqual(["2026-11-30T10:00:00Z"]);
  });

  it("la ficha no marca el árbol global como cargado", async () => {
    red.estado.respuestasRpc.ficha_alumno = respuestaFicha([1], null);
    await useCoachStudioStore.getState().cargarFichaAlumno(ALUMNO);

    const s = useCoachStudioStore.getState();
    // Los días del alumno se suman y los de otros planes siguen; el árbol sigue pendiente para Rutinas.
    expect(s.dias.map((d) => d.id).sort()).toEqual(["d-1", "d-otro"]);
    expect(s.ejerciciosEnRutina.map((e) => e.id).sort()).toEqual(["e-1", "e-otro"]);
    expect(s.arbolRutinasPendiente).toBe(true);
  });

  it("releer la ficha reemplaza los días de sus planes sin duplicarlos", async () => {
    red.estado.respuestasRpc.ficha_alumno = respuestaFicha([1], null);
    await useCoachStudioStore.getState().cargarFichaAlumno(ALUMNO);
    await useCoachStudioStore.getState().cargarFichaAlumno(ALUMNO);
    const s = useCoachStudioStore.getState();
    expect(s.dias.filter((d) => d.id === "d-1")).toHaveLength(1);
    expect(s.ejerciciosEnRutina.filter((e) => e.id === "e-1")).toHaveLength(1);
  });

  it("dos aperturas simultáneas comparten el mismo pedido", async () => {
    red.estado.respuestasRpc.ficha_alumno = respuestaFicha([1], null);
    await Promise.all([
      useCoachStudioStore.getState().cargarFichaAlumno(ALUMNO),
      useCoachStudioStore.getState().cargarFichaAlumno(ALUMNO),
    ]);
    expect(red.estado.rpc).toHaveLength(1);
  });

  it("un entrenador ajeno (42501) queda en error sin acceso, sin datos de otra ficha", async () => {
    red.estado.erroresRpc.ficha_alumno = { code: "42501", message: "Sin acceso a la ficha de este alumno" };
    await useCoachStudioStore.getState().cargarFichaAlumno(ALUMNO);
    const s = useCoachStudioStore.getState();
    expect(s.fichaAlumno[ALUMNO]).toMatchObject({ estado: "error", sinAcceso: true });
    expect(s.historialCargas[ALUMNO]).toBeUndefined();
  });

  it("fuera de modo en vivo no pide nada", async () => {
    useCoachStudioStore.setState({ isLiveDatabase: false });
    await useCoachStudioStore.getState().cargarFichaAlumno(ALUMNO);
    expect(red.estado.rpc).toEqual([]);
  });
});

describe("OPT-03 · el historial trae más por scroll con el cursor", () => {
  it("cargarMasHistorial pide la página siguiente con solo_historial y la suma sin repetir", async () => {
    const cursor = { fecha: "2026-11-21T00:00:00Z", id: "s-10" };
    red.estado.respuestasRpc.ficha_alumno = respuestaFicha([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], cursor);
    await useCoachStudioStore.getState().cargarFichaAlumno(ALUMNO);

    red.estado.respuestasRpc.ficha_alumno = { historial: { filas: [10, 11, 12].map(sesion), siguiente: null } };
    await useCoachStudioStore.getState().cargarMasHistorial(ALUMNO);

    expect(red.estado.rpc[1]).toEqual([
      "ficha_alumno",
      { p_alumno_id: ALUMNO, p_sesiones: { limite: null, cursor, solo_historial: true } },
    ]);
    const s = useCoachStudioStore.getState();
    expect(s.historialCargas[ALUMNO]!.map((e) => e.sesion.id)).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((i) => `s-${i}`),
    );
    expect(s.fichaAlumno[ALUMNO]!.siguiente).toBeNull();
    // La adherencia y el cuestionario de la primera página no se pierden.
    expect(s.fichaAlumno[ALUMNO]!.cuestionarioRequerido).toBe(true);

    // Sin más páginas no se pide nada.
    await useCoachStudioStore.getState().cargarMasHistorial(ALUMNO);
    expect(red.estado.rpc).toHaveLength(2);
  });

  it("si la página siguiente falla, conserva lo cargado y marca el error para reintentar", async () => {
    const cursor = { fecha: "2026-11-21T00:00:00Z", id: "s-2" };
    red.estado.respuestasRpc.ficha_alumno = respuestaFicha([1, 2], cursor);
    await useCoachStudioStore.getState().cargarFichaAlumno(ALUMNO);
    red.estado.erroresRpc.ficha_alumno = { code: "XX000", message: "boom" };
    await useCoachStudioStore.getState().cargarMasHistorial(ALUMNO);
    const s = useCoachStudioStore.getState();
    expect(s.historialCargas[ALUMNO]).toHaveLength(2);
    expect(s.fichaAlumno[ALUMNO]).toMatchObject({ errorMas: true, cargandoMas: false, siguiente: cursor });
  });
});

describe("OPT-03 · las clases fijas se piden al abrir su pestaña", () => {
  const isla = () => (
    <IslaAdministrativa
      isCollapsed={false}
      onToggleCollapse={vi.fn()}
      ocultarFinanzas={false}
      clasesFijasNode={<ClasesFijasPanel alumnoId={ALUMNO} />}
    />
  );

  it("no pide nada al montar la ficha; 1 pedido al abrir la pestaña y no se repite al volver", async () => {
    red.estado.respuestasRpc.clases_fijas_alumno = {
      fijas: [{ id: "f-1", horario_id: "h-1", actividad: "FUNCIONAL", dia_semana: 1, hora_inicio: "18:00:00" }],
      cupo: [],
    };
    const r = render(isla());
    await flush();
    expect(red.estado.rpc).toEqual([]);
    expect(red.estado.tablas).toEqual([]);
    expect(r.queryByTestId("clases-fijas-panel")).toBeNull();

    fireEvent.click(r.getByText("Más gestión de la membresía").closest("button")!);
    fireEvent.click(r.getByRole("tab", { name: /Contratación/ }));
    await flush();
    expect(red.estado.rpc.map(([n]) => n)).toEqual(["clases_fijas_alumno"]);
    expect(r.getByTestId("clases-fijas-panel").textContent).toContain("Lunes 18:00 · FUNCIONAL");
    // Los horarios de referencia se leen una vez por sesión, no por ficha.
    expect(red.estado.tablas).toEqual(["clases_horario"]);

    fireEvent.click(r.getByRole("tab", { name: /Equipo/ }));
    fireEvent.click(r.getByRole("tab", { name: /Contratación/ }));
    await flush();
    expect(red.estado.rpc.map(([n]) => n)).toEqual(["clases_fijas_alumno"]);
  });
});
