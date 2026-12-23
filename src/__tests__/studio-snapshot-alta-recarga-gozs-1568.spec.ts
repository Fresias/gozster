import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GOZS-1568 — /studio perdía al alumno recién dado de alta durante ~45 s después de recargar.
 *
 * 1. Escritura del snapshot (`gozs-studio-snapshot-v1`): una actualización local y el guardado de un
 *    `sync_studio` en paralelo no se pisan, y un bloque nunca queda guardado con la versión de otros datos.
 * 2. El `sync_studio` forzado tras el alta (`sincronizarStudio`) también deja el snapshot con el alumno nuevo.
 * 3. El directorio: la semilla del `sync_studio` del arranque reemplaza a la del snapshot viejo.
 */

const sync = vi.hoisted(() => ({ respuesta: null as unknown }));

vi.mock("@/lib/supabase/perezoso", () => ({
  obtenerSupabase: async () => ({}),
  supabaseSiCargado: () => ({}),
}));
vi.mock("@/services/alumnos-service", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/services/alumnos-service")>();
  return { ...real, syncStudioDesdeSupabase: vi.fn(async () => sync.respuesta) };
});

import {
  actualizarSnapshotStudioLocal,
  guardarSnapshotStudio,
  leerSnapshotStudio,
  olvidarVigiliaSnapshotStudio,
  purgarSnapshotStudio,
  type StudioSnapshotGuardado,
} from "@/lib/studio-snapshot-cache";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { claveConteoAlumnos, claveVistaAlumnos, useVistaAlumnos } from "@/store/use-vista-alumnos";
import type { SemillaDirectorio } from "@/services/vista-alumnos-service";

const COACH = "00000000-0000-4000-8000-0000000c1568";

/** Cache API en memoria; `put` cede varios turnos antes de escribir, como el I/O del navegador (ahí se colaba la otra escritura). */
function crearCacheStorageMemoria() {
  const buckets = new Map<string, Map<string, Response>>();
  return {
    open: async (name: string) => {
      if (!buckets.has(name)) buckets.set(name, new Map());
      const map = buckets.get(name)!;
      return {
        match: async (k: string) => map.get(k)?.clone() ?? undefined,
        put: async (k: string, resp: Response) => {
          const copia = resp.clone();
          for (let i = 0; i < 50; i += 1) await Promise.resolve();
          map.set(k, copia);
        },
        delete: async (k: string) => map.delete(k),
        keys: async () => [...map.keys()].map((u) => new Request(`https://gozster.local${u}`)),
      };
    },
    delete: async (name: string) => buckets.delete(name),
    has: async (name: string) => buckets.has(name),
    keys: async () => [...buckets.keys()],
  } as unknown as CacheStorage;
}

const fila = (id: string, nombre: string) => ({ id, nombre_completo: nombre, rol: "ALUMNO" });
const ANA = fila("a-1", "Ana");
const BRUNO = fila("a-2", "Bruno");
const CAMILA = fila("a-3", "Camila (nueva)");

function snapshot(filas: unknown[], versionDirectorio: string): StudioSnapshotGuardado {
  return {
    esquema: 1,
    userId: COACH,
    guardadoEn: 1,
    versiones: { perfil: "vp", staff: "vs", planes_membresia: "vpm", directorio: versionDirectorio, catalogo: "vc" },
    perfil: { user_id: COACH, rol: "ENTRENADOR", nombre_completo: "Coach", acceso_financiero: true },
    staff: [],
    planes_membresia: [],
    contadores: { todos: filas.length, activos: filas.length },
    directorio_p1: { filas, siguiente: null },
  };
}

const nombres = (s: StudioSnapshotGuardado | null) =>
  (s?.directorio_p1.filas ?? []).map((f) => (f as { nombre_completo: string }).nombre_completo);

beforeEach(async () => {
  (globalThis as unknown as { caches: CacheStorage }).caches = crearCacheStorageMemoria();
  olvidarVigiliaSnapshotStudio();
  await purgarSnapshotStudio();
});

afterEach(() => {
  delete (globalThis as unknown as { caches?: CacheStorage }).caches;
});

