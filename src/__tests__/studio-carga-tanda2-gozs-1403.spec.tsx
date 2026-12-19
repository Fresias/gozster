import * as React from "react";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi, beforeAll } from "vitest";
import type { DatosStudio } from "@/components/coach/studio-datos";
import type { DiaRutina, Ejercicio, EjercicioEnRutina, PlanEntrenamiento } from "@/types/database.types";

/**
 * GOZS-1403 · Tanda 2 (Bloques 1–4):
 * - Bloque 1: Agenda desbloqueada de <ConDatos>, caché LRU multi-rango (30 s, evicción > 6,
 *   invalidación por mutaciones y Realtime), clases_fijas desacopladas y prefetch oportunista.
 * - Bloque 2: /login vía app_metadata (0 query perfiles si claims completos, fallback si falta),
 *   sin fetch(redirectTo), árbol de rutinas lazy, paralelización de lecturas en fetchLiveDatasetFromSupabase,
 *   y «Clases de hoy» sin falso vacío ni setTimeout(0).
 * - Bloque 3: split de studio-secciones en 4 módulos independientes, next/dynamic + defer idle de ChatFab,
 *   desacoplo de session-scope.ts y critical-alerts-data.ts sin arrastrar useAthleteStore/useRankingStore.
 * - Bloque 4: recarga liviana tras mutar rutinas (0 getUser / 0 perfiles / 0 cobros) y userId síncrono en
 *   cargarCatalogoEjercicios (0 getSession).
 */

type QueryLog = {
  tabla: string;
  select?: string;
  filtros: Array<[string, string, unknown]>;
};

const COACH_ID = "00000000-0000-4000-8000-00000000c140";
const ALUMNO_ID = "00000000-0000-4000-8000-00000000a140";
const PLAN_A_ID = "00000000-0000-4000-8000-00000000p141";
const PLAN_B_ID = "00000000-0000-4000-8000-00000000p142";

const mocks = vi.hoisted(() => ({
  routerPush: vi.fn(),
  routerPrefetch: vi.fn(),
  routerRefresh: vi.fn(),
  searchParams: new URLSearchParams(),
  pathname: "/studio",
  queries: [] as QueryLog[],
  rpcs: [] as string[],
  tableData: {} as Record<string, unknown[]>,
  tableDeferred: {} as Record<string, Promise<{ data: unknown[]; error: null }>>,
  signInResult: null as any,
  realtimeCb: null as (() => void) | null,
  getSessionSpy: null as any,
  getUserSpy: null as any,
}));

function buildMockClient() {
  mocks.getSessionSpy = vi.fn(async () => ({ data: { session: { user: { id: COACH_ID } } }, error: null }));
  mocks.getUserSpy = vi.fn(async () => ({ data: { user: { id: COACH_ID } }, error: null }));
  return {
    auth: {
      signInWithPassword: vi.fn(async () => mocks.signInResult),
      getUser: mocks.getUserSpy,
      getSession: mocks.getSessionSpy,
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe() {} } } })),
      signOut: vi.fn(async () => ({ error: null })),
    },
    from(tabla: string) {
      const log: QueryLog = { tabla, filtros: [] };
      mocks.queries.push(log);
      const resolver = () => {
        if (mocks.tableDeferred[tabla]) return mocks.tableDeferred[tabla]!;
        return Promise.resolve({ data: mocks.tableData[tabla] ?? [], error: null });
      };
      const chain: any = {
        select(cols?: string) {
          log.select = cols;
          return chain;
        },
        insert() {
          return chain;
        },
        update() {
          return chain;
        },
        delete() {
          return chain;
        },
        eq(c: string, v: unknown) {
          log.filtros.push(["eq", c, v]);
          return chain;
        },
        neq(c: string, v: unknown) {
          log.filtros.push(["neq", c, v]);
          return chain;
        },
        gte(c: string, v: unknown) {
          log.filtros.push(["gte", c, v]);
          return chain;
        },
        lt(c: string, v: unknown) {
          log.filtros.push(["lt", c, v]);
          return chain;
        },
        in(c: string, v: unknown) {
          log.filtros.push(["in", c, v]);
          return chain;
        },
        or(expr: string) {
          log.filtros.push(["or", expr, null]);
          return chain;
        },
        is(c: string, v: unknown) {
          log.filtros.push(["is", c, v]);
          return chain;
        },
        order() {
          return chain;
        },
        limit() {
          return chain;
        },
        single: async () => {
          const r = await resolver();
          return { data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: r.error };
        },
        maybeSingle: async () => {
          const r = await resolver();
          return { data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: r.error };
        },
        then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => resolver().then(ok, ko),
      };
      return chain;
    },
    rpc: vi.fn(async (nombre: string) => {
      mocks.rpcs.push(nombre);
      // GOZS-1658 (OPT-15): la lista de planes es 1 llamada a `vista_planes_rutinas` (se cuenta como lectura).
      if (nombre === "vista_planes_rutinas") {
        mocks.queries.push({ tabla: PLANES_RPC, filtros: [] });
        const r = await (mocks.tableDeferred.planes_entrenamiento ??
          Promise.resolve({ data: mocks.tableData.planes_entrenamiento ?? [], error: null }));
        return { data: { planes: r.data }, error: r.error };
      }
      // GOZS-1407: la grilla de la Agenda es 1 llamada a `obtener_agenda_rango` (se cuenta como lectura).
      if (nombre === "obtener_agenda_rango") {
        mocks.queries.push({ tabla: AGENDA, filtros: [] });
        return {
          data: {
            clases: mocks.tableData.clases ?? [],
            reservas: mocks.tableData.reservas ?? [],
            profesores: [],
            feedbacks: [],
          },
          error: null,
        };
      }
      return { data: [], error: null };
    }),
    channel: vi.fn(() => {
      const ch: any = {
        on(_ev: string, _filter: unknown, cb: () => void) {
          mocks.realtimeCb = cb;
          return ch;
        },
        subscribe() {
          return ch;
        },
      };
      return ch;
    }),
    removeChannel: vi.fn(),
  };
}

