import * as React from "react";
import { beforeEach, describe, expect, it, vi, beforeAll } from "vitest";

// GOZS-1437 (T-04, ADR-006): `obtener_alumnos_estancados` recorre todas las series de los alumnos
// visibles (15 s con 500 mil series en la base de prueba). Iba en el `Promise.all` del layout, así que
// cada carga de Studio la esperaba aunque la sección no la usara. Ahora la pide el navegador solo en
// Inicio y Dashboard, con 5 minutos de frescura, y ninguna sección la espera para mostrarse.
// El ranking general dejó de leer `v_prs` entera: filtra por los alumnos que muestra la pantalla.
// GOZS-1448 (T-21d): ya no lee `v_prs`; una `vista_ranking` por ejercicio.

const ESTANCADOS = "obtener_alumnos_estancados";

const red = vi.hoisted(() => {
  type Modo = "colgada" | "falla" | "diferida";
  const estado = {
    rpc: [] as string[],
    modoEstancados: "colgada" as Modo,
    filasEstancados: [] as Array<{ alumno_id: string; dias_sin_pr: number }>,
    soltarEstancados: [] as Array<() => void>,
    alumnos: [] as Array<Record<string, unknown>>,
    // Lecturas a tablas con sus filtros: [tabla, [operación, ...args][]]
    lecturas: [] as Array<{ tabla: string; ops: Array<[string, ...unknown[]]> }>,
    vPrs: [] as Array<Record<string, unknown>>,
    argsVista: [] as Array<Record<string, unknown>>,
  };
  const builder = (tabla: string, unica = false) => {
    const lectura = { tabla, ops: [] as Array<[string, ...unknown[]]> };
    estado.lecturas.push(lectura);
    let sola = unica;
    const b: any = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") {
            const dato =
              tabla === "perfiles" && sola
                ? { rol: "ENTRENADOR", nombre_completo: "Coach Prueba" }
                : tabla === "v_prs"
                  ? estado.vPrs
                  : [];
            return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
              Promise.resolve({ data: dato, error: null }).then(res, rej);
          }
          return (...args: unknown[]) => {
            lectura.ops.push([String(prop), ...args]);
            if (prop === "maybeSingle" || prop === "single") sola = true;
            return b;
          };
        },
      },
    );
    return b;
  };
  const rpc = (nombre: string, args?: Record<string, unknown>) => {
    estado.rpc.push(nombre);
    if (nombre === "vista_ranking") {
      estado.argsVista.push(args ?? {});
      return Promise.resolve({
        data: { modo: "general", ejercicio_id: args?.p_ejercicio_id ?? null, reservas: [], filas: estado.vPrs, cursor: null },
        error: null,
      });
    }
    if (nombre === "obtener_alumnos_estancados") {
      if (estado.modoEstancados === "colgada") return new Promise(() => {});
      if (estado.modoEstancados === "falla") {
        return Promise.resolve({ data: null, error: { message: "canceling statement due to statement timeout" } });
      }
      return new Promise((res) => {
        estado.soltarEstancados.push(() => res({ data: estado.filasEstancados, error: null }));
      });
    }
    if (nombre === "sync_studio") {
      const n = estado.alumnos.length;
      return Promise.resolve({
        data: {
          sin_cambios: false,
          versiones: { perfil: "v1", staff: "v1", planes_membresia: "v1", directorio: "v1", catalogo: "v1" },
          bloques: {
            perfil: { user_id: coachActual.id, rol: "ENTRENADOR", nombre_completo: "Coach Prueba", acceso_financiero: false },
            staff: [],
            planes_membresia: [],
            directorio_p1: { filas: estado.alumnos, siguiente: null },
            contadores: { todos: n, al_dia: 0, pendiente: 0, nuevos: 0, activos: n, baja: 0, debe: 0, inactivos: 0 },
          },
        },
        error: null,
      });
    }
    // GOZS-1445: el directorio pide su página y sus contadores a la base.
    if (nombre === "vista_alumnos") {
      return Promise.resolve({ data: { filas: estado.alumnos, siguiente: null }, error: null });
    }
    if (nombre === "contar_alumnos") {
      const n = estado.alumnos.length;
      return Promise.resolve({ data: { todos: n, al_dia: 0, pendiente: 0, nuevos: 0, activos: n, baja: 0 }, error: null });
    }
    return Promise.resolve({ data: [], error: null });
  };
  const cliente = {
    from: (tabla: string) => builder(tabla),
    rpc,
    auth: {
      getUser: async () => ({ data: { user: { id: "00000000-0000-4000-8000-00000000c0ac" } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
    channel: () => {
      const ch: any = { on: () => ch, subscribe: () => ch };
      return ch;
    },
    removeChannel: () => Promise.resolve(),
  };
  const coachActual = { id: "" };
  const servidor = {
    from: (tabla: string) => builder(tabla),
    rpc,
    auth: {
      getUser: async () => ({
        data: { user: { id: coachActual.id, app_metadata: { rol: "ENTRENADOR" } } },
        error: null,
      }),
    },
  };
  return { estado, cliente, servidor, coachActual };
});

vi.mock("@/lib/supabase/client", () => ({ supabase: red.cliente, createClient: () => red.cliente }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => red.cliente }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => red.servidor }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));

