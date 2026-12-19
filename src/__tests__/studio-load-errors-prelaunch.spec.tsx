import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { RutinasLibrary } from "@/components/coach/rutinas-library";
import {
  fetchPlanesYCompartidosLazy,
  syncStudioDesdeSupabase,
  type LiveSupabaseDataset,
} from "@/services/alumnos-service";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { fireEvent, render } from "@/test-utils/no-demo-literals";

type Res = { data: unknown; error: unknown };

/** Cliente Supabase mínimo: cada tabla y RPC resuelve a un resultado fijo; los métodos de filtro encadenan. */
function crearCliente(tablas: Record<string, Res>, syncRes?: Res) {
  return {
    rpc: vi.fn(async (fn: string) => {
      if (fn === "sync_studio") {
        return (
          syncRes ?? {
            data: {
              sin_cambios: false,
              versiones: { perfil: "v1", staff: "v1", planes_membresia: "v1", directorio: "v1", catalogo: "v1" },
              bloques: {
                perfil: { user_id: "coach-1", rol: "ENTRENADOR", nombre_completo: "Coach", acceso_financiero: false },
                staff: [],
                planes_membresia: [],
                directorio_p1: { filas: (tablas.perfiles?.data as unknown[]) ?? [], siguiente: null },
                contadores: { todos: 0, activos: 0, nuevos: 0, al_dia: 0, pendiente: 0, debe: 0, inactivos: 0, baja: 0 },
              },
            },
            error: tablas.perfiles?.error ?? null,
          }
        );
      }
      // GOZS-1658 (OPT-15): la lista de planes sale de `vista_planes_rutinas`; responde lo de planes_entrenamiento.
      if (fn === "vista_planes_rutinas") {
        const planes = tablas.planes_entrenamiento ?? { data: [], error: null };
        return { data: planes.error ? null : { planes: planes.data ?? [] }, error: planes.error };
      }
      return { data: [], error: null };
    }),
    from: vi.fn((tabla: string) => {
      const res = tablas[tabla] ?? { data: [], error: null };
      const builder: any = {
        then: (ok: (r: Res) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(res).then(ok, ko),
      };
      for (const m of ["select", "or", "eq", "in", "order"]) builder[m] = () => builder;
      return builder;
    }),
  } as any;
}

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));

// Cliente por defecto del servicio (usado por el store y por RutinasLibrary.recargar): reemplazable por test.
const clienteDefault = vi.hoisted(() => ({ actual: null as any }));
vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    from: (tabla: string) => clienteDefault.actual.from(tabla),
    rpc: (fn: string, args?: unknown) => clienteDefault.actual.rpc(fn, args),
  },
}));

const alumno = { id: "al-1", nombre_completo: "Alumno Uno", rol: "ALUMNO" };
const plan = { id: "plan-1", alumno_id: "al-1", nombre: "Plan" };
const errorPg = { code: "PGRST301", message: "JWT expired" };

function datasetVacio(extra: Partial<LiveSupabaseDataset> = {}): LiveSupabaseDataset {
  return {
    alumnos: [],
    planes: [],
    dias: [],
    ejerciciosEnRutina: [],
    ejercicios: [],
    currentUserId: "coach-1",
    currentUserRol: "ENTRENADOR",
    ...extra,
  };
}