const mockClientRef = vi.hoisted(() => ({ current: null as any }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mocks.routerPush,
    prefetch: mocks.routerPrefetch,
    refresh: mocks.routerRefresh,
  }),
  useSearchParams: () => mocks.searchParams,
  usePathname: () => mocks.pathname,
}));

vi.mock("@/lib/supabase/client", () => ({
  supabase: new Proxy({}, { get: (_t, k) => mockClientRef.current?.[k as string] }),
}));

vi.mock("@/lib/supabase/browser", async (orig) => ({
  ...(await orig<typeof import("@/lib/supabase/browser")>()),
  createClient: () => mockClientRef.current,
}));

import { fireEvent, render } from "@/test-utils/no-demo-literals";
import LoginPage from "@/app/login/page";
import { StudioDatosProvider } from "@/components/coach/studio-datos";
import { AgendaStudio } from "@/components/coach/secciones/agenda-studio";
import { RutinasStudio } from "@/components/coach/secciones/rutinas-studio";
import { ClasesHoyAtajosChat } from "@/components/coach/clases-hoy-atajos-chat";
import { StudioShell } from "@/components/coach/studio-shell";
import { ClassAgenda } from "@/components/coach/class-agenda";
import {
  AGENDA_FRESCURA_MS,
  AGENDA_LRU_MAX,
  useClasesStore,
} from "@/store/use-clases-store";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useChatStore } from "@/store/use-chat-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import {
  cargarCatalogoEjercicios,
  hidratarStudioUnaVez,
  useRestoDatasetStudio,
} from "@/lib/studio-hidratacion";
import { pedirEnLaIntencion } from "@/lib/intencion-studio";
import {
  fetchPlanesYArbolAfectado,
  fetchPlanesYCompartidosLazy,
} from "@/services/alumnos-service";
import { olvidarIdentidadAlumno, publicarIdentidadValidada } from "@/lib/identidad-alumno";
import { activarUsuarioStorage } from "@/lib/session-scope";
import { registerScopedStore } from "@/lib/session-store-registry";
import { abrirRealtimeDiferido, desinstalarIdleManual, instalarIdleManual, precargarSupabaseDiferido } from "@/__tests__/helpers/supabase-diferido";

const AGENDA = "rpc:obtener_agenda_rango";
const PLANES_RPC = "rpc:vista_planes_rutinas";
const contarTabla = (tabla: string) => mocks.queries.filter((q) => q.tabla === tabla).length;

function semanaN(offsetSemanas: number) {
  const base = new Date("2026-12-07T03:00:00.000Z").getTime();
  const msSemana = 7 * 24 * 60 * 60 * 1000;
  return {
    desde: new Date(base + offsetSemanas * msSemana).toISOString(),
    hasta: new Date(base + (offsetSemanas + 1) * msSemana).toISOString(),
  };
}