import { render } from "@/test-utils/no-demo-literals";
import { StudioDatosProvider, type DatosStudio } from "@/components/coach/studio-datos";
import { syncStudioDesdeSupabase } from "@/services/alumnos-service";
import { armarSemillaDirectorio } from "@/services/vista-alumnos-service";
import { DashboardStudio } from "@/components/coach/secciones/dashboard-studio";
import { InicioStudio } from "@/components/coach/secciones/inicio-studio";
import { publicarIdentidadValidada } from "@/lib/identidad-alumno";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { useRankingStore } from "@/store/use-ranking-store";
import { useRestoDatasetStudio } from "@/lib/studio-hidratacion";
import { precargarSupabaseDiferido } from "@/__tests__/helpers/supabase-diferido";
import { olvidarSyncStudioUnificado } from "@/lib/sync-studio-unificado";

(globalThis as any).React = React;

const ANA = "11111111-1111-4111-8111-111111111437";
const BETO = "11111111-1111-4111-8111-111111111438";
const SENTADILLA = "33333333-3333-4333-8333-333333331437";

const alumno = (id: string, nombre: string, coach: string) => ({
  id,
  nombre_completo: nombre,
  email: `${id}@correo.test`,
  rol: "ALUMNO",
  estado_membresia: "ACTIVA",
  profesor_asignado_id: coach,
  created_at: "2026-11-01T00:00:00Z",
  updated_at: "2026-11-01T00:00:00Z",
});

// La caché de estancados vive en la pestaña y se indexa por coach: cada test usa un coach propio,
// así ninguno hereda la lectura de otro.
let n = 0;
function nuevoCoach(): string {
  n += 1;
  const id = `00000000-0000-4000-8000-${String(1437_0000_0000 + n).padStart(12, "0")}`;
  red.coachActual.id = id;
  red.estado.alumnos = [alumno(ANA, "Ana Torres", id), alumno(BETO, "Beto Díaz", id)];
  return id;
}

const llamadasEstancados = () => red.estado.rpc.filter((r) => r === ESTANCADOS).length;

async function vaciar() {
  for (let i = 0; i < 50; i++) await Promise.resolve();
}

/** Espera a la promesa o devuelve "pendiente" si no se resolvió tras vaciar las microtareas. */
async function resueltaOPendiente<T>(p: Promise<T>): Promise<T | "pendiente"> {
  let valor: T | "pendiente" = "pendiente";
  void p.then((v) => {
    valor = v;
  });
  for (let i = 0; i < 4; i++) await vaciar();
  return valor;
}

async function cargarDatosStudioLocal(): Promise<DatosStudio> {
  const sync = await syncStudioDesdeSupabase(red.servidor as any, {
    versiones: null,
    currentUserId: red.coachActual.id,
    currentUserRol: "ENTRENADOR",
  });
  return {
    userRole: sync.userRole,
    coachName: sync.coachName,
    userId: sync.userId,
    dataset: sync.dataset,
    semillaDirectorio: armarSemillaDirectorio(sync.userId, sync.directorioP1, sync.contadores),
  };
}

/**
 * Lo que entrega el layout. El renderer de los specs no implementa `React.use`, así que la sección
 * recibe los datos ya resueltos; si el layout sigue esperando a estancados, el test falla acá.
 */
async function datosDelLayout() {
  const datos = await resueltaOPendiente(cargarDatosStudioLocal());
  if (datos === "pendiente") throw new Error("El layout de Studio quedó esperando a obtener_alumnos_estancados.");
  return datos;
}

async function soltarEstancados() {
  red.estado.soltarEstancados.splice(0).forEach((soltar) => soltar());
  await vaciar();
}

// ADR-007 T07 (GOZS-1545): el cliente de Supabase llega por `import()` diferido; se carga una vez
// antes de los relojes falsos para que cada pedido salga en el mismo tick que antes.
beforeAll(async () => {
  await precargarSupabaseDiferido();
});

