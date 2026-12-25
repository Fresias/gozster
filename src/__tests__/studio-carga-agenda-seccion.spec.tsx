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
    // GOZS-1407: la grilla de la Agenda es 1 llamada a `obtener_agenda_rango` (se cuenta como `rpc:<nombre>`).
    rpc: (fn: string) => {
      estado.tablas.push(`rpc:${fn}`);
      return Promise.resolve({
        data: fn === "obtener_agenda_rango" ? { clases: [], reservas: [], profesores: [], feedbacks: [] } : [],
        error: null,
      });
    },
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

import { renderToString } from "react-dom/server";
import { ConDatosServidor } from "@/components/coach/secciones/base";
import { render } from "@/test-utils/no-demo-literals";
import { DatosStudioContext, StudioDatosProvider, type DatosStudio } from "@/components/coach/studio-datos";
import { AgendaStudio } from "@/components/coach/secciones/agenda-studio";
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
  return { coachName: "Coach Prueba", userRole: "ENTRENADOR", userId, dataset };
}

const pedidos = (tabla: string) => red.estado.tablas.filter((t) => t === tabla).length;
const AGENDA = "rpc:obtener_agenda_rango";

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
    await vi.waitFor(() => expect(pedidos(AGENDA)).toBe(1));
    await vi.waitFor(() => expect(useClasesStore.getState().cargando).toBe(false));

    expect(red.estado.getUser).toBe(0);
    expect(pedidos("clases_fijas")).toBe(1);
    for (const tabla of ["clases", "reservas", "clases_profesores", "feedback_clase"]) {
      expect(pedidos(tabla), tabla).toBe(0);
    }
    vista.unmount();
  });

  it("GIVEN Agenda recién leída WHEN se sale y se vuelve a entrar enseguida THEN no repite las consultas", async () => {
    const datos = datosDelLayout(COACH);
    const ui = (seccion: React.ReactElement) => <StudioDatosProvider datos={datos}>{seccion}</StudioDatosProvider>;
    const vista = render(ui(<AgendaStudio />));
    await vi.waitFor(() => expect(pedidos(AGENDA)).toBe(1));
    await vi.waitFor(() => expect(useClasesStore.getState().actualizadoAt).not.toBeNull());

    vista.rerender(ui(<p>Otra sección</p>));
    vista.rerender(ui(<AgendaStudio />));
    for (let i = 0; i < 30; i++) await Promise.resolve();

    expect(pedidos(AGENDA)).toBe(1);
    expect(red.estado.getUser).toBe(0);
    vista.unmount();
  });

  it("GIVEN un layout sin userId WHEN se abre Agenda THEN la identidad se resuelve como antes (1 viaje a Auth)", async () => {
    const vista = render(
      <StudioDatosProvider datos={datosDelLayout(null)}>
        <AgendaStudio />
      </StudioDatosProvider>,
    );
    await vi.waitFor(() => expect(pedidos(AGENDA)).toBe(1));

    expect(red.estado.getUser).toBe(1);
    vista.unmount();
  });

  it("GIVEN el prerender WHEN se arma el HTML de Agenda THEN sale el esqueleto por «solo navegador», sin la grilla ni tramos ocultos (GOZS-1598)", () => {
    const html = renderToString(
      <DatosStudioContext.Provider value={{ __localFirst: true, datos: null, promesa: null }}>
        <ConDatosServidor>
          <AgendaStudio />
        </ConDatosServidor>
      </DatosStudioContext.Provider>,
    );

    // El digest lo escribe Next; acá React deja el mensaje de `BailoutToCSRError`.
    expect(html.includes("Bail out to client-side rendering: Agenda")).toBe(true);
    expect(html.includes('data-testid="studio-loading-skeleton"')).toBe(true);
    expect(/id="S:/.test(html)).toBe(false);
    expect(html.includes("<h1")).toBe(false);
  });
});