function datosStudioFixture(): DatosStudio {
  return {
    coachName: "Coach Test",
    userRole: "ENTRENADOR",
    userId: COACH_ID,
    dataset: {
      alumnos: [
        {
          id: ALUMNO_ID,
          nombre_completo: "Alumno Test Studio",
          email: "alumno@test.local",
          rol: "ALUMNO",
          estado_membresia: "ACTIVA",
          profesor_asignado_id: COACH_ID,
          fecha_baja: null,
          created_at: "2026-10-01T00:00:00Z",
          updated_at: "2026-10-01T00:00:00Z",
        },
      ],
      planes: [
        {
          id: PLAN_A_ID,
          profesor_id: COACH_ID,
          alumno_id: ALUMNO_ID,
          nombre: "Plan Base A",
          tipo: "DE_ALUMNO",
          estado: "ACTIVO",
          comentarios: null,
          fecha_inicio: "2026-11-01T00:00:00Z",
          fecha_fin: null,
          tags: [],
          created_at: "2026-11-01T00:00:00Z",
          updated_at: "2026-11-01T00:00:00Z",
        },
      ],
      dias: [],
      ejerciciosEnRutina: [],
      ejercicios: [],
      currentUserId: COACH_ID,
      currentUserRol: "ENTRENADOR",
      arbolRutinasPendiente: true,
      planesCompartidos: [],
      entrenadoresStaff: [],
    },
  };
}

// ADR-007 T07 (GOZS-1545): el cliente de Supabase llega por `import()` diferido; se carga una vez
// antes de los relojes falsos para que cada pedido salga en el mismo tick que antes.
beforeAll(async () => {
  await precargarSupabaseDiferido();
});

beforeEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  mocks.queries.length = 0;
  mocks.rpcs.length = 0;
  mocks.tableData = {};
  mocks.tableDeferred = {};
  mocks.realtimeCb = null;
  mocks.searchParams = new URLSearchParams();
  mocks.pathname = "/studio";
  mockClientRef.current = buildMockClient();
  olvidarIdentidadAlumno();
  useRestoDatasetStudio.setState({ resto: null });
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [] });
  useClasesStore.setState(useClasesStore.getInitialState(), true);
  useCoachStudioStore.setState(useCoachStudioStore.getInitialState(), true);
  useChatStore.setState(useChatStore.getInitialState(), true);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("GOZS-1403 · Bloque 1: Agenda fría, caché LRU multi-rango, clases_fijas y prefetch", () => {
  it("1.1 AgendaStudio monta ClassAgenda y dispara cargarAgenda aunque la promesa del dataset siga pendiente (sin esperar cobros/planes)", async () => {
    const nuncaResuelve = new Promise<DatosStudio>(() => {});
    const { container, unmount } = render(
      <StudioDatosProvider datos={nuncaResuelve}>
        <AgendaStudio />
      </StudioDatosProvider>,
    );

    await vi.waitFor(() => expect(contarTabla(AGENDA)).toBe(1));
    expect(container.querySelector('[data-testid="view-week-btn"]')).not.toBeNull();
    expect(contarTabla("cobros")).toBe(0);
    expect(contarTabla("contrataciones")).toBe(0);
    expect(contarTabla(PLANES_RPC)).toBe(0);
    unmount();
  });

  it("1.2 Caché LRU multi-rango: hits < 30s, evicción > 6 rangos e invalidación por mutaciones y Realtime", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t0 = new Date("2026-12-07T15:00:00-03:00").getTime();
    vi.setSystemTime(t0);

    // Semanas 0..5 (6 rangos) caben en LRU
    for (let i = 0; i < AGENDA_LRU_MAX; i++) {
      mocks.tableData.clases = [
        { id: `clase-sem-${i}`, actividad: "BOXEO", inicio: semanaN(i).desde, estado: "PROGRAMADA" },
      ];
      await useClasesStore.getState().cargarAgenda(semanaN(i));
    }
    expect(contarTabla(AGENDA)).toBe(AGENDA_LRU_MAX);
    // Volver a semana 0 y semana 2 dentro de 30s: 0 queries extra y restaura clases
    await useClasesStore.getState().cargarAgenda(semanaN(0));
    expect(useClasesStore.getState().clases[0]?.id).toBe("clase-sem-0");
    await useClasesStore.getState().cargarAgenda(semanaN(2));
    expect(useClasesStore.getState().clases[0]?.id).toBe("clase-sem-2");
    expect(contarTabla(AGENDA)).toBe(AGENDA_LRU_MAX);

    // Visitar un 7º rango evicta la menos usada recientemente (semana 1, porque 0 y 2 se tocaron recién)
    await useClasesStore.getState().cargarAgenda(semanaN(6));
    expect(contarTabla(AGENDA)).toBe(AGENDA_LRU_MAX + 1);
    await useClasesStore.getState().cargarAgenda(semanaN(1));
    expect(contarTabla(AGENDA)).toBe(AGENDA_LRU_MAX + 2);

    // Invalidación por Realtime: dispara relectura en la próxima cargarAgenda del mismo rango
    // ADR-007 T07: el canal se abre en idle (`programarRealtimeResync`).
    instalarIdleManual();
    const unsub = useClasesStore.getState().subscribeToRealtime();
    await abrirRealtimeDiferido();
    expect(mocks.realtimeCb).toBeTypeOf("function");
    mocks.realtimeCb?.();
    unsub();
    desinstalarIdleManual();
    await useClasesStore.getState().cargarAgenda(semanaN(1));
    expect(contarTabla(AGENDA)).toBeGreaterThanOrEqual(AGENDA_LRU_MAX + 3);

    // Expiración por TTL (> 30s) relee
    const antesTtl = contarTabla(AGENDA);
    vi.setSystemTime(t0 + AGENDA_FRESCURA_MS + 1);
    await useClasesStore.getState().cargarAgenda(semanaN(1));
    expect(contarTabla(AGENDA)).toBe(antesTtl + 1);
  });

  it("1.3 clases_fijas desacoplado de la semana: 1 lectura entre 3 semanas y se invalida al mutar una clase fija", async () => {
    const fijaId = "00000000-0000-4000-8000-00000000cf01";
    mocks.tableData.clases_fijas = [{ id: fijaId, alumno_id: ALUMNO_ID, horario_id: "00000000-0000-4000-8000-0000000000h1" }];
    await useClasesStore.getState().cargarAgenda(semanaN(0));
    await useClasesStore.getState().cargarAgenda(semanaN(1));
    await useClasesStore.getState().cargarAgenda(semanaN(2));
    expect(contarTabla("clases_fijas")).toBe(1);

    // Mutar clases fijas invalida la caché larga
    await useClasesStore.getState().quitarClaseFija(fijaId);
    await useClasesStore.getState().cargarAgenda(semanaN(3));
    expect(contarTabla("clases_fijas")).toBe(2);
  });

  it("1.3b OPT-23 (23.2): clases_fijas pide solo sus columnas y el join; si falla no hay respaldo select('*')", async () => {
    (mocks.tableDeferred as Record<string, unknown>).clases_fijas = Promise.resolve({ data: null, error: { message: "join roto" } });
    await useClasesStore.getState().cargarAgenda(semanaN(0), { forzar: true });
    const fijas = mocks.queries.filter((q) => q.tabla === "clases_fijas");
    expect(fijas.map((q) => q.select)).toEqual([
      "id, alumno_id, horario_id, created_at, clases_horario(actividad, dia_semana, hora_inicio)",
    ]);
  });

  it("1.4 Prefetch oportunista: al estabilizar semana N precalienta N+1 en LRU y navegar no re-consulta; desmontar antes cancela", async () => {
    vi.useFakeTimers();
    const hoy = new Date("2026-12-07T15:00:00-03:00");
    vi.setSystemTime(hoy);
    useClasesStore.setState({ testAhora: hoy.toISOString() });

    const { unmount } = render(<ClassAgenda />);
    await vi.waitFor(() => expect(contarTabla(AGENDA)).toBe(1));

    // Desmontar antes de los 500 ms cancela el prefetch
    unmount();
    await vi.advanceTimersByTimeAsync(1000);
    expect(contarTabla(AGENDA)).toBe(1);

    // Volver a montar y dejar estabilizar: dispara prefetch de semana siguiente (clases pasa de 1 → 2)
    useClasesStore.setState(useClasesStore.getInitialState(), true);
    useClasesStore.setState({ testAhora: hoy.toISOString() });
    mocks.queries.length = 0;

    const vista = render(<ClassAgenda />);
    await vi.waitFor(() => expect(contarTabla(AGENDA)).toBe(1));
    await vi.advanceTimersByTimeAsync(600);
    await vi.waitFor(() => expect(contarTabla(AGENDA)).toBe(2));
    vista.unmount();
  });
});