beforeEach(() => {
  // GOZS-1664: el unificador guarda la última respuesta por cliente; cada test arranca limpio.
  olvidarSyncStudioUnificado();
  red.estado.rpc = [];
  red.estado.lecturas = [];
  red.estado.modoEstancados = "colgada";
  red.estado.filasEstancados = [];
  red.estado.soltarEstancados = [];
  red.estado.vPrs = [];
  useCoachStudioStore.setState({ isLiveDatabase: false, alumnos: [], planes: [] });
  useRestoDatasetStudio.setState({ resto: null });
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
});

describe("GOZS-1437 · el layout de Studio no espera a estancados", () => {
  it("GIVEN una carga de /studio/agenda WHEN el layout trae los datos THEN no llama a obtener_alumnos_estancados y resuelve aunque la RPC no responda", async () => {
    nuevoCoach();
    const datos = await resueltaOPendiente(cargarDatosStudioLocal());

    expect(datos, "el layout quedó esperando a estancados").not.toBe("pendiente");
    expect(llamadasEstancados()).toBe(0);
    if (datos === "pendiente") return;
    expect(datos.dataset.alumnos.map((a) => a.id)).toEqual([ANA, BETO]);
    expect(datos).not.toHaveProperty("estancados");
  });
});

describe("GOZS-1437 · escenario trampa: estancados colgada o con error", () => {
  it.each(["colgada", "falla"] as const)(
    "GIVEN obtener_alumnos_estancados %s WHEN se abre Inicio THEN la lista de alumnos y los KPIs se ven, sin error ni esqueleto permanente",
    async (modo) => {
      nuevoCoach();
      red.estado.modoEstancados = modo;
      const vista = render(
        <StudioDatosProvider datos={await datosDelLayout()}>
          <InicioStudio />
        </StudioDatosProvider>,
      );

      await vi.waitFor(() => expect(vista.queryByTestId("alumnos-directory")).not.toBeNull(), { timeout: 3000 });
      expect(vista.queryByTestId("studio-loading-skeleton")).toBeNull();
      expect(vista.container.textContent).toContain("Ana Torres");
      expect(vista.container.textContent).toContain("Beto Díaz");
      await vi.waitFor(() => expect(vista.queryByTestId("kpi-alumnos-al-dia")).not.toBeNull());
      expect(vista.queryByRole("alert")).toBeNull();
      // La única sección que la usa la pidió una vez desde el navegador.
      await vi.waitFor(() => expect(llamadasEstancados()).toBe(1));
      vista.unmount();
    },
  );
});

describe("GOZS-1437 · Inicio muestra la lista y la marca llega después", () => {
  it("GIVEN una carga de /studio WHEN llega el dataset THEN la lista se ve sin la marca, y la marca aparece cuando llega estancados", async () => {
    nuevoCoach();
    red.estado.modoEstancados = "diferida";
    red.estado.filasEstancados = [{ alumno_id: ANA, dias_sin_pr: 41 }];
    const vista = render(
      <StudioDatosProvider datos={await datosDelLayout()}>
        <InicioStudio />
      </StudioDatosProvider>,
    );

    await vi.waitFor(() => expect(vista.container.textContent).toContain("Ana Torres"), { timeout: 3000 });
    expect(vista.queryByTestId(`badge-estancado-${ANA}`)).toBeNull();

    await vi.waitFor(() => expect(red.estado.soltarEstancados.length).toBeGreaterThan(0));
    await soltarEstancados();

    await vi.waitFor(() => expect(vista.queryByTestId(`badge-estancado-${ANA}`)).not.toBeNull());
    expect(vista.getByTestId(`badge-estancado-${ANA}`).getAttribute("title")).toContain("41 días");
    expect(vista.queryByTestId(`badge-estancado-${BETO}`)).toBeNull();
    vista.unmount();
  });
});