describe("GOZS-1568 · escritura del snapshot de Studio", () => {
  it("TRAMPA · GIVEN un snapshot guardado WHEN un sync_studio y una actualización local escriben en paralelo THEN no se pierde el alumno nuevo ni queda una versión con filas de otra", async () => {
    await guardarSnapshotStudio(snapshot([ANA, BRUNO], "v0"));

    // El sync del alta guarda la lista nueva (v1) y, a la vez, se confirma un cobro de Ana.
    const guardado = guardarSnapshotStudio(snapshot([ANA, BRUNO, CAMILA], "v1"));
    const local = actualizarSnapshotStudioLocal(COACH, (actual) => ({
      ...actual,
      directorio_p1: {
        ...actual.directorio_p1,
        filas: actual.directorio_p1.filas.map((f) =>
          (f as { id: string }).id === ANA.id ? { ...(f as object), cuota: "AL_DIA" } : f,
        ),
      },
    }));
    await Promise.all([guardado, local]);

    const final = await leerSnapshotStudio(COACH);
    expect(nombres(final)).toEqual(["Ana", "Bruno", "Camila (nueva)"]);
    expect((final!.directorio_p1.filas[0] as { cuota?: string }).cuota).toBe("AL_DIA");
    // La edición local no es la foto que describe «v1»: el próximo sync pide el directorio de nuevo.
    expect(final!.versiones.directorio).toBeUndefined();
    expect(final!.versiones).toMatchObject({ perfil: "vp", staff: "vs", planes_membresia: "vpm", catalogo: "vc" });
  });

  it("GIVEN una actualización local que trae la versión de su bloque (respuesta del servidor) THEN bloque y versión se guardan juntos", async () => {
    await guardarSnapshotStudio(snapshot([ANA, BRUNO], "v0"));
    await actualizarSnapshotStudioLocal(COACH, (actual) => ({
      ...actual,
      versiones: { ...actual.versiones, directorio: "v1" },
      contadores: { todos: 3, activos: 3 },
      directorio_p1: { filas: [ANA, BRUNO, CAMILA], siguiente: null },
    }));
    const final = await leerSnapshotStudio(COACH);
    expect(final!.versiones.directorio).toBe("v1");
    expect(nombres(final)).toHaveLength(3);
  });

  it("GIVEN una actualización que no cambia nada THEN conserva todas las versiones", async () => {
    await guardarSnapshotStudio(snapshot([ANA, BRUNO], "v0"));
    await actualizarSnapshotStudioLocal(COACH, (actual) => actual);
    expect((await leerSnapshotStudio(COACH))!.versiones.directorio).toBe("v0");
  });
});

describe("GOZS-1568 · sincronizarStudio después del alta", () => {
  beforeEach(() => {
    useCoachStudioStore.setState({ currentUserId: COACH, currentUserRol: "ENTRENADOR", syncVersiones: null });
  });

  it("TRAMPA · GIVEN un snapshot con N alumnos WHEN el alta fuerza sync_studio THEN el snapshot guardado ya tiene N+1 con su versión (una recarga pinta al alumno nuevo)", async () => {
    await guardarSnapshotStudio(snapshot([ANA, BRUNO], "v0"));
    sync.respuesta = {
      ok: true,
      sinCambios: false,
      userId: COACH,
      userRole: "ENTRENADOR",
      versiones: { perfil: "vp", staff: "vs", planes_membresia: "vpm", directorio: "v1", catalogo: "vc" },
      bloques: {
        contadores: { todos: 3, activos: 3 },
        directorio_p1: { filas: [ANA, BRUNO, CAMILA], siguiente: null },
      },
      contadores: { todos: 3, activos: 3 },
    };

    await useCoachStudioStore.getState().sincronizarStudio({ forzar: true });

    const final = await leerSnapshotStudio(COACH);
    expect(nombres(final)).toEqual(["Ana", "Bruno", "Camila (nueva)"]);
    expect(final!.contadores.todos).toBe(3);
    expect(final!.versiones.directorio).toBe("v1");
  });

  it("GIVEN un sync_studio que no trae el directorio THEN el snapshot no adopta una versión de directorio sin sus filas", async () => {
    await guardarSnapshotStudio(snapshot([ANA, BRUNO], "v0"));
    sync.respuesta = {
      ok: true,
      sinCambios: false,
      userId: COACH,
      userRole: "ENTRENADOR",
      // El store pidió con sus propias versiones: «v1» describe filas que este snapshot no tiene.
      versiones: { perfil: "vp2", staff: "vs", planes_membresia: "vpm", directorio: "v1", catalogo: "vc" },
      bloques: { perfil: { user_id: COACH, rol: "ENTRENADOR", nombre_completo: "Coach 2", acceso_financiero: true } },
      contadores: null,
    };

    await useCoachStudioStore.getState().sincronizarStudio();

    const final = await leerSnapshotStudio(COACH);
    expect(nombres(final)).toEqual(["Ana", "Bruno"]);
    expect(final!.versiones.directorio).toBe("v0");
    expect(final!.versiones.perfil).toBe("vp2");
    expect(final!.perfil.nombre_completo).toBe("Coach 2");
  });
});

describe("GOZS-1568 · semilla del directorio al recargar", () => {
  const filtro = { pestana: "activos" } as SemillaDirectorio["filtro"];
  const semilla = (filas: unknown[]): SemillaDirectorio =>
    ({
      userId: COACH,
      filtro,
      pagina: { filas, siguiente: null },
      conteo: { todos: filas.length, activos: filas.length, baja: 0 },
    }) as unknown as SemillaDirectorio;

  it("TRAMPA · GIVEN el directorio sembrado desde el snapshot viejo WHEN llega la semilla del sync_studio del arranque THEN se ven N+1 filas y «Todos» N+1", () => {
    const clave = claveVistaAlumnos(COACH, filtro)!;
    useVistaAlumnos.getState().sembrar(semilla([ANA, BRUNO]));
    expect(useVistaAlumnos.getState().porClave[clave]?.filas).toHaveLength(2);

    useVistaAlumnos.getState().sembrar(semilla([ANA, BRUNO, CAMILA]));
    const lista = useVistaAlumnos.getState().porClave[clave]!;
    expect(lista.filas.map((f) => f.id)).toEqual(["a-1", "a-2", "a-3"]);
    expect(useVistaAlumnos.getState().conteos[claveConteoAlumnos(COACH, filtro)]?.todos).toBe(3);
  });
});
