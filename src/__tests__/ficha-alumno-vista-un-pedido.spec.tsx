import * as React from "react";
import { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// OPT-03 (GOZS-1654), Gherkin 1 en la vista real: con un alumno seleccionado (`?alumno=`) en modo vivo,
// `CoachStudioView` pide la ficha con 1 `rpc/ficha_alumno` y no lee las tablas que reemplaza. Si la vista
// vuelve a `asegurarArbolRutinas` + `loadHistorialCargasAlumno`, este spec falla.

const url = vi.hoisted(() => ({ params: new URLSearchParams() }));
const red = vi.hoisted(() => {
  const estado = { tablas: [] as string[], rpc: [] as string[], selects: [] as string[] };
  const builder = (tabla: string) => {
    estado.tablas.push(tabla);
    const b: any = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") {
            return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
              Promise.resolve({ data: [], error: null, count: 0 }).then(res, rej);
          }
          return (...args: unknown[]) => {
            if (prop === "select") estado.selects.push(`${tabla}:${String(args[0] ?? "*")}`);
            return b;
          };
        },
      },
    );
    return b;
  };
  const respuestaFicha = {
    historial: { filas: [], siguiente: null },
    adherencia: { fechas: [], primera: null },
    cuestionario: null,
    cuestionario_requerido: false,
    rutinas: { dias: [], ejercicios_en_rutina: [] },
  };
  const cliente = {
    from: (tabla: string) => builder(tabla),
    rpc: (nombre: string) => {
      estado.rpc.push(nombre);
      return Promise.resolve({ data: nombre === "ficha_alumno" ? respuestaFicha : null, error: null });
    },
    auth: {
      getUser: async () => ({ data: { user: { id: "00000000-0000-4000-8000-0000001654c1" } }, error: null }),
      getSession: async () => ({ data: { session: null }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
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
  useSearchParams: () => url.params,
}));
// La ficha va diferida (next/dynamic); acá se usa la directa para que monte en el mismo render.
vi.mock("@/components/coach/student-detail-diferida", async () => {
  const { StudentDetail } = await import("@/components/coach/student-detail");
  return { StudentDetailDiferida: StudentDetail, precargarFichaAlumno: () => {} };
});

import { render } from "@/test-utils/no-demo-literals";
import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useChatStore } from "@/store/use-chat-store";
import { precargarSupabaseDiferido } from "@/__tests__/helpers/supabase-diferido";
import type { Perfil, PlanEntrenamiento } from "@/types/database.types";

const COACH = "00000000-0000-4000-8000-0000001654c1";
const ALUMNO = "00000000-0000-4000-8000-0000001654a1";
const alumno = {
  id: ALUMNO,
  nombre_completo: "Alumna Ficha 1654",
  email: "alumna1654@ficticio.ar",
  rol: "ALUMNO",
  estado_membresia: "ACTIVA",
  profesor_asignado_id: COACH,
  fecha_baja: null,
  created_at: "2026-10-01T00:00:00Z",
  updated_at: "2026-10-01T00:00:00Z",
} as unknown as Perfil;
const plan = {
  id: "40000000-0000-4000-8000-000000165401",
  alumno_id: ALUMNO,
  profesor_id: COACH,
  nombre: "Fuerza 1654",
  estado: "ACTIVO",
  created_at: "2026-10-01T00:00:00Z",
  updated_at: "2026-10-01T00:00:00Z",
} as unknown as PlanEntrenamiento;

// Lo que la ficha leía antes por su cuenta y ahora llega en `ficha_alumno`. De `perfiles` la ficha leía
// `cuestionario_requerido`; la vista sigue leyendo el rol propio al montar, que no es de la ficha.
const TABLAS_REEMPLAZADAS = [
  "dias_rutina",
  "ejercicios_en_rutina",
  "registro_sesiones",
  "alumno_cuestionario_inicial",
  "clases_fijas",
  "clases_horario",
];

const flush = async () => {
  for (let i = 0; i < 60; i++) await Promise.resolve();
};

beforeAll(async () => {
  await precargarSupabaseDiferido();
  // El store baja el servicio de la ficha con import() (fuera del JS inicial); se precarga para que el
  // flush por microtareas alcance, como con el cliente diferido.
  await import("@/services/ficha-alumno-service");
});

beforeEach(() => {
  red.estado.tablas = [];
  red.estado.rpc = [];
  red.estado.selects = [];
  url.params = new URLSearchParams(`alumno=${ALUMNO}`);
  // Staff ya en memoria (decisión del PM: la ficha solo la pide si está vacía).
  useChatStore.setState({ staffCoaches: [{ id: COACH, nombre: "Coach", rol: "ENTRENADOR", esStaff: true }] });
  useCoachStudioStore.setState({
    isLiveDatabase: true,
    currentUserId: COACH,
    currentUserRol: "ENTRENADOR",
    alumnos: [alumno],
    planes: [plan],
    planesPendientes: false,
    arbolRutinasPendiente: true,
    dias: [],
    ejerciciosEnRutina: [],
    historialCargas: {},
    fichaAlumno: {},
  });
});

let desmontar: (() => void) | null = null;
afterEach(async () => {
  desmontar?.();
  desmontar = null;
  await act(async () => {
    await flush();
  });
});

async function abrirFicha() {
  const r = render(<CoachStudioView />);
  desmontar = r.unmount;
  await act(async () => {
    await flush();
  });
  return r;
}

describe("OPT-03 · la vista de Studio abre la ficha con un solo pedido", () => {
  it("GIVEN un alumno propio seleccionado WHEN se abre su ficha THEN 1 rpc/ficha_alumno y ninguna lectura reemplazada", async () => {
    await abrirFicha();

    expect(red.estado.rpc.filter((n) => n === "ficha_alumno")).toHaveLength(1);
    expect(red.estado.rpc).not.toContain("cupo_clases_alumno");
    expect(red.estado.rpc).not.toContain("clases_fijas_alumno");
    for (const tabla of TABLAS_REEMPLAZADAS) {
      expect(red.estado.tablas, tabla).not.toContain(tabla);
    }
    expect(red.estado.selects.filter((x) => x.startsWith("perfiles:") && x.includes("cuestionario_requerido"))).toEqual([]);
    // La ficha guardó lo que llegó, sin marcar el árbol global como cargado.
    const s = useCoachStudioStore.getState();
    expect(s.fichaAlumno[ALUMNO]?.estado).toBe("listo");
    expect(s.arbolRutinasPendiente).toBe(true);
  });

  it("GOZS-1595: con la ficha abierta, un sync que deja las rutinas pendientes relee la ficha una sola vez", async () => {
    await abrirFicha();
    expect(red.estado.rpc.filter((n) => n === "ficha_alumno")).toHaveLength(1);

    await act(async () => {
      useCoachStudioStore.setState({ planesPendientes: true });
      await flush();
    });
    expect(red.estado.rpc.filter((n) => n === "ficha_alumno")).toHaveLength(2);

    // Que las rutinas vuelvan a quedar al día no dispara otra lectura de la ficha.
    await act(async () => {
      useCoachStudioStore.setState({ planesPendientes: false });
      await flush();
    });
    expect(red.estado.rpc.filter((n) => n === "ficha_alumno")).toHaveLength(2);
  });
});