describe("GOZS-1437 · Dashboard: esqueleto mientras llega y 5 minutos de frescura", () => {
  it("GIVEN Dashboard abierto WHEN estancados no llegó THEN muestra el esqueleto del panel; al llegar, el panel con su texto", async () => {
    nuevoCoach();
    red.estado.modoEstancados = "diferida";
    red.estado.filasEstancados = [{ alumno_id: BETO, dias_sin_pr: 33 }];
    const vista = render(
      <StudioDatosProvider datos={await datosDelLayout()}>
        <DashboardStudio />
      </StudioDatosProvider>,
    );

    await vi.waitFor(() => expect(vista.queryByTestId("estancados-cargando")).not.toBeNull(), { timeout: 3000 });
    expect(vista.queryByTestId("alerta-estancamiento")).toBeNull();

    await vi.waitFor(() => expect(red.estado.soltarEstancados.length).toBeGreaterThan(0));
    await soltarEstancados();

    await vi.waitFor(() => expect(vista.queryByTestId("alerta-estancamiento")).not.toBeNull());
    expect(vista.queryByTestId("estancados-cargando")).toBeNull();
    const panel = vista.getByTestId("alerta-estancamiento");
    expect(panel.textContent).toContain("Alumnos estancados (30+ días sin PR)");
    expect(panel.textContent).toContain("Beto Díaz");
    expect(panel.textContent).toContain("33 días sin PR");
    vista.unmount();
  });

  it("GIVEN la RPC falla WHEN se abre Dashboard THEN el panel no queda en esqueleto", async () => {
    nuevoCoach();
    red.estado.modoEstancados = "falla";
    const vista = render(
      <StudioDatosProvider datos={await datosDelLayout()}>
        <DashboardStudio />
      </StudioDatosProvider>,
    );
    await vi.waitFor(() => expect(llamadasEstancados()).toBe(1), { timeout: 3000 });
    await vi.waitFor(() => expect(vista.queryByTestId("estancados-cargando")).toBeNull());
    expect(vista.queryByTestId("alerta-estancamiento")).toBeNull();
    vista.unmount();
  });

  it("GIVEN Dashboard abierto WHEN se vuelve a entrar antes de 5 minutos THEN no repite la RPC; después de 5 minutos, sí", async () => {
    nuevoCoach();
    red.estado.modoEstancados = "diferida";
    red.estado.filasEstancados = [{ alumno_id: BETO, dias_sin_pr: 33 }];
    const datos = await datosDelLayout();
    const abrir = () =>
      render(
        <StudioDatosProvider datos={datos}>
          <DashboardStudio />
        </StudioDatosProvider>,
      );

    const t0 = Date.now();
    const primera = abrir();
    await vi.waitFor(() => expect(red.estado.soltarEstancados.length).toBe(1));
    await soltarEstancados();
    await vi.waitFor(() => expect(primera.queryByTestId("alerta-estancamiento")).not.toBeNull());
    primera.unmount();
    expect(llamadasEstancados()).toBe(1);

    // Vuelve a entrar a los 4:59: se pinta lo guardado al instante, sin esqueleto ni pedido.
    const ahora = vi.spyOn(Date, "now").mockReturnValue(t0 + 4 * 60_000 + 59_000);
    try {
      const segunda = abrir();
      expect(segunda.queryByTestId("estancados-cargando")).toBeNull();
      expect(segunda.getByTestId("alerta-estancamiento").textContent).toContain("Beto Díaz");
      await vaciar();
      expect(llamadasEstancados()).toBe(1);
      segunda.unmount();

      // A los 5:01 venció: se vuelve a pedir (mostrando lo último mientras tanto).
      ahora.mockReturnValue(t0 + 5 * 60_000 + 1_000);
      const tercera = abrir();
      expect(tercera.queryByTestId("alerta-estancamiento")).not.toBeNull();
      await vi.waitFor(() => expect(llamadasEstancados()).toBe(2));
      tercera.unmount();
    } finally {
      ahora.mockRestore();
    }
  });
});

describe("GOZS-1437 / GOZS-1448 · ranking general sin leer v_prs", () => {
  it("GIVEN el ranking general WHEN carga THEN no lee v_prs: una sola vista_ranking acotada al ejercicio", async () => {
    const coach = nuevoCoach();
    publicarIdentidadValidada(red.cliente as any, coach);
    red.estado.vPrs = [
      { alumno_id: ANA, ejercicio_id: SENTADILLA, peso_kg: 70, reps: 1, fecha: "2026-12-01", serie_id: "s-ana" },
    ];
    red.estado.argsVista = [];
    useRankingStore.setState({ prs: [], syncError: null });

    await useRankingStore.getState().cargarVistaRanking(null, SENTADILLA, { forzar: true });

    expect(red.estado.lecturas.filter((l) => l.tabla === "v_prs")).toHaveLength(0);
    expect(red.estado.argsVista).toHaveLength(1);
    expect(red.estado.argsVista[0]).toMatchObject({ p_ejercicio_id: SENTADILLA });
    expect(useRankingStore.getState().prs.map((p) => p.alumno_id)).toEqual([ANA]);
  });
});

