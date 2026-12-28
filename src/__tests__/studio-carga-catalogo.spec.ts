import { fuentePantalla } from "@/__tests__/helpers/fuente-pantallas";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Carga de Studio · catálogo de ejercicios fuera del documento del layout: el dataset del servidor
// viaja sin el catálogo (era el 85 % de cada documento), el navegador lo lee una vez y guarda una
// copia con su versión; en las cargas siguientes solo pregunta la versión (una fila).

const red = vi.hoisted(() => {
  const estado = {
    /**
     * Cada lectura del catálogo: "version" (RPC `version_catalogo_ejercicios`, GOZS-1565), "catalogo"
     * (todas las filas) o "conteo" (un `count: "exact"` sobre la tabla, que ya no debe salir).
     */
    ejercicios: [] as Array<"version" | "catalogo" | "conteo">,
    otras: [] as string[],
    catalogo: [] as Array<Record<string, unknown>>,
    version: { count: 2 as number | null, updated_at: "2026-12-11T15:00:00+00:00" },
    falla: { version: false, catalogo: false },
    userId: "00000000-0000-4000-8000-00000000c0ac" as string | null,
    pausaVersion: null as Promise<void> | null,
    pausaCatalogo: null as Promise<void> | null,
    authListeners: [] as Array<(event: string, session: { user?: { id?: string } | null } | null) => void>,
  };
  const builder = (tabla: string) => {
    let esVersion = false;
    let registrado = false;
    const registrar = () => {
      if (registrado) return;
      registrado = true;
      if (tabla === "ejercicios") estado.ejercicios.push(esVersion ? "conteo" : "catalogo");
      else estado.otras.push(tabla);
    };
    const b: any = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") {
            return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => {
              registrar();
              const pausa =
                tabla === "ejercicios" && esVersion
                  ? estado.pausaVersion
                  : tabla === "ejercicios"
                    ? estado.pausaCatalogo
                    : null;
              const resolver = () => {
                if (tabla === "ejercicios" && esVersion) {
                  return estado.falla.version
                    ? { data: null, count: null, error: { message: "sin señal" } }
                    : { data: [{ updated_at: estado.version.updated_at }], count: estado.version.count, error: null };
                }
                if (tabla === "ejercicios") {
                  return estado.falla.catalogo
                    ? { data: null, error: { message: "sin señal" } }
                    : { data: estado.catalogo, error: null };
                }
                return { data: [], error: null };
              };
              return Promise.resolve(pausa).then(resolver).then(res, rej);
            };
          }
          return (...args: unknown[]) => {
            if (prop === "select" && (args[1] as { count?: string } | undefined)?.count === "exact") esVersion = true;
            return b;
          };
        },
      },
    );
    return b;
  };
  const cliente = {
    from: (tabla: string) => builder(tabla),
    rpc: (nombre: string) => {
      if (nombre !== "version_catalogo_ejercicios") return Promise.resolve({ data: [], error: null });
      estado.ejercicios.push("version");
      // Texto opaco como el de la RPC: cambia con un alta, una baja o una edición.
      return Promise.resolve(estado.pausaVersion).then(() =>
        estado.falla.version || estado.version.count === null
          ? { data: null, error: { message: "sin señal" } }
          : { data: `g${estado.version.count}:p0:${estado.version.updated_at}`, error: null },
      );
    },
    auth: {
      getSession: async () => ({ data: { session: estado.userId ? { user: { id: estado.userId } } : null } }),
      getUser: async () => ({ data: { user: estado.userId ? { id: estado.userId } : null }, error: null }),
      onAuthStateChange: (cb: (event: string, session: { user?: { id?: string } | null } | null) => void) => {
        estado.authListeners.push(cb);
        return { data: { subscription: { unsubscribe: () => {} } } };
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

import {
  NOMBRE_CACHE_CATALOGO,
  guardarCatalogo,
  leerCatalogoGuardado,
  olvidarVigiliaCatalogo,
  sincronizarUsuarioCatalogo,
  vigilarSesionCatalogo,
} from "@/lib/catalogo-ejercicios-cache";
import { cargarCatalogoEjercicios, hidratarStudioUnaVez, useRestoDatasetStudio } from "@/lib/studio-hidratacion";
import {
  fetchCatalogoEjercicios,
  fetchVersionCatalogoEjercicios,
  syncStudioDesdeSupabase,
  type LiveSupabaseDataset,
} from "@/services/alumnos-service";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { Ejercicio } from "@/types/database.types";
import { correrIdlePendientes, instalarIdleManual } from "@/__tests__/helpers/supabase-diferido";

const COACH = "00000000-0000-4000-8000-00000000c0ac";
const OTRO_COACH = "00000000-0000-4000-8000-00000000c0ad";

const ejercicio = (n: number, nombre: string) =>
  ({ id: `e0000000-0000-4000-8000-00000000000${n}`, nombre, archivado: false }) as unknown as Ejercicio;
const SENTADILLA = ejercicio(1, "Sentadilla");
const REMO = ejercicio(2, "Remo");
const PRESS = ejercicio(3, "Press");

/** Cache API mínima en memoria (la del navegador no existe en las pruebas). */
function instalarCacheApi() {
  const cajas = new Map<string, Map<string, string>>();
  (globalThis as any).caches = {
    has: async (nombre: string) => cajas.has(nombre),
    keys: async () => [...cajas.keys()],
    delete: async (nombre: string) => cajas.delete(nombre),
    open: async (nombre: string) => {
      if (!cajas.has(nombre)) cajas.set(nombre, new Map());
      const caja = cajas.get(nombre)!;
      return {
        keys: async () => [...caja.keys()].map((k) => ({ url: `https://gozster.local${k}` })),
        delete: async (req: string | { url: string }) => {
          const url = typeof req === "string" ? req : req.url;
          const path = new URL(url, "https://gozster.local").pathname;
          return caja.delete(path);
        },
        match: async (clave: string) => (caja.has(clave) ? new Response(caja.get(clave)!) : undefined),
        put: async (clave: string, respuesta: Response) => void caja.set(clave, await respuesta.text()),
      };
    },
  };
  return cajas;
}

function datasetDelLayout(): LiveSupabaseDataset {
  return {
    alumnos: [],
    planes: [],
    dias: [],
    ejerciciosEnRutina: [],
    ejercicios: [],
    ejerciciosError: null,
    datasetError: null,
    planesError: null,
    catalogoPendiente: true,
    currentUserId: COACH,
    currentUserRol: "ENTRENADOR",
  };
}

const lecturas = () => red.estado.ejercicios.join(",");
const esperarGuardado = async (userId = COACH) => {
  await vi.waitFor(async () => expect(await leerCatalogoGuardado(userId)).not.toBeNull());
  return (await leerCatalogoGuardado(userId))!;
};

beforeEach(() => {
  instalarIdleManual();
  red.estado.ejercicios = [];
  red.estado.otras = [];
  red.estado.catalogo = [SENTADILLA, REMO] as unknown as Array<Record<string, unknown>>;
  red.estado.version = { count: 2, updated_at: "2026-12-11T15:00:00+00:00" };
  red.estado.falla = { version: false, catalogo: false };
  red.estado.userId = COACH;
  red.estado.pausaVersion = null;
  red.estado.pausaCatalogo = null;
  red.estado.authListeners = [];
  olvidarVigiliaCatalogo();
  instalarCacheApi();
  useCoachStudioStore.setState({ ejercicios: [], isLiveDatabase: false });
  useRestoDatasetStudio.setState({ resto: null });
});

afterEach(() => {
  delete (globalThis as any).caches;
});

describe("Carga de Studio · el dataset del layout viaja sin el catálogo", () => {
  it("GIVEN arranque vía sync_studio WHEN se arma el dataset THEN no se lee `ejercicios` y queda marcado como pendiente, sin error", async () => {
    const clienteSync = {
      ...red.cliente,
      rpc: async () => ({
        data: {
          sin_cambios: false,
          versiones: { perfil: "v1", staff: "v1", planes_membresia: "v1", directorio: "v1", catalogo: "v1" },
          bloques: {
            perfil: { user_id: COACH, rol: "ENTRENADOR", nombre_completo: "Coach", acceso_financiero: false },
            staff: [],
            planes_membresia: [],
            directorio_p1: { filas: [], siguiente: null },
            contadores: { todos: 0, activos: 0, nuevos: 0, al_dia: 0, pendiente: 0, debe: 0, inactivos: 0, baja: 0 },
          },
        },
        error: null,
      }),
    };
    const { dataset } = await syncStudioDesdeSupabase(clienteSync as any, {
      currentUserId: COACH,
      currentUserRol: "ENTRENADOR",
    });

    expect(red.estado.ejercicios).toEqual([]);
    expect(dataset.ejercicios).toEqual([]);
    expect(dataset.catalogoPendiente).toBe(true);
    expect(dataset.ejerciciosError).toBeNull();
  });

  it("GIVEN fetchCatalogoEjercicios WHEN lee la base THEN trae el catálogo completo", async () => {
    const res = await fetchCatalogoEjercicios(red.cliente as any);

    expect(lecturas()).toBe("catalogo");
    expect(res.ejercicios).toHaveLength(2);
    expect(res.error).toBeNull();
  });

  it("GIVEN el layout y las recargas que no usan el catálogo THEN lo piden sin catálogo", () => {
    const fuente = (ruta: string) => readFileSync(join(process.cwd(), ruta), "utf8");
    const provider = fuente("src/components/coach/studio-local-first-provider.tsx");
    // ADR-007 T06 (GOZS-1544): Studio hidrata en cliente con 1 única RPC `sync_studio` y coordina el catálogo con `versionConocida`.
    // GOZS-1664: el proveedor pide `sync_studio` a través del unificador (un viaje por ráfaga).
    expect(provider).toContain("pedirSyncStudio(");
    expect(fuente("src/lib/sync-studio-unificado.ts")).toContain('rpc("sync_studio"');
    expect(provider).toContain("versionConocida");

    const store = fuente("src/store/use-coach-studio.ts");
    expect(store).toContain("syncStudioDesdeSupabase(");
    const biblioteca = fuentePantalla("rutinas-library.tsx");
    expect(biblioteca).toContain("fetchPlanesYCompartidosLazy(");
    // GOZS-1591: Rutinas ya no relee el catálogo (lo edita la sección Ejercicios).
    expect(biblioteca).not.toContain("fetchCatalogoEjercicios");
  });
});

describe("Carga de Studio · lectura y versión del catálogo", () => {
  it("GIVEN el catálogo en la base WHEN se pide la versión THEN es una sola RPC version_catalogo_ejercicios, sin contar la tabla", async () => {
    const v1 = await fetchVersionCatalogoEjercicios(red.cliente as any);
    expect(lecturas()).toBe("version");
    // Prefijo con la cantidad de columnas del dataset + el texto de la RPC.
    expect(v1).toMatch(/^\d+:g2:p0:2026-12-11T15:00:00\+00:00$/);

    // Un alta, una baja o una edición cambian la versión.
    red.estado.version = { count: 3, updated_at: "2026-12-11T15:00:00+00:00" };
    const masUno = await fetchVersionCatalogoEjercicios(red.cliente as any);
    red.estado.version = { count: 2, updated_at: "2026-12-12T09:00:00+00:00" };
    const editado = await fetchVersionCatalogoEjercicios(red.cliente as any);
    expect(new Set([v1, masUno, editado]).size).toBe(3);
  });

  it("GIVEN la lectura de la versión falla WHEN se la pide THEN devuelve null (no una versión inventada)", async () => {
    red.estado.falla.version = true;
    expect(await fetchVersionCatalogoEjercicios(red.cliente as any)).toBeNull();
  });

  it("GIVEN el catálogo WHEN se lo lee aparte THEN devuelve las filas, o el error legible si falla", async () => {
    expect(await fetchCatalogoEjercicios(red.cliente as any)).toEqual({ ejercicios: [SENTADILLA, REMO], error: null });
    red.estado.falla.catalogo = true;
    const fallo = await fetchCatalogoEjercicios(red.cliente as any);
    expect(fallo.ejercicios).toEqual([]);
    expect(fallo.error).toBe("No pudimos cargar la biblioteca de ejercicios.");
  });
});

describe("Carga de Studio · copia del catálogo en el navegador", () => {
  it("GIVEN una copia guardada WHEN la lee el mismo entrenador THEN la recupera; otro entrenador no la ve", async () => {
    await guardarCatalogo(COACH, "v1", [SENTADILLA]);
    expect(await leerCatalogoGuardado(COACH)).toEqual({ version: "v1", ejercicios: [SENTADILLA] });
    expect(await leerCatalogoGuardado(OTRO_COACH)).toBeNull();
    expect(await leerCatalogoGuardado(null)).toBeNull();
  });

  it("GIVEN sin versión, sin usuario o catálogo vacío WHEN se guarda THEN no se guarda nada", async () => {
    await guardarCatalogo(COACH, null, [SENTADILLA]);
    await guardarCatalogo(null, "v1", [SENTADILLA]);
    await guardarCatalogo(COACH, "v1", []);
    expect(await leerCatalogoGuardado(COACH)).toBeNull();
  });

  it("GIVEN un navegador sin Cache API WHEN se lee o se guarda THEN no falla y no hay copia", async () => {
    delete (globalThis as any).caches;
    await expect(guardarCatalogo(COACH, "v1", [SENTADILLA])).resolves.toBeUndefined();
    expect(await leerCatalogoGuardado(COACH)).toBeNull();
  });

  it("GIVEN una copia dañada WHEN se la lee THEN se la ignora", async () => {
    const cajas = instalarCacheApi();
    await guardarCatalogo(COACH, "v1", [SENTADILLA]);
    for (const caja of cajas.values()) for (const k of caja.keys()) caja.set(k, "{no es json");
    expect(await leerCatalogoGuardado(COACH)).toBeNull();
  });
});

describe("Carga de Studio · cargarCatalogoEjercicios", () => {
  it("GIVEN la primera carga en este navegador WHEN se pide el catálogo THEN se leen versión y catálogo, queda en el store y se guarda la copia", async () => {
    await cargarCatalogoEjercicios();

    expect([...red.estado.ejercicios].sort()).toEqual(["catalogo", "version"]);
    expect(useCoachStudioStore.getState().ejercicios).toEqual([SENTADILLA, REMO]);
    const copia = await esperarGuardado();
    expect(copia.ejercicios).toEqual([SENTADILLA, REMO]);
    expect(copia.version).toBe(await fetchVersionCatalogoEjercicios(red.cliente as any));
  });

  it("GIVEN una copia vigente WHEN se pide el catálogo THEN sale de la copia y solo se lee la versión", async () => {
    await cargarCatalogoEjercicios();
    await esperarGuardado();
    useCoachStudioStore.setState({ ejercicios: [] });
    red.estado.ejercicios = [];

    await cargarCatalogoEjercicios();

    expect(lecturas()).toBe("version");
    expect(useCoachStudioStore.getState().ejercicios).toEqual([SENTADILLA, REMO]);
  });

  it("GIVEN una copia vieja (alguien agregó un ejercicio) WHEN se pide el catálogo THEN se muestra la copia, se relee y se guarda la nueva", async () => {
    await cargarCatalogoEjercicios();
    const vieja = await esperarGuardado();
    useCoachStudioStore.setState({ ejercicios: [] });
    red.estado.ejercicios = [];
    red.estado.catalogo = [SENTADILLA, REMO, PRESS] as unknown as Array<Record<string, unknown>>;
    red.estado.version = { count: 3, updated_at: "2026-12-12T09:00:00+00:00" };

    await cargarCatalogoEjercicios();

    expect(lecturas()).toBe("version,catalogo");
    expect(useCoachStudioStore.getState().ejercicios).toEqual([SENTADILLA, REMO, PRESS]);
    await vi.waitFor(async () => expect((await leerCatalogoGuardado(COACH))?.version).not.toBe(vieja.version));
    expect((await leerCatalogoGuardado(COACH))?.ejercicios).toHaveLength(3);
  });

  it("GIVEN una copia y sin señal para preguntar la versión WHEN se pide el catálogo THEN se sigue con la copia, sin error", async () => {
    await cargarCatalogoEjercicios();
    await esperarGuardado();
    useCoachStudioStore.setState({ ejercicios: [] });
    useRestoDatasetStudio.setState({ resto: datasetDelLayout() });
    red.estado.ejercicios = [];
    red.estado.falla = { version: true, catalogo: true };

    await cargarCatalogoEjercicios();

    expect(lecturas()).toBe("version");
    expect(useCoachStudioStore.getState().ejercicios).toEqual([SENTADILLA, REMO]);
    expect(useRestoDatasetStudio.getState().resto?.ejerciciosError).toBeNull();
    expect(useRestoDatasetStudio.getState().resto?.catalogoPendiente).toBe(false);
  });

  it("GIVEN la copia de otro entrenador en el mismo navegador WHEN entra un entrenador nuevo THEN no la usa: lee su catálogo", async () => {
    await guardarCatalogo(OTRO_COACH, "v-otro", [PRESS]);

    await cargarCatalogoEjercicios();

    expect([...red.estado.ejercicios].sort()).toEqual(["catalogo", "version"]);
    expect(useCoachStudioStore.getState().ejercicios).toEqual([SENTADILLA, REMO]);
  });

  it("GIVEN sin copia y la lectura falla WHEN se pide el catálogo THEN queda el error a la vista y «Reintentar» (forzar) lo trae", async () => {
    useRestoDatasetStudio.setState({ resto: datasetDelLayout() });
    red.estado.falla.catalogo = true;

    await cargarCatalogoEjercicios();
    expect(useCoachStudioStore.getState().ejercicios).toEqual([]);
    expect(useRestoDatasetStudio.getState().resto?.ejerciciosError).toBe("No pudimos cargar la biblioteca de ejercicios.");
    expect(useRestoDatasetStudio.getState().resto?.catalogoPendiente).toBe(false);
    expect(await leerCatalogoGuardado(COACH)).toBeNull();

    red.estado.falla.catalogo = false;
    await cargarCatalogoEjercicios({ forzar: true });
    expect(useCoachStudioStore.getState().ejercicios).toEqual([SENTADILLA, REMO]);
    expect(useRestoDatasetStudio.getState().resto?.ejerciciosError).toBeNull();
  });

  it("GIVEN un catálogo a la vista WHEN un reintento forzado falla THEN no se vacía ni se muestra error", async () => {
    useRestoDatasetStudio.setState({ resto: datasetDelLayout() });
    await cargarCatalogoEjercicios();
    red.estado.falla.catalogo = true;

    await cargarCatalogoEjercicios({ forzar: true });

    expect(useCoachStudioStore.getState().ejercicios).toEqual([SENTADILLA, REMO]);
    expect(useRestoDatasetStudio.getState().resto?.ejerciciosError).toBeNull();
  });

  it("GIVEN el armazón y la hidratación lo piden a la vez WHEN corren juntos THEN hay una sola lectura", async () => {
    const a = cargarCatalogoEjercicios();
    const b = cargarCatalogoEjercicios();
    expect(b).toBe(a);
    await a;
    expect([...red.estado.ejercicios].sort()).toEqual(["catalogo", "version"]);
  });

  it("GIVEN el catálogo ya está en el store (cambio de sección, refresh) WHEN se lo pide THEN no se lee nada", async () => {
    useCoachStudioStore.setState({ ejercicios: [SENTADILLA] });
    useRestoDatasetStudio.setState({ resto: datasetDelLayout() });

    await cargarCatalogoEjercicios();

    expect(red.estado.ejercicios).toEqual([]);
    expect(useRestoDatasetStudio.getState().resto?.catalogoPendiente).toBe(false);
  });

  it("GIVEN un navegador sin Cache API WHEN se pide el catálogo THEN se lee igual de la base", async () => {
    delete (globalThis as any).caches;
    await cargarCatalogoEjercicios();
    expect(useCoachStudioStore.getState().ejercicios).toEqual([SENTADILLA, REMO]);
  });
});

describe("Carga de Studio · hidratación con el catálogo aparte", () => {
  it("GIVEN el catálogo llegó antes que el dataset del layout WHEN se hidrata THEN no se pisa con el vacío del dataset ni se relee", async () => {
    await cargarCatalogoEjercicios();
    red.estado.ejercicios = [];

    expect(hidratarStudioUnaVez(datasetDelLayout())).toBe(true);
    // ADR-007 T07: la lectura del catálogo pendiente sale en idle, no en el arranque.
    await correrIdlePendientes();
    await vi.waitFor(() => expect(useRestoDatasetStudio.getState().resto?.catalogoPendiente).toBe(false));

    expect(useCoachStudioStore.getState().ejercicios).toEqual([SENTADILLA, REMO]);
    expect(useCoachStudioStore.getState().isLiveDatabase).toBe(true);
    expect(red.estado.ejercicios).toEqual([]);
  });

  it("GIVEN el dataset del layout llega primero WHEN se hidrata THEN el catálogo queda pendiente y se completa solo", async () => {
    const dataset = datasetDelLayout();
    hidratarStudioUnaVez(dataset);
    expect(useRestoDatasetStudio.getState().resto?.catalogoPendiente).toBe(true);
    expect(useCoachStudioStore.getState().ejercicios).toEqual([]);

    // ADR-007 T07: se completa solo cuando el navegador queda ocioso (después del primer paint).
    await correrIdlePendientes();
    await vi.waitFor(() => expect(useCoachStudioStore.getState().ejercicios).toHaveLength(2));
    expect(useRestoDatasetStudio.getState().resto?.catalogoPendiente).toBe(false);
  });

  it("GIVEN un dataset completo (con catálogo, sin marca de pendiente) WHEN se hidrata THEN se usa su catálogo y no se lee aparte", async () => {
    const dataset: LiveSupabaseDataset = { ...datasetDelLayout(), catalogoPendiente: undefined, ejercicios: [PRESS] };
    hidratarStudioUnaVez(dataset);
    for (let i = 0; i < 20; i++) await Promise.resolve();

    expect(useCoachStudioStore.getState().ejercicios).toEqual([PRESS]);
    expect(red.estado.ejercicios).toEqual([]);
  });

  it("GIVEN una copia vigente y dataset SSR que llega antes que versionPromise WHEN finaliza cargarCatalogoEjercicios THEN catalogoPendiente queda en false", async () => {
    await cargarCatalogoEjercicios();
    await esperarGuardado();
    useCoachStudioStore.setState({ ejercicios: [] });
    useRestoDatasetStudio.setState({ resto: null });
    red.estado.ejercicios = [];

    let resolverVersion!: () => void;
    red.estado.pausaVersion = new Promise<void>((r) => {
      resolverVersion = r;
    });

    // Arranca cargarCatalogoEjercicios antes del dataset SSR (como hace StudioDatosProvider).
    const carga = cargarCatalogoEjercicios();
    await vi.waitFor(() => expect(useCoachStudioStore.getState().ejercicios).toEqual([SENTADILLA, REMO]));

    // Llega el dataset SSR mientras versionPromise sigue en vuelo: deja catalogoPendiente: true.
    hidratarStudioUnaVez(datasetDelLayout());
    expect(useRestoDatasetStudio.getState().resto?.catalogoPendiente).toBe(true);

    // Al resolver versionPromise con versión vigente, asentarCatalogo(null) limpia catalogoPendiente.
    resolverVersion();
    await carga;
    expect(lecturas()).toBe("version");
    expect(useRestoDatasetStudio.getState().resto?.catalogoPendiente).toBe(false);
    expect(useRestoDatasetStudio.getState().resto?.ejerciciosError).toBeNull();
  });

  it("GIVEN una copia guardada y dataset SSR paralelo WHEN versionPromise falla (null) THEN catalogoPendiente igual queda en false", async () => {
    await cargarCatalogoEjercicios();
    await esperarGuardado();
    useCoachStudioStore.setState({ ejercicios: [] });
    useRestoDatasetStudio.setState({ resto: null });
    red.estado.ejercicios = [];
    red.estado.falla.version = true;

    let resolverVersion!: () => void;
    red.estado.pausaVersion = new Promise<void>((r) => {
      resolverVersion = r;
    });

    const carga = cargarCatalogoEjercicios();
    await vi.waitFor(() => expect(useCoachStudioStore.getState().ejercicios).toEqual([SENTADILLA, REMO]));
    hidratarStudioUnaVez(datasetDelLayout());
    expect(useRestoDatasetStudio.getState().resto?.catalogoPendiente).toBe(true);

    resolverVersion();
    await carga;
    expect(useRestoDatasetStudio.getState().resto?.catalogoPendiente).toBe(false);
    expect(useRestoDatasetStudio.getState().resto?.ejerciciosError).toBeNull();
  });
});

describe("Carga de Studio · Ajuste 1.3 (sincronizarStudio) y Ajuste 2 (privacidad en Cache API)", () => {
  it("GIVEN catálogo ya cargado en el store WHEN corre sincronizarStudio THEN no relee ejercicios y conserva el catálogo existente", async () => {
    useCoachStudioStore.setState({ ejercicios: [SENTADILLA, REMO], isLiveDatabase: true });
    red.estado.ejercicios = [];

    await useCoachStudioStore.getState().sincronizarStudio();

    expect(red.estado.ejercicios).toEqual([]);
    expect(useCoachStudioStore.getState().ejercicios).toEqual([SENTADILLA, REMO]);
    expect(useCoachStudioStore.getState().isLoading).toBe(false);
  });

  it("GIVEN copia guardada del catálogo WHEN se emite SIGNED_OUT THEN se purga gozs-catalogo-ejercicios-v1", async () => {
    const cajas = instalarCacheApi();
    await cargarCatalogoEjercicios();
    await esperarGuardado(COACH);
    expect(cajas.has(NOMBRE_CACHE_CATALOGO)).toBe(true);
    expect(red.estado.authListeners.length).toBeGreaterThanOrEqual(1);

    for (const listener of red.estado.authListeners) listener("SIGNED_OUT", null);

    await vi.waitFor(() => expect(cajas.has(NOMBRE_CACHE_CATALOGO)).toBe(false));
    expect(await leerCatalogoGuardado(COACH)).toBeNull();
  });

  it("GIVEN copia guardada del entrenador A WHEN cambia el userId por auth listener THEN se purga gozs-catalogo-ejercicios-v1", async () => {
    const cajas = instalarCacheApi();
    await cargarCatalogoEjercicios();
    await esperarGuardado(COACH);
    expect(cajas.has(NOMBRE_CACHE_CATALOGO)).toBe(true);

    // Refresco del mismo usuario conserva la copia.
    for (const listener of red.estado.authListeners) {
      listener("TOKEN_REFRESHED", { user: { id: COACH } });
    }
    await Promise.resolve();
    expect(cajas.has(NOMBRE_CACHE_CATALOGO)).toBe(true);

    // Cambio de userId purga completamente gozs-catalogo-ejercicios-v1.
    for (const listener of red.estado.authListeners) {
      listener("SIGNED_IN", { user: { id: OTRO_COACH } });
    }
    await vi.waitFor(() => expect(cajas.has(NOMBRE_CACHE_CATALOGO)).toBe(false));
    expect(await leerCatalogoGuardado(COACH)).toBeNull();
  });

  it("GIVEN copia de entrenador A dejada tras cierre sin logout WHEN entra entrenador B en pestaña nueva THEN se purga gozs-catalogo-ejercicios-v1", async () => {
    const cajas = instalarCacheApi();
    await guardarCatalogo(COACH, "v-a", [SENTADILLA]);
    // Simula nueva pestaña (memoria limpia).
    olvidarVigiliaCatalogo();
    expect(cajas.has(NOMBRE_CACHE_CATALOGO)).toBe(true);

    await sincronizarUsuarioCatalogo(OTRO_COACH);
    expect(cajas.has(NOMBRE_CACHE_CATALOGO)).toBe(false);
    expect(await leerCatalogoGuardado(COACH)).toBeNull();
  });

  it("GIVEN carga de catálogo en curso WHEN llega SIGNED_OUT antes de resolver THEN no reescribe la caché ni el store", async () => {
    const cajas = instalarCacheApi();
    let resolverCatalogo!: () => void;
    red.estado.pausaCatalogo = new Promise<void>((r) => {
      resolverCatalogo = r;
    });

    const carga = cargarCatalogoEjercicios();
    await vi.waitFor(() => expect(red.estado.authListeners.length).toBeGreaterThanOrEqual(1));

    for (const listener of red.estado.authListeners) listener("SIGNED_OUT", null);
    resolverCatalogo();
    await carga;

    expect(useCoachStudioStore.getState().ejercicios).toEqual([]);
    expect(cajas.has(NOMBRE_CACHE_CATALOGO)).toBe(false);
  });

  it("GIVEN vigilarSesionCatalogo con un cliente mock sin onAuthStateChange THEN no lanza error", () => {
    expect(() => vigilarSesionCatalogo({ auth: {} }, COACH)).not.toThrow();
  });
});

describe("GOZS-1565 · versiones.catalogo de sync_studio decide si se revalida el catálogo", () => {
  it("GIVEN una copia con la versión anterior WHEN sync_studio informa otra versión THEN se baja el catálogo sin pedir la versión aparte y se guarda con la nueva", async () => {
    await guardarCatalogo(COACH, "g1:p0:", [SENTADILLA]);
    red.estado.catalogo = [SENTADILLA, REMO, PRESS] as unknown as Array<Record<string, unknown>>;

    await cargarCatalogoEjercicios({ userId: COACH, versionConocida: "g2:p0:" });

    expect(lecturas()).toBe("catalogo");
    expect(useCoachStudioStore.getState().ejercicios).toEqual([SENTADILLA, REMO, PRESS]);
    await vi.waitFor(async () => expect((await leerCatalogoGuardado(COACH))?.version).toBe("g2:p0:"));
  });

  it("GIVEN una copia con la misma versión que informa sync_studio WHEN se pide el catálogo THEN no sale ninguna lectura", async () => {
    await guardarCatalogo(COACH, "g2:p0:", [SENTADILLA, REMO]);

    await cargarCatalogoEjercicios({ userId: COACH, versionConocida: "g2:p0:" });

    expect(lecturas()).toBe("");
    expect(useCoachStudioStore.getState().ejercicios).toEqual([SENTADILLA, REMO]);
  });
});
