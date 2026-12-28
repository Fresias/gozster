import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1299: el dataset de Studio llega una vez (layout) y se vuelca a los stores una vez.
// Cambiar de sección y volver no vuelve a pedir datos ni pisa lo que cambió mientras tanto.

const red = vi.hoisted(() => {
  const estado = { llamadas: [] as string[], rpc: [] as string[] };
  const builder = (tabla: string) => {
    estado.llamadas.push(tabla);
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
    rpc: (nombre: string) => {
      estado.rpc.push(nombre);
      return Promise.resolve({ data: [], error: null });
    },
    auth: { getUser: async () => ({ data: { user: { id: "00000000-0000-4000-8000-00000000c0ac" } }, error: null }) },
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

import { render } from "@/test-utils/no-demo-literals";
import { StudioDatosProvider, useDatasetVivo, type DatosStudio } from "@/components/coach/studio-datos";
import { InicioStudio } from "@/components/coach/secciones/inicio-studio";
import { RutinasStudio } from "@/components/coach/secciones/rutinas-studio";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { useRestoDatasetStudio } from "@/lib/studio-hidratacion";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import type { Perfil, PlanEntrenamiento } from "@/types/database.types";

(globalThis as any).React = React;

const COACH = "00000000-0000-4000-8000-00000000c0ac";

const alumno = (id: string, nombre: string): Perfil =>
  ({
    id,
    nombre_completo: nombre,
    email: `${id}@correo.test`,
    rol: "ALUMNO",
    estado_membresia: "ACTIVA",
    profesor_asignado_id: COACH,
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-01T00:00:00Z",
  }) as unknown as Perfil;

const plantilla = (id: string, nombre: string): PlanEntrenamiento =>
  ({
    id,
    nombre,
    profesor_id: COACH,
    alumno_id: null,
    tipo: "PLANTILLA",
    estado: "ACTIVO",
    tags: [],
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-01T00:00:00Z",
  }) as unknown as PlanEntrenamiento;

function datosDelLayout(): DatosStudio {
  const dataset: LiveSupabaseDataset = {
    alumnos: [alumno("11111111-1111-4111-8111-111111111101", "Ana Torres")],
    planes: [plantilla("22222222-2222-4222-8222-222222222201", "Fuerza base")],
    dias: [],
    ejerciciosEnRutina: [],
    ejercicios: [],
    alumnoActividades: [],
    contrataciones: [],
    planesMembresia: [],
    cobros: [],
    currentUserId: COACH,
    currentUserRol: "ENTRENADOR",
    planesCompartidos: [],
    entrenadoresStaff: [],
    datasetError: null,
    planesError: null,
    arbolRutinasPendiente: true,
  };
  return { coachName: "Coach Prueba", userRole: "ENTRENADOR", userId: COACH, dataset };
}

const pedidosDelDataset = () =>
  red.estado.llamadas.filter((t) => ["perfiles", "planes_entrenamiento", "dias_rutina", "ejercicios"].includes(t));

async function vaciar() {
  for (let i = 0; i < 30; i++) await Promise.resolve();
}

beforeEach(() => {
  red.estado.llamadas = [];
  red.estado.rpc = [];
  useCoachStudioStore.setState({ isLiveDatabase: false, alumnos: [], planes: [] });
  useRestoDatasetStudio.setState({ resto: null });
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
});

describe("GOZS-1299 · Studio hidrata el dataset una sola vez", () => {
  it("GIVEN Studio cargado WHEN voy a Rutinas y vuelvo a Inicio THEN no se piden datos de nuevo ni se pisa lo que cambió", async () => {
    const datos = datosDelLayout();
    const ui = (seccion: React.ReactElement) => <StudioDatosProvider datos={datos}>{seccion}</StudioDatosProvider>;
    const vista = render(ui(<InicioStudio />));
    await vi.waitFor(() => expect(useCoachStudioStore.getState().isLiveDatabase).toBe(true));
    await vaciar();
    expect(vista.container.textContent).toContain("Ana Torres");
    // GOZS-1403: el árbol días → ejercicios es lazy (Inicio no consulta dias_rutina).
    expect(pedidosDelDataset()).toEqual([]);

    // Mientras tanto el entrenador da de alta a un alumno (el store es la fuente viva).
    useCoachStudioStore.setState((s) => ({
      alumnos: [...s.alumnos, alumno("11111111-1111-4111-8111-111111111102", "Bruno Díaz")],
    }));

    vista.rerender(ui(<RutinasStudio />));
    await vaciar();
    expect(vista.container.textContent).toContain("Fuerza base");
    // OPT-15 (GOZS-1667): entrar a Rutinas no baja el árbol días → ejercicios; se pide por plan al abrirlo.
    expect(pedidosDelDataset()).toEqual([]);

    // La vista hidrata en un setTimeout(0): con timers falsos se corre ese timer y no una espera fija.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      vista.rerender(ui(<InicioStudio />));
      await vaciar();
      vi.runOnlyPendingTimers();
      await vaciar();
    } finally {
      vi.useRealTimers();
    }

    expect(useCoachStudioStore.getState().alumnos.map((a) => a.nombre_completo)).toEqual(["Ana Torres", "Bruno Díaz"]);
    expect(vista.container.textContent).toContain("Bruno Díaz");
    expect(pedidosDelDataset()).toEqual([]);
    vista.unmount();
  });

  it("GIVEN un dataset nuevo (router.refresh) WHEN llega al layout THEN sí se vuelve a volcar", async () => {
    const primero = datosDelLayout();
    const vista = render(
      <StudioDatosProvider datos={primero}>
        <InicioStudio />
      </StudioDatosProvider>,
    );
    await vi.waitFor(() => expect(useCoachStudioStore.getState().isLiveDatabase).toBe(true));
    const fresco = datosDelLayout();
    fresco.dataset = { ...fresco.dataset, alumnos: [alumno("11111111-1111-4111-8111-111111111103", "Carla Ruiz")] };
    vista.rerender(
      <StudioDatosProvider datos={fresco}>
        <InicioStudio />
      </StudioDatosProvider>,
    );
    await vi.waitFor(() =>
      expect(useCoachStudioStore.getState().alumnos.map((a) => a.nombre_completo)).toEqual(["Carla Ruiz"]),
    );
    vista.unmount();
  });

  it("GIVEN la Biblioteca dentro de Studio WHEN cambia el dataset THEN lo escribe en el store compartido y sobrevive al cambio de sección", async () => {
    const datos = datosDelLayout();
    let actualizar: ((a: React.SetStateAction<LiveSupabaseDataset>) => void) | null = null;
    function Sonda() {
      const [ds, set] = useDatasetVivo(datos.dataset);
      actualizar = set;
      return <p>{ds.planes.map((p) => p.nombre).join(" · ")}</p>;
    }
    const ui = (seccion: React.ReactElement) => <StudioDatosProvider datos={datos}>{seccion}</StudioDatosProvider>;
    const vista = render(ui(<Sonda />));
    await vi.waitFor(() => expect(useRestoDatasetStudio.getState().resto).not.toBeNull());
    await vaciar();

    actualizar!((prev) => ({
      ...prev,
      planes: [...prev.planes, plantilla("22222222-2222-4222-8222-222222222202", "Hipertrofia")],
      planesCompartidos: [
        { id: "pc-1", plan_id: "22222222-2222-4222-8222-222222222202", profesor_id: "otro", compartido_por: COACH, created_at: "" },
      ] as LiveSupabaseDataset["planesCompartidos"],
    }));
    await vaciar();
    expect(vista.container.textContent).toContain("Fuerza base · Hipertrofia");
    // Inicio lee el store de Studio: la plantilla nueva ya está ahí.
    expect(useCoachStudioStore.getState().planes.map((p) => p.nombre)).toEqual(["Fuerza base", "Hipertrofia"]);

    // Otra sección y vuelta: la Biblioteca no vuelve a la foto del layout.
    vista.rerender(ui(<p>Agenda</p>));
    vista.rerender(ui(<Sonda />));
    await vaciar();
    expect(vista.container.textContent).toContain("Fuerza base · Hipertrofia");
    expect(useRestoDatasetStudio.getState().resto?.planesCompartidos).toHaveLength(1);
    expect(pedidosDelDataset().filter((t) => t !== "dias_rutina")).toEqual([]);
    vista.unmount();
  });
});