describe("GOZS-1403 · Bloque 2: Login → Inicio", () => {
  it("2.1 + 2.2 /login con app_metadata completos evita consultar perfiles y no dispara fetch(redirectTo)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response() as any);
    const replaceSpy = vi.fn();
    const prevWindow = (globalThis as any).window;
    (globalThis as any).window = { location: { replace: replaceSpy, assign: vi.fn(), origin: "http://localhost:3000" } };
    mocks.signInResult = {
      data: {
        user: {
          id: COACH_ID,
          email: "coach@test.local",
          app_metadata: { rol: "ENTRENADOR", must_change_password: false },
          user_metadata: {},
        },
      },
      error: null,
    };

    try {
      const { container, unmount } = render(<LoginPage />);
      const emailInput = container.querySelector("#email") as HTMLElement;
      const passInput = container.querySelector("#password") as HTMLElement;
      fireEvent.change(emailInput, { target: { value: "coach@test.local" } });
      fireEvent.change(passInput, { target: { value: "secreto123" } });
      const form = container.querySelector("form") as any;
      await form.__reactProps.onSubmit({ preventDefault: () => {} });

      await vi.waitFor(() => expect(replaceSpy).toHaveBeenCalledWith("/studio"));
      expect(contarTabla("perfiles")).toBe(0);
      expect(fetchSpy).not.toHaveBeenCalled();
      unmount();
    } finally {
      (globalThis as any).window = prevWindow;
    }
  });

  it.each([
    ["ALUMNO", "/athlete"],
    ["ENTRENADOR", "/studio"],
  ])(
    "2.1 /login con app_metadata { rol: %s } sin must_change_password (claim borrado por el trigger) no consulta perfiles",
    async (rol, destino) => {
      const replaceSpy = vi.fn();
      const prevWindow = (globalThis as any).window;
      (globalThis as any).window = { location: { replace: replaceSpy, assign: vi.fn(), origin: "http://localhost:3000" } };
      mocks.signInResult = {
        data: {
          user: { id: COACH_ID, email: "usuario@test.local", app_metadata: { rol }, user_metadata: {} },
        },
        error: null,
      };
      mocks.tableData.perfiles = [{ rol, debe_cambiar_password: false }];

      try {
        const { container, unmount } = render(<LoginPage />);
        fireEvent.change(container.querySelector("#email") as HTMLElement, { target: { value: "usuario@test.local" } });
        fireEvent.change(container.querySelector("#password") as HTMLElement, { target: { value: "secreto123" } });
        const form = container.querySelector("form") as any;
        await form.__reactProps.onSubmit({ preventDefault: () => {} });

        await vi.waitFor(() => expect(replaceSpy).toHaveBeenCalledWith(destino));
        expect(contarTabla("perfiles")).toBe(0);
        unmount();
      } finally {
        (globalThis as any).window = prevWindow;
      }
    },
  );

  it("2.1 fallback: /login sin rol en app_metadata consulta perfiles y redirige ALUMNO a /athlete", async () => {
    const replaceSpy = vi.fn();
    const prevWindow = (globalThis as any).window;
    (globalThis as any).window = { location: { replace: replaceSpy, assign: vi.fn(), origin: "http://localhost:3000" } };
    mocks.signInResult = {
      data: {
        user: {
          id: ALUMNO_ID,
          email: "alumno@test.local",
          app_metadata: {},
          user_metadata: {},
        },
      },
      error: null,
    };
    mocks.tableData.perfiles = [{ rol: "ALUMNO", debe_cambiar_password: false }];

    try {
      const { container, unmount } = render(<LoginPage />);
      const emailInput = container.querySelector("#email") as HTMLElement;
      const passInput = container.querySelector("#password") as HTMLElement;
      fireEvent.change(emailInput, { target: { value: "alumno@test.local" } });
      fireEvent.change(passInput, { target: { value: "secreto123" } });
      const form = container.querySelector("form") as any;
      await form.__reactProps.onSubmit({ preventDefault: () => {} });

      await vi.waitFor(() => expect(replaceSpy).toHaveBeenCalledWith("/athlete"));
      expect(contarTabla("perfiles")).toBe(1);
      unmount();
    } finally {
      (globalThis as any).window = prevWindow;
    }
  });

  it("2.3 árbol lazy por plan (OPT-15, GOZS-1667): 0 dias_rutina en Inicio y al entrar/apuntar a Rutinas, que pide 1 vez la lista", async () => {
    const datos = datosStudioFixture();
    hidratarStudioUnaVez(datos.dataset);
    expect(contarTabla("dias_rutina")).toBe(0);
    useCoachStudioStore.setState({ planes: [], planesPendientes: true });
    mocks.tableData.planes_entrenamiento = datos.dataset.planes;

    // La intención de navegar a Rutinas adelanta la lista con conteos, no el árbol.
    pedirEnLaIntencion("/studio/rutinas", "/studio", { prefetch: mocks.routerPrefetch });
    await vi.waitFor(() => expect(mocks.rpcs.filter((r) => r === "vista_planes_rutinas")).toHaveLength(1));
    await vi.waitFor(() => expect(useCoachStudioStore.getState().planesPendientes).toBe(false));

    // Montar RutinasStudio después no duplica la lista ni baja el árbol.
    const { unmount } = render(
      <StudioDatosProvider datos={datos}>
        <RutinasStudio />
      </StudioDatosProvider>,
    );
    await Promise.resolve();
    expect(mocks.rpcs.filter((r) => r === "vista_planes_rutinas")).toHaveLength(1);
    expect(contarTabla("dias_rutina")).toBe(0);
    unmount();
  });

  // ADR-007 T05b: planes y compartidos se leen en paralelo bajo demanda sin volcar perfiles ni cobros.
  it("2.4 fetchPlanesYCompartidosLazy dispara vista_planes_rutinas y planes_compartidos en paralelo sin tocar perfiles ni cobros", async () => {
    let resolverPlanes!: (v: { data: unknown[]; error: null }) => void;
    mocks.tableDeferred.planes_entrenamiento = new Promise((r) => {
      resolverPlanes = r;
    });

    const promesa = fetchPlanesYCompartidosLazy(
      { userId: COACH_ID, userRol: "ENTRENADOR", alumnoIds: [] },
      mockClientRef.current,
    );

    await vi.waitFor(() => {
      expect(contarTabla(PLANES_RPC)).toBe(1);
      expect(contarTabla("planes_compartidos")).toBe(1);
    });

    resolverPlanes({ data: [], error: null });
    await promesa;
    expect(contarTabla("perfiles")).toBe(0);
    expect(contarTabla("cobros")).toBe(0);
  });

  it("2.5 Clases de hoy: muestra skeleton mientras carga (sin falso vacío) y reusa caché fresca de Agenda con 0 queries", async () => {
    const hoyIso = new Date().toISOString();
    useClasesStore.setState({
      clases: [],
      cargandoClasesHoy: true,
      clasesHoyCargadas: false,
    });
    const vistaCarga = render(<ClasesHoyAtajosChat isLiveMode />);
    expect(vistaCarga.queryByTestId("clases-hoy-cargando")).not.toBeNull();
    expect(vistaCarga.container.textContent).not.toContain("No hay clases programadas para hoy");
    vistaCarga.unmount();

    // Cargar hoy en frío: 1 query a clases
    mocks.tableData.clases = [
      { id: "clase-hoy-1", actividad: "FUNCIONAL", inicio: hoyIso, fin: hoyIso, capacidad: 12, estado: "PROGRAMADA", reservas: [] },
    ];
    await useClasesStore.getState().cargarClasesHoyStudio();
    expect(contarTabla("clases")).toBe(1);
    expect(useClasesStore.getState().clasesHoyCargadas).toBe(true);

    // Segunda llamada dentro de ventana fresca: 0 queries adicionales
    await useClasesStore.getState().cargarClasesHoyStudio();
    expect(contarTabla("clases")).toBe(1);
  });
});