describe("GOZS-896: errores de carga de alumnos y rutinas en Coach Studio", () => {
  beforeEach(() => {
    clienteDefault.actual = crearCliente({});
    useCoachStudioStore.setState(useCoachStudioStore.getInitialState(), true);
  });
  afterEach(() => vi.restoreAllMocks());

  describe("syncStudioDesdeSupabase y fetchPlanesYCompartidosLazy", () => {
    it("GIVEN error en sync_studio THEN datasetError poblado y alumnos=[] (sin datos demo)", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const sync = await syncStudioDesdeSupabase(
        crearCliente({ perfiles: { data: null, error: errorPg } }),
      );
      expect(sync.ok).toBe(false);
      expect(sync.dataset.datasetError).toBeTruthy();
      expect(sync.dataset.alumnos).toEqual([]);
      expect(sync.dataset.planes).toEqual([]);
      expect(sync.dataset.ejercicios).toEqual([]);
    });

    it("GIVEN error en planes_entrenamiento THEN planesError poblado y planes=[]", async () => {
      const res = await fetchPlanesYCompartidosLazy(
        { userId: "coach-1", userRol: "ENTRENADOR" },
        crearCliente({ planes_entrenamiento: { data: null, error: errorPg } }),
      );
      expect(res.planesError).toBeTruthy();
      expect(res.planes).toEqual([]);
    });

    it("GIVEN carga exitosa THEN datasetError y planesError son null", async () => {
      const sync = await syncStudioDesdeSupabase(
        crearCliente({ perfiles: { data: [alumno], error: null } }),
      );
      const planesRes = await fetchPlanesYCompartidosLazy(
        { userId: "coach-1", userRol: "ENTRENADOR" },
        crearCliente({ planes_entrenamiento: { data: [plan], error: null } }),
      );
      expect(sync.dataset.datasetError).toBeNull();
      expect(sync.dataset.alumnos).toEqual([alumno]);
      expect(planesRes.planesError).toBeNull();
      expect(planesRes.planes).toEqual([plan]);
    });

    it("GIVEN base vacía real sin errores THEN datasetError y planesError son null", async () => {
      const sync = await syncStudioDesdeSupabase(crearCliente({}));
      expect(sync.dataset.alumnos).toEqual([]);
      expect(sync.dataset.planes).toEqual([]);
      expect(sync.dataset.datasetError).toBeNull();
      expect(sync.dataset.planesError).toBeNull();
    });

    it("GIVEN excepción de conexión THEN datasetError no es nulo y alumnos=[]", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const sync = await syncStudioDesdeSupabase({
        rpc: () => {
          throw new Error("Failed to fetch");
        },
      } as any);
      expect(sync.dataset.datasetError).toBeTruthy();
      expect(sync.dataset.alumnos).toEqual([]);
    });
  });

  describe("RutinasLibrary", () => {
    it("GIVEN planesError y planes=[] THEN muestra alerta (no empty state) y Reintentar recarga planes", async () => {
      const { getByTestId, queryByTestId } = render(
        <RutinasLibrary
          initialDataset={datasetVacio({ planesError: "No se pudieron cargar las rutinas." })}
          defaultSubTab="plantillas"
        />,
      );
      const alerta = getByTestId("rutinas-load-error");
      expect(alerta.getAttribute("role")).toBe("alert");
      expect(alerta.textContent).toContain("No se pudieron cargar las rutinas");
      expect(queryByTestId("empty-state-plantillas")).toBeNull();

      expect(clienteDefault.actual.rpc).not.toHaveBeenCalledWith("vista_planes_rutinas", undefined);
      fireEvent.click(getByTestId("btn-reintentar-carga-rutinas"));
      await vi.waitFor(() => {
        expect(clienteDefault.actual.rpc).toHaveBeenCalledWith("vista_planes_rutinas", undefined);
      });
    });

    it("GOZS-1658 · GIVEN la lista con conteos y sin árbol cargado WHEN se dibuja la tarjeta THEN muestra días y ejercicios de la RPC; sin conteos, los cuenta del árbol", () => {
      const base = { profesor_id: "coach-1", alumno_id: null, estado: "ACTIVO", tipo: "PLANTILLA", tags: [], created_at: "2026-12-01T00:00:00Z" };
      const { container } = render(
        <RutinasLibrary
          initialDataset={datasetVacio({
            planes: [
              { ...base, id: "p-conteos", nombre: "Con conteos", dias_count: 4, ejercicios_count: 24 },
              { ...base, id: "p-arbol", nombre: "Sin conteos" },
            ] as never,
            dias: [{ id: "d-1", plan_id: "p-arbol", nombre: "Día 1", orden: 1 }] as never,
            ejerciciosEnRutina: [
              { id: "e-1", dia_id: "d-1", orden: 1 },
              { id: "e-2", dia_id: "d-1", orden: 2 },
            ] as never,
          })}
          defaultSubTab="plantillas"
        />,
      );
      const texto = container.textContent ?? "";
      expect(texto).toContain("4 días24 ejercicios");
      expect(texto).toContain("1 día2 ejercicios");
    });

    it("GIVEN planesError null y planes=[] THEN conserva el empty state habitual", () => {
      const { getByTestId, queryByTestId } = render(
        <RutinasLibrary initialDataset={datasetVacio({ planesError: null })} defaultSubTab="plantillas" />,
      );
      expect(getByTestId("empty-state-plantillas")).toBeTruthy();
      expect(queryByTestId("rutinas-load-error")).toBeNull();
    });
  });

  describe("CoachStudioView", () => {
    it("GIVEN datasetError y 0 alumnos THEN muestra banner role=alert con Reintentar", () => {
      const { getByTestId } = render(
        <CoachStudioView initialDataset={datasetVacio({ datasetError: "No se pudieron cargar los alumnos." })} />,
      );
      const banner = getByTestId("studio-dataset-load-error");
      expect(banner.getAttribute("role")).toBe("alert");
      expect(banner.textContent).toContain("No se pudieron cargar los alumnos.");
      expect(getByTestId("btn-reintentar-carga-studio")).toBeTruthy();
    });

    it("GIVEN base vacía real (datasetError null) THEN no muestra el banner de error", () => {
      const { queryByTestId } = render(<CoachStudioView initialDataset={datasetVacio({ datasetError: null })} />);
      expect(queryByTestId("studio-dataset-load-error")).toBeNull();
    });
  });

  describe("useCoachStudio.sincronizarStudio y asegurarPlanesRutinas", () => {
    it("propaga datasetError ante fallo y lo limpia al recuperarse", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      expect(useCoachStudioStore.getState().datasetError).toBeNull();
      expect(useCoachStudioStore.getState().planesError).toBeNull();

      clienteDefault.actual = crearCliente({ perfiles: { data: null, error: errorPg } });
      await useCoachStudioStore.getState().sincronizarStudio();
      let estado = useCoachStudioStore.getState();
      expect(estado.datasetError).toBeTruthy();
      expect(estado.alumnos).toEqual([]);
      expect(estado.isLoading).toBe(false);

      clienteDefault.actual = crearCliente({
        perfiles: { data: [alumno], error: null },
        planes_entrenamiento: { data: [plan], error: null },
      });
      await useCoachStudioStore.getState().sincronizarStudio({ forzar: true });
      await useCoachStudioStore.getState().asegurarPlanesRutinas();
      estado = useCoachStudioStore.getState();
      expect(estado.datasetError).toBeNull();
      expect(estado.planesError).toBeNull();
      expect(estado.alumnos).toEqual([alumno]);
      expect(estado.planes).toEqual([plan]);
    });

    it("GIVEN fallo solo en planes THEN planesError poblado y datasetError null", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      clienteDefault.actual = crearCliente({
        perfiles: { data: [alumno], error: null },
        planes_entrenamiento: { data: null, error: errorPg },
      });
      await useCoachStudioStore.getState().sincronizarStudio({ forzar: true });
      await useCoachStudioStore.getState().asegurarPlanesRutinas();
      const estado = useCoachStudioStore.getState();
      expect(estado.planesError).toBeTruthy();
      expect(estado.datasetError).toBeNull();
      expect(estado.alumnos).toEqual([alumno]);
    });
  });
});
