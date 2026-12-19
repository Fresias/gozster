import { beforeEach, describe, expect, it, vi } from "vitest";

// Las lecturas diferidas de rutinas, mockeadas: el test controla qué devuelve la base después del sync.
const red = vi.hoisted(() => ({
  planes: [] as unknown[],
  dias: [] as unknown[],
  pedidosPlanes: 0,
}));
vi.mock("@/services/alumnos-service", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/services/alumnos-service")>();
  return {
    ...real,
    fetchPlanesYCompartidosLazy: vi.fn(async () => {
      red.pedidosPlanes += 1;
      return { planes: red.planes, planesCompartidos: [], planesError: null };
    }),
    fetchArbolRutinas: vi.fn(async () => ({ dias: red.dias, ejerciciosEnRutina: [] })),
  };
});

// GOZS-1595 · Ficha del alumno en /studio que volvía a «sin rutina» y «0 en total» al recargar.
//
// En la recarga, el proveedor local-first vuelca primero el snapshot y la ficha abierta lee aparte
// la rutina (`asegurarPlanesRutinas`) y las sesiones (`loadHistorialCargasAlumno`). Cuando después
// llega el `sync_studio` con cambios (la mutación del entrenador y la sesión del alumno cambian el
// directorio), se vuelca un dataset nuevo que no trae rutinas ni sesiones: venían vacíos y pisaban
// lo que la ficha ya había leído, sin volver a pedirlo.

import { hidratarStudioUnaVez, resetearHidratacionStudio } from "@/lib/studio-hidratacion";
import { mapearSyncStudioRpc, type LiveSupabaseDataset } from "@/services/alumnos-service";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { HistoricalLoadEntry } from "@/types/historial";
import type { PlanEntrenamiento } from "@/types/database.types";

const COACH = "00000000-0000-4000-8000-00000000c0ac";
const OTRO_COACH = "00000000-0000-4000-8000-00000000c0ad";
const ALUMNO = "10000001-0000-4000-8000-000000001595";

const filaAlumno = (sesiones: number) => ({
  id: ALUMNO,
  nombre_completo: "Rita Recarga",
  rol: "ALUMNO",
  profesor_asignado_id: COACH,
  sesiones_total: sesiones,
});

/** Dataset tal como lo arma `construirDatosStudioDesdeSnapshot` / `sync_studio` (sin catálogo para no pedir red). */
function datasetSync(userId: string, sesiones: number): LiveSupabaseDataset {
  const { dataset } = mapearSyncStudioRpc(
    {
      sin_cambios: false,
      versiones: { directorio: `v-${sesiones}` },
      bloques: {
        perfil: { user_id: userId, rol: "ENTRENADOR", nombre_completo: "Coach" },
        directorio_p1: { filas: [filaAlumno(sesiones)], siguiente: null },
      },
    } as unknown as Parameters<typeof mapearSyncStudioRpc>[0],
    { currentUserId: userId, currentUserRol: "ENTRENADOR" },
  );
  return { ...dataset, catalogoPendiente: false };
}

const RUTINA = {
  id: "50000001-0000-4000-8000-000000001595",
  alumno_id: ALUMNO,
  nombre: "Fuerza Base 1595",
  estado: "ACTIVO",
  created_at: "2026-12-16T10:00:00Z",
} as unknown as PlanEntrenamiento;

const SESION: HistoricalLoadEntry = {
  sesion: { id: "60000001-0000-4000-8000-000000001595", alumno_id: ALUMNO, fecha: "2026-12-16T18:00:00Z", dia_id: null } as HistoricalLoadEntry["sesion"],
  series: [],
};

/** Lo que dejan en el store las lecturas de la ficha abierta (rutina, sesiones y lo comercial). */
function fichaLeida(): void {
  useCoachStudioStore.setState({
    planes: [RUTINA],
    planesPendientes: false,
    historialCargas: { [ALUMNO]: [SESION] },
    contrataciones: [{ id: "c-1595", alumno_id: ALUMNO } as never],
    estadosAlumno: [{ alumno_id: ALUMNO } as never],
  });
}