describe("GOZS-1403 · Bloque 3: Split de rutas, next/dynamic, idle chat y desacoplo de stores", () => {
  it("3.1 + 3.3 Las 4 páginas de Studio importan módulos de sección dedicados y session-scope.ts no importa stores estáticamente", async () => {
    const leer = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");

    expect(leer("src/app/(coach)/studio/page.tsx")).toContain("@/components/coach/secciones/inicio-studio");
    expect(leer("src/app/(coach)/studio/agenda/page.tsx")).toContain("@/components/coach/secciones/agenda-studio");
    expect(leer("src/app/(coach)/studio/rutinas/page.tsx")).toContain("@/components/coach/secciones/rutinas-studio");
    expect(leer("src/app/(coach)/studio/dashboard/page.tsx")).toContain("@/components/coach/secciones/dashboard-studio");

    const sessionScopeSrc = leer("src/lib/session-scope.ts");
    expect(sessionScopeSrc).not.toMatch(/from\s+["']@\/store\//);
    expect(leer("src/components/coach/critical-alerts-data.ts")).not.toContain("use-athlete-store");

    // Verificar que activarUsuarioStorage sigue reseteando todos los stores registrados vía registro desacoplado
    const resetSpy = vi.fn();
    registerScopedStore({ id: "test-tanda2-store", reset: resetSpy });
    await activarUsuarioStorage("00000000-0000-4000-8000-000000009999");
    expect(resetSpy).toHaveBeenCalledTimes(1);
  });

  it("3.2 StudioShell difiere syncWithSupabase de Chat a idle y sincroniza de inmediato si el usuario abre el chat", async () => {
    // ADR-007 T07 (GOZS-1545): el chat del armazón vive en un módulo que baja después de hidratar;
    // se carga antes de los relojes falsos para que su import() resuelva en microtareas.
    await import("@/components/coach/chat-sincronizacion");
    vi.useFakeTimers();
    const prevWindow = (globalThis as any).window;
    const prevDocument = (globalThis as any).document;
    const prevNavDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", {
      value: { onLine: true, userAgent: "vitest" },
      configurable: true,
    });
    (globalThis as any).window = {
      matchMedia: () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }),
      addEventListener: () => {},
      removeEventListener: () => {},
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      innerWidth: 1280,
      location: { pathname: "/studio", search: "" },
    };
    (globalThis as any).document = {
      documentElement: { classList: { contains: () => false, add: () => {}, remove: () => {} } },
      addEventListener: () => {},
      removeEventListener: () => {},
      body: { style: {} },
    };

    let vista: ReturnType<typeof render> | null = null;
    let vistaAbierta: ReturnType<typeof render> | null = null;
    try {
      const syncSpy = vi.fn(async () => {});
      useCoachStudioStore.setState({ isChatOpen: false });
      useChatStore.setState({ syncWithSupabase: syncSpy as any });

      vista = render(
        <StudioShell>
          <div>contenido</div>
        </StudioShell>,
      );

      // Al montar no dispara sync inmediata
      expect(syncSpy).not.toHaveBeenCalled();

      // Tras idle (fallback timeout) sincroniza 1 vez
      await vi.advanceTimersByTimeAsync(1300);
      expect(syncSpy).toHaveBeenCalledTimes(1);
      vista.unmount();
      vista = null;

      // Si abre el chat antes del idle, sincroniza de inmediato
      syncSpy.mockClear();
      useCoachStudioStore.setState({ isChatOpen: true });
      useChatStore.setState({ syncWithSupabase: syncSpy as any });
      vistaAbierta = render(
        <StudioShell>
          <div>contenido</div>
        </StudioShell>,
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(syncSpy).toHaveBeenCalledTimes(1);
      vistaAbierta.unmount();
      vistaAbierta = null;
    } finally {
      vista?.unmount();
      vistaAbierta?.unmount();
      (globalThis as any).window = prevWindow;
      (globalThis as any).document = prevDocument;
      if (prevNavDesc) Object.defineProperty(globalThis, "navigator", prevNavDesc);
    }
  });
});

