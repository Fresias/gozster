import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Carga de Studio · Agenda montada como sección: el layout ya trae el `userId` validado en el
// servidor, así que al abrir Agenda no hay viaje a Auth antes de las consultas de la grilla.

const red = vi.hoisted(() => {
  const estado = { tablas: [] as string[], getUser: 0 };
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
    rpc: () => Promise.resolve({ data: [], error: null }),
    auth: {
      getUser: async () => {
        estado.getUser++;
        return { data: { user: { id: "00000000-0000-4000-8000-00000000c0ac" } }, error: null };
      },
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
  usePathname: () => "/studio/agenda",
  useSearchParams: () => new URLSearchParams(),
}));

import { render } from "@/test-utils/no-demo-literals";
import { StudioDatosProvider, type DatosStudio } from "@/components/coach/studio-datos";
import { AgendaStudio } from "@/components/coach/studio-secciones";
import { olvidarIdentidadAlumno } from "@/lib/identidad-alumno";
import { limpiarCacheFeriados } from "@/lib/feriados";
import { useClasesStore } from "@/store/use-clases-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";

(globalThis as any).React = React;

const COACH = "00000000-0000-4000-8000-00000000c0ac";

function datosDelLayout(userId: string | null): DatosStudio {
  const dataset: LiveSupabaseDataset = {
    alumnos: [],
    planes: [],
    dias: [],
    ejerciciosEnRutina: [],
    ejercicios: [],
    alumnoActividades: [],
    contrataciones: [],
    planesMembresia: [],
    cobros: [],
    currentUserId: userId,
    currentUserRol: "ENTRENADOR",
    planesCompartidos: [],
    entrenadoresStaff: [],
    datasetError: null,
    planesError: null,
    arbolRutinasPendiente: true,
  };
  return { coachName: "Coach Prueba", userRole: "ENTRENADOR", userId, dataset, estancados: [] };
}

const pedidos = (tabla: string) => red.estado.tablas.filter((t) => t === tabla).length;

beforeEach(() => {
  red.estado.tablas = [];
  red.estado.getUser = 0;
  olvidarIdentidadAlumno();
  limpiarCacheFeriados();
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  useClasesStore.setState({
    vista: "semana",
    clases: [],
    agendaReservas: [],
    profesoresPorClase: {},
    feedbacksPorReserva: {},
    rangoAgenda: null,
    actualizadoAt: null,
    testAhora: null,
    cargando: false,
    error: null,
  });
});

describe("Carga de Studio · Agenda como sección", () => {
  it("GIVEN el layout con el userId validado WHEN se abre Agenda THEN lee la grilla 1 vez y no viaja a Auth", async () => {
    const vista = render(
      <StudioDatosProvider datos={datosDelLayout(COACH)}>
        <AgendaStudio />
      </StudioDatosProvider>,
    );
    await vi.waitFor(() => expect(pedidos("clases")).toBe(1));
    await vi.waitFor(() => expect(useClasesStore.getState().cargando).toBe(false));

    expect(red.estado.getUser).toBe(0);
    for (const tabla of ["reservas", "clases_fijas", "clases_profesores"]) {
      expect(pedidos(tabla), tabla).toBe(1);
    }
    vista.unmount();
  });

  it("GIVEN Agenda recién leída WHEN se sale y se vuelve a entrar enseguida THEN no repite las consultas", async () => {
    const datos = datosDelLayout(COACH);
    const ui = (seccion: React.ReactElement) => <StudioDatosProvider datos={datos}>{seccion}</StudioDatosProvider>;
    const vista = render(ui(<AgendaStudio />));
    await vi.waitFor(() => expect(pedidos("clases")).toBe(1));
    await vi.waitFor(() => expect(useClasesStore.getState().actualizadoAt).not.toBeNull());

    vista.rerender(ui(<p>Otra sección</p>));
    vista.rerender(ui(<AgendaStudio />));
    for (let i = 0; i < 30; i++) await Promise.resolve();

    expect(pedidos("clases")).toBe(1);
    expect(pedidos("reservas")).toBe(1);
    expect(red.estado.getUser).toBe(0);
    vista.unmount();
  });

  it("GIVEN un layout sin userId WHEN se abre Agenda THEN la identidad se resuelve como antes (1 viaje a Auth)", async () => {
    const vista = render(
      <StudioDatosProvider datos={datosDelLayout(null)}>
        <AgendaStudio />
      </StudioDatosProvider>,
    );
    await vi.waitFor(() => expect(pedidos("clases")).toBe(1));

    expect(red.estado.getUser).toBe(1);
    vista.unmount();
  });
});