describe("GOZS-1595 · un `sync_studio` con cambios no borra lo que la ficha ya leyó", () => {
  beforeEach(() => {
    red.planes = [];
    red.dias = [];
    red.pedidosPlanes = 0;
    resetearHidratacionStudio();
    useCoachStudioStore.setState(useCoachStudioStore.getInitialState(), true);
  });

  it("TRAMPA: snapshot → ficha leída → sync con cambios: la rutina y la sesión siguen en el store", () => {
    hidratarStudioUnaVez(datasetSync(COACH, 0)); // snapshot local (anterior a la mutación)
    fichaLeida();

    const sync = datasetSync(COACH, 1); // respuesta fresca de `sync_studio`
    expect(hidratarStudioUnaVez(sync)).toBe(true);

    const s = useCoachStudioStore.getState();
    // El directorio sí se actualiza con lo fresco…
    expect((s.alumnos[0] as unknown as { sesiones_total: number }).sesiones_total).toBe(1);
    // …y la ficha conserva lo que leyó: rutina actual y 1 sesión.
    expect(s.getRutinaActivaAlumno(ALUMNO)?.nombre).toBe("Fuerza Base 1595");
    expect(s.historialCargas[ALUMNO]).toHaveLength(1);
    expect(s.contrataciones).toHaveLength(1);
    expect(s.estadosAlumno).toHaveLength(1);
  });

  it("el sync con cambios deja las rutinas para volver a pedirse: se ve la nueva sin pasar por vacío", async () => {
    hidratarStudioUnaVez(datasetSync(COACH, 0));
    fichaLeida(); // la ficha ya leyó la rutina vieja

    // Otro dispositivo (u otro entrenador) reasigna la rutina; el resync por foco trae cambios.
    const nueva = { ...RUTINA, id: "50000001-0000-4000-8000-000000001597", nombre: "Rutina NUEVA 1597" };
    red.planes = [{ ...RUTINA, estado: "INACTIVO" }, nueva];
    hidratarStudioUnaVez(datasetSync(COACH, 1));

    let s = useCoachStudioStore.getState();
    // Mientras tanto se sigue viendo lo leído (ningún cuadro en «sin rutina»)…
    expect(s.getRutinaActivaAlumno(ALUMNO)?.nombre).toBe("Fuerza Base 1595");
    // …pero queda pendiente: quien la usa la vuelve a pedir.
    expect(s.planesPendientes).toBe(true);

    await s.asegurarPlanesRutinas();
    s = useCoachStudioStore.getState();
    expect(red.pedidosPlanes).toBe(1);
    expect(s.getRutinaActivaAlumno(ALUMNO)?.nombre).toBe("Rutina NUEVA 1597");
    expect(s.planesPendientes).toBe(false);
  });

  it("si la ficha todavía no leyó las rutinas, quedan pendientes (se piden igual)", () => {
    hidratarStudioUnaVez(datasetSync(COACH, 0));
    hidratarStudioUnaVez(datasetSync(COACH, 1));
    const s = useCoachStudioStore.getState();
    expect(s.planes).toEqual([]);
    expect(s.planesPendientes).toBe(true);
  });

  it("R-01: con otra cuenta no se conserva nada de la anterior", () => {
    hidratarStudioUnaVez(datasetSync(COACH, 0));
    fichaLeida();

    hidratarStudioUnaVez(datasetSync(OTRO_COACH, 0));

    const s = useCoachStudioStore.getState();
    expect(s.currentUserId).toBe(OTRO_COACH);
    expect(s.planes).toEqual([]);
    expect(s.planesPendientes).toBe(true);
    expect(s.historialCargas).toEqual({});
    expect(s.contrataciones).toEqual([]);
    expect(s.estadosAlumno).toBeUndefined();
  });

  it("un dataset que sí trae rutinas (no pendientes) manda sobre lo que había", () => {
    hidratarStudioUnaVez(datasetSync(COACH, 0));
    fichaLeida();

    const otra = { ...RUTINA, id: "50000001-0000-4000-8000-000000001596", nombre: "Hipertrofia 1596" };
    hidratarStudioUnaVez({ ...datasetSync(COACH, 1), planes: [otra], planesPendientes: false });

    expect(useCoachStudioStore.getState().getRutinaActivaAlumno(ALUMNO)?.nombre).toBe("Hipertrofia 1596");
  });
});