describe("GOZS-1403 · Bloque 4: Recarga liviana de rutinas y userId síncrono en catálogo", () => {
  it("4.1 fetchPlanesYArbolAfectado y recargarRutinasAfectadas releen solo la lista de planes (vista_planes_rutinas) + árbol afectado (0 getUser, 0 perfiles, 0 cobros, 0 ejercicios)", async () => {
    const planActualizado: PlanEntrenamiento = {
      id: PLAN_A_ID,
      profesor_id: COACH_ID,
      alumno_id: ALUMNO_ID,
      nombre: "Plan Base A v2",
      tipo: "DE_ALUMNO",
      estado: "ACTIVO",
      comentarios: null,
      fecha_inicio: "2026-11-01T00:00:00Z",
      fecha_fin: null,
      tags: [],
      created_at: "2026-11-01T00:00:00Z",
      updated_at: "2026-12-01T00:00:00Z",
    };
    const diaIntactoB: DiaRutina = {
      id: "dia-b-1",
      plan_id: PLAN_B_ID,
      nombre: "Día B intacto",
      orden: 1,
      created_at: "2026-11-01T00:00:00Z",
      updated_at: "2026-11-01T00:00:00Z",
    };
    const ejIntactoB: EjercicioEnRutina = {
      id: "er-b-1",
      dia_id: "dia-b-1",
      ejercicio_id: "ej-1",
      orden: 1,
      series: 3,
      repeticiones: "10",
      descanso_segundos: 60,
      rpe_objetivo: 8,
      notas: null,
      es_superserie: false,
      grupo_superserie: null,
      tipo_serie: "NORMAL",
      created_at: "2026-11-01T00:00:00Z",
      updated_at: "2026-11-01T00:00:00Z",
    };

    const planIntactoB: PlanEntrenamiento = {
      ...planActualizado,
      id: PLAN_B_ID,
      nombre: "Plan B intacto",
    };

    useCoachStudioStore.setState({
      currentUserId: COACH_ID,
      currentUserRol: "ENTRENADOR",
      alumnos: datosStudioFixture().dataset.alumnos,
      planes: [datosStudioFixture().dataset.planes[0]!, planIntactoB],
      dias: [diaIntactoB],
      ejerciciosEnRutina: [ejIntactoB],
      arbolRutinasPendiente: false,
    });

    mocks.tableData.planes_entrenamiento = [planActualizado, planIntactoB];
    mocks.tableData.dias_rutina = [
      {
        id: "dia-a-nuevo",
        plan_id: PLAN_A_ID,
        nombre: "Día 1 actualizado",
        orden: 1,
        ejercicios_en_rutina: [
          { id: "er-a-nuevo", dia_id: "dia-a-nuevo", ejercicio_id: "ej-2", orden: 1, series: 4, repeticiones: "8" },
        ],
      },
    ];

    const res = await fetchPlanesYArbolAfectado(
      {
        userId: COACH_ID,
        userRol: "ENTRENADOR",
        alumnoIds: [ALUMNO_ID],
        planIdsAfectados: [PLAN_A_ID],
      },
      mockClientRef.current,
    );
    expect(res?.planes[0]?.nombre).toBe("Plan Base A v2");
    expect(res?.arbolAfectado?.dias.map((d) => d.id)).toEqual(["dia-a-nuevo"]);
    expect(mocks.getUserSpy).not.toHaveBeenCalled();
    expect(contarTabla("perfiles")).toBe(0);
    expect(contarTabla("cobros")).toBe(0);
    expect(contarTabla("ejercicios")).toBe(0);

    // Ahora vía acción del store: preserva el árbol de PLAN_B mientras actualiza PLAN_A
    mocks.queries.length = 0;
    await useCoachStudioStore.getState().recargarRutinasAfectadas([PLAN_A_ID]);
    const st = useCoachStudioStore.getState();
    expect(st.planes.find((p) => p.id === PLAN_A_ID)?.nombre).toBe("Plan Base A v2");
    expect(st.dias.map((d) => d.id).sort()).toEqual(["dia-a-nuevo", "dia-b-1"]);
    expect(st.ejerciciosEnRutina.map((e) => e.id).sort()).toEqual(["er-a-nuevo", "er-b-1"]);
    expect(mocks.getUserSpy).not.toHaveBeenCalled();
    expect(contarTabla("perfiles")).toBe(0);
    expect(contarTabla(PLANES_RPC)).toBe(1);
    expect(contarTabla("dias_rutina")).toBe(1);
  });

  it("4.2 cargarCatalogoEjercicios resuelve userId de forma síncrona sin llamar auth.getSession()", async () => {
    const ej: Ejercicio = {
      id: "ej-cat-1",
      nombre: "Press Militar",
      musculos_principales: ["Hombros"],
      musculos_secundarios: [],
      url_video: null,
      creado_por: null,
      comentario: null,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    };
    mocks.tableData.ejercicios = [ej];
    publicarIdentidadValidada(mockClientRef.current, COACH_ID);

    await cargarCatalogoEjercicios({ userId: COACH_ID });

    expect(mocks.getSessionSpy).not.toHaveBeenCalled();
    expect(contarTabla("ejercicios")).toBeGreaterThanOrEqual(1);
    expect(useCoachStudioStore.getState().ejercicios).toHaveLength(1);
  });
});
