/**
 * ADR-007 T05b (GOZS-1543) · Escenario Trampa (commit `test:` primero).
 *
 * Verifica:
 * 1. El arranque de `/studio` (`cargarDatosStudio()`) usa exclusivamente `sync_studio`
 *    (0 llamadas a `obtener_dataset_studio`, `bootstrap_studio`, `cobros` o `auditoria_cambios`).
 * 2. Escenario trampa: con un arranque alimentado solo por `sync_studio` (sin volcado previo de
 *    `cobros`, `contrataciones` ni `planes`), los módulos secundarios (`ChatFab`, `ClassAgenda`,
 *    `CobrosStudio`/`CobrosPanel`, `Rutinas` y ficha de alumno) cargan sus datos bajo demanda
 *    desde sus fuentes lazy (`vista_alumnos`, `obtener_agenda_rango`, `vista_pagos`,
 *    `obtener_ficha_alumno_actividades`, etc.) sin arrays vacíos silenciosos.
 * 3. Código fuente de producción (`src/` fuera de `__tests__`) con 0 referencias a
 *    `obtener_dataset_studio` ni `bootstrap_studio`, y migración append-only (> 20261229030000)
 *    que retira ambas funciones en DB.
 */

import * as React from "react";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@/test-utils/no-demo-literals";

const COACH_ID = "00000000-0000-4000-8000-00000000c0ac";
const ALUMNO_ID = "11111111-1111-4111-8111-111111111101";
const ALUMNO_P2_ID = "11111111-1111-4111-8111-111111111102";
const PLAN_MEM_ID = "22222222-2222-4222-8222-222222222201";
const CONTRATACION_ID = "33333333-3333-4333-8333-333333333301";
const COBRO_ID = "44444444-4444-4444-8444-444444444401";
const PLAN_RUTINA_ID = "55555555-5555-4555-8555-555555555501";
const DIA_ID = "66666666-6666-4666-8666-666666666601";
const CLASE_ID = "77777777-7777-4777-8777-777777777701";

const MONOLITO_DATASET = ["obtener", "dataset", "studio"].join("_");
const MONOLITO_BOOTSTRAP = ["bootstrap", "studio"].join("_");

interface RpcCall {
  nombre: string;
  args: Record<string, unknown> | undefined;
}

const filaAlumnoBase = {
  id: ALUMNO_ID,
  email: "ana@test.dev",
  nombre_completo: "Ana García",
  rol: "ALUMNO" as const,
  estado_membresia: "ACTIVA" as const,
  profesor_asignado_id: COACH_ID,
  profesor_apoyo_id: null,
  apoyo_acceso_financiero: false,
  acceso_financiero: false,
  fecha_baja: null,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-10T10:00:00Z",
  telefono: "+5491100000001",
  fecha_vencimiento_cuota: "2026-12-20",
  ultimo_entreno_at: "2026-12-14T10:00:00Z",
  estado_cuenta: "ACTIVO" as const,
  nivel_vista_alumno: "SIMPLE" as const,
  peso_corporal_kg: null,
  sexo: null,
  nombre_preferido: null,
  tambien_entrena: false,
  plan_activo: { id: PLAN_RUTINA_ID, nombre: "Fuerza Base" },
  cuota: "PENDIENTE" as const,
  actividades: ["FUNCIONAL"],
};

const filaAlumnoPagina2 = {
  ...filaAlumnoBase,
  id: ALUMNO_P2_ID,
  email: "bruno@test.dev",
  nombre_completo: "Bruno Paz",
  telefono: "+5491100000002",
};

const CURSOR_P2 = { nombre: "Ana García", id: ALUMNO_ID };
const CURSOR_P3 = { nombre: "Bruno Paz", id: ALUMNO_P2_ID };

const planMembresiaBase = {
  id: PLAN_MEM_ID,
  nombre: "Funcional 3x",
  limite_semanal: 3,
  cantidad_actividades: 1,
  duracion_meses: 1,
  precio: 50000,
  activo: true,
  notas: null,
};

const contratacionBase = {
  id: CONTRATACION_ID,
  alumno_id: ALUMNO_ID,
  tipo_servicio: "PRESENCIAL",
  estado: "VIGENTE",
  dia_vencimiento: 10,
  fecha_inicio: "2026-12-01",
  fecha_fin: "2026-12-31",
  plan_membresia_id: PLAN_MEM_ID,
  actividad: "FUNCIONAL",
  precio_pactado: 50000,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
};

const cobroBase = {
  id: COBRO_ID,
  contratacion_id: CONTRATACION_ID,
  alumno_id: ALUMNO_ID,
  monto: 50000,
  fecha_vencimiento: "2026-12-20",
  estado: "PENDIENTE",
  concepto: "Funcional 3x",
  notas: null,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
};

const planRutinaBase = {
  id: PLAN_RUTINA_ID,
  profesor_id: COACH_ID,
  alumno_id: ALUMNO_ID,
  nombre: "Fuerza Base",
  estado: "ACTIVO",
  comentarios: null,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
  fecha_inicio: "2026-12-01",
  fecha_fin: null,
  tipo: "ALUMNO",
  etiqueta: null,
  plan_origen_id: null,
  tags: [],
};

function payloadSyncStudioBase() {
  return {
    sin_cambios: false,
    versiones: {
      perfil: "v-perfil-1",
      staff: "v-staff-1",
      planes_membresia: "v-pm-1",
      directorio: "v-dir-1",
      catalogo: "v-cat-1",
    },
    bloques: {
      perfil: {
        user_id: COACH_ID,
        rol: "ADMIN",
        nombre_completo: "Coach Lazy",
        acceso_financiero: true,
      },
      staff: [{ id: COACH_ID, nombre_completo: "Coach Lazy" }],
      planes_membresia: [planMembresiaBase],
      contadores: {
        todos: 1,
        activos: 1,
        nuevos: 1,
        al_dia: 0,
        pendiente: 1,
        debe: 0,
        inactivos: 0,
        baja: 0,
      },
      directorio_p1: {
        filas: [filaAlumnoBase],
        siguiente: null,
      },
    },
  };
}

const net = vi.hoisted(() => ({
  tablas: [] as string[],
  rpcs: [] as RpcCall[],
  directorioSiguiente: null as { nombre: string; id: string } | null,
  vistaAlumnosHandler: null as ((args?: Record<string, unknown>) => { data: unknown; error: unknown }) | null,
  planesErrorSimulado: null as { message: string } | null,
}));

function buildTableChain(tabla: string) {
  net.tablas.push(tabla);
  let data: unknown = [];
  let error: unknown = null;
  if (tabla === "perfiles") data = [filaAlumnoBase];
  if (tabla === "cobros") data = [cobroBase];
  if (tabla === "contrataciones") data = [contratacionBase];
  if (tabla === "planes_membresia") data = [planMembresiaBase];
  if (tabla === "pagos") data = [];
  if (tabla === "alumno_actividades") {
    data = [{ id: "aa-1", alumno_id: ALUMNO_ID, actividad: "FUNCIONAL", veces_por_semana: 3, pase_libre: false }];
  }
  if (tabla === "v_estado_alumno") {
    data = [{ alumno_id: ALUMNO_ID, estado: "PENDIENTE", al_dia: false, fecha_vencimiento: "2026-12-20", cobros_vencidos: 0 }];
  }
  if (tabla === "planes_entrenamiento") {
    if (net.planesErrorSimulado) {
      data = null;
      error = net.planesErrorSimulado;
    } else {
      data = [planRutinaBase];
    }
  }
  if (tabla === "planes_compartidos") data = [];
  if (tabla === "dias_rutina") {
    data = [{ id: DIA_ID, plan_id: PLAN_RUTINA_ID, nombre: "Día 1", orden: 1, ejercicios_en_rutina: [] }];
  }
  if (tabla === "clases") {
    data = [{ id: CLASE_ID, actividad: "FUNCIONAL", inicio: "2026-12-16T14:00:00Z", duracion_minutos: 60, capacidad: 10, estado: "PROGRAMADA" }];
  }

  const chain: Record<string, unknown> = {};
  const passthrough = () => chain;
  for (const m of ["select", "eq", "neq", "in", "or", "gte", "lt", "lte", "order", "limit", "range", "is"]) {
    chain[m] = passthrough;
  }
  chain.maybeSingle = async () => ({
    data: Array.isArray(data) ? (data[0] ?? null) : data,
    error,
  });
  chain.single = async () => ({
    data: Array.isArray(data) ? (data[0] ?? null) : data,
    error,
  });
  chain.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve({ data, error, count: Array.isArray(data) ? data.length : 0 }).then(resolve);
  return chain;
}

const supabaseMock = vi.hoisted(() => ({
  auth: {
    getClaims: async () => ({
      data: { claims: { sub: COACH_ID, app_metadata: { rol: "ADMIN" } } },
      error: null,
    }),
    getUser: async () => ({
      data: { user: { id: COACH_ID, app_metadata: { rol: "ADMIN" } } },
      error: null,
    }),
    getSession: async () => ({
      data: { session: { user: { id: COACH_ID, app_metadata: { rol: "ADMIN" } } } },
      error: null,
    }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
  },
  from: (tabla: string) => buildTableChain(tabla),
  rpc: async (nombre: string, args?: Record<string, unknown>) => {
    net.rpcs.push({ nombre, args });
    // GOZS-1658 (OPT-15): la lista de planes sale de `vista_planes_rutinas` (un solo jsonb).
    if (nombre === "vista_planes_rutinas") {
      return net.planesErrorSimulado
        ? { data: null, error: net.planesErrorSimulado }
        : { data: { planes: [planRutinaBase] }, error: null };
    }
    if (nombre === "sync_studio") {
      const payload = payloadSyncStudioBase();
      if (net.directorioSiguiente) {
        payload.bloques.directorio_p1.siguiente = net.directorioSiguiente as unknown as null;
      }
      return { data: payload, error: null };
    }
    if (nombre === "vista_alumnos") {
      if (net.vistaAlumnosHandler) {
        return net.vistaAlumnosHandler(args);
      }
      return { data: { filas: [filaAlumnoBase], siguiente: null }, error: null };
    }
    if (nombre === "contar_alumnos") {
      return { data: payloadSyncStudioBase().bloques.contadores, error: null };
    }
    if (nombre === "listar_entrenadores_staff") {
      return { data: [{ id: COACH_ID, nombre_completo: "Coach Lazy" }], error: null };
    }
    if (nombre === "listar_conversaciones_resumen") {
      return { data: [], error: null };
    }
    if (nombre === "obtener_agenda_rango") {
      return {
        data: {
          clases: [
            {
              id: CLASE_ID,
              actividad: "FUNCIONAL",
              inicio: "2026-12-16T14:00:00Z",
              duracion_minutos: 60,
              capacidad: 10,
              estado: "PROGRAMADA",
              notas: null,
            },
          ],
          reservas: [],
          profesores: [],
          feedbacks: [],
        },
        error: null,
      };
    }
    if (nombre === "vista_pagos") {
      return { data: { filas: [], cursor: null }, error: null };
    }
    if (nombre === "obtener_ficha_alumno_actividades") {
      return {
        data: {
          alumno_id: ALUMNO_ID,
          actividades: [{ actividad: "FUNCIONAL", veces_por_semana: 3, pase_libre: false }],
          ultima_suscripcion: {
            contratacion_id: CONTRATACION_ID,
            estado: "VIGENTE",
            fecha_fin: "2026-12-31",
            monto: 50000,
            ultimo_cobro: { periodo: "2026-12-01", monto: 50000, estado: "PENDIENTE" },
          },
        },
        error: null,
      };
    }
    return { data: null, error: { code: "PGRST202", message: `RPC retirada o no mockeada: ${nombre}` } };
  },
  channel: () => ({
    on: function () { return this; },
    subscribe: () => ({ unsubscribe: () => {} }),
  }),
  removeChannel: () => Promise.resolve("ok"),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => supabaseMock,
}));

vi.mock("@/lib/supabase/client", () => ({
  supabase: supabaseMock,
}));

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => supabaseMock,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio/cobros",
  useSearchParams: () => new URLSearchParams(),
}));

import { StudioDatosProvider, type DatosStudio } from "@/components/coach/studio-datos";
import { syncStudioDesdeSupabase } from "@/services/alumnos-service";
import { armarSemillaDirectorio } from "@/services/vista-alumnos-service";

async function cargarDatosStudio(): Promise<DatosStudio> {
  const sync = await syncStudioDesdeSupabase(supabaseMock as any, {
    versiones: null,
    currentUserId: COACH_ID,
    currentUserRol: "ADMIN",
  });
  const semillaDirectorio =
    !sync.ok || sync.userRole.toUpperCase() === "ALUMNO"
      ? null
      : armarSemillaDirectorio(sync.userId, sync.directorioP1, sync.contadores);
  return {
    userRole: sync.userRole,
    coachName: sync.coachName,
    userId: sync.userId,
    dataset: sync.dataset,
    semillaDirectorio,
  };
}
import { CobrosStudio } from "@/components/coach/secciones/cobros-studio";
import { RutinasStudio } from "@/components/coach/secciones/rutinas-studio";
import { AgendaStudio } from "@/components/coach/secciones/agenda-studio";
import { RankingFuncionalStudio } from "@/components/coach/secciones/ranking-studio";
import { ChatFab } from "@/components/coach/chat-fab";
import { ClassAgenda } from "@/components/coach/class-agenda";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useCobrosStore } from "@/store/use-cobros-store";
import { useClasesStore } from "@/store/use-clases-store";
import { crearKpisNegocioVacios } from "@/lib/kpis-negocio";
import { olvidarSyncStudioUnificado } from "@/lib/sync-studio-unificado";

function listarArchivosProduccion(dir: string): string[] {
  const salida: string[] = [];
  for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entrada.name === "__tests__" || entrada.name === "node_modules") continue;
    const completo = path.join(dir, entrada.name);
    if (entrada.isDirectory()) {
      salida.push(...listarArchivosProduccion(completo));
    } else if (/\.(ts|tsx|js|mjs)$/.test(entrada.name)) {
      salida.push(completo);
    }
  }
  return salida;
}

describe("ADR-007 T05b (GOZS-1543) · Studio sin monolito y carga lazy por dominio", () => {
  beforeEach(() => {
    // GOZS-1664: el unificador guarda la última respuesta por cliente; cada test arranca limpio.
    olvidarSyncStudioUnificado();
    net.tablas = [];
    net.rpcs = [];
    net.directorioSiguiente = null;
    net.vistaAlumnosHandler = null;
    net.planesErrorSimulado = null;
    useCoachStudioStore.setState(useCoachStudioStore.getInitialState(), true);
    useCobrosStore.setState(useCobrosStore.getInitialState(), true);
    useClasesStore.setState(useClasesStore.getInitialState(), true);
  });

  it("GIVEN un coach abre /studio (Inicio) WHEN ejecuta cargarDatosStudio THEN usa sync_studio con 0 consultas a cobros, auditoria_cambios ni monolitos", async () => {
    const datos = await cargarDatosStudio();

    expect(net.rpcs.map((r) => r.nombre)).toEqual(["sync_studio"]);
    expect(net.rpcs.some((r) => r.nombre === MONOLITO_DATASET || r.nombre === MONOLITO_BOOTSTRAP)).toBe(false);
    expect(net.tablas).toEqual([]);
    expect(net.tablas).not.toContain("cobros");
    expect(net.tablas).not.toContain("auditoria_cambios");

    expect(datos.userId).toBe(COACH_ID);
    expect(datos.userRole).toBe("ADMIN");
    expect(datos.coachName).toBe("Coach Lazy");
    expect(datos.dataset.alumnos).toHaveLength(1);
    expect(datos.dataset.alumnos[0]?.nombre_completo).toBe("Ana García");
    expect(datos.dataset.planesMembresia).toHaveLength(1);
    expect(datos.dataset.entrenadoresStaff).toHaveLength(1);
    expect(datos.dataset.cobros).toBeUndefined();
    expect(datos.dataset.contrataciones).toEqual([]);
    expect(datos.semillaDirectorio?.pagina.filas).toHaveLength(1);
    expect(datos.semillaDirectorio?.conteo.activos).toBe(1);
  });

  it("TRAMPA · Cobros: tras arranque solo con sync_studio (sin cobros ni contrataciones precargados), CobrosStudio carga bajo demanda y muestra la cuota real sin lista vacía silenciosa", async () => {
    const datos = await cargarDatosStudio();
    net.tablas = [];
    net.rpcs = [];

    const view = render(
      <StudioDatosProvider datos={datos}>
        <CobrosStudio
          pagos={[]}
          cursorPagos={null}
          kpis={crearKpisNegocioVacios("ADMIN")}
          currentUserId={COACH_ID}
          userRole="ADMIN"
          initialError={null}
        />
      </StudioDatosProvider>,
    );

    await vi.waitFor(() => {
      expect(view.container.textContent).toContain("Ana García");
    });
    view.unmount();
    expect(net.tablas).toContain("cobros");
    expect(net.tablas).toContain("contrataciones");
    expect(net.rpcs.some((r) => r.nombre === MONOLITO_DATASET)).toBe(false);
  });

  it("TRAMPA · Chat: si se abre ChatFab en modo real sin alumnos precargados en el store, carga el directorio vía vista_alumnos sin lista vacía silenciosa", async () => {
    useCoachStudioStore.setState({
      alumnos: [],
      isLiveDatabase: true,
      currentUserId: COACH_ID,
      currentUserRol: "ADMIN",
    });

    const view = render(
      <ChatFab
        alumno={null}
        isOpen={true}
        onToggle={() => {}}
        isLiveMode={true}
      />,
    );

    await vi.waitFor(() => {
      expect(view.container.textContent).toContain("Ana García");
    });
    view.unmount();
    expect(net.rpcs.some((r) => r.nombre === "vista_alumnos")).toBe(true);
    expect(net.rpcs.some((r) => r.nombre === MONOLITO_DATASET)).toBe(false);
  });

  it("TRAMPA · Agenda: al montar ClassAgenda en modo real sin alumnos precargados, carga clases con obtener_agenda_rango y alumnos con vista_alumnos sin invocar al monolito", async () => {
    useCoachStudioStore.setState({
      alumnos: [],
      isLiveDatabase: true,
      currentUserId: COACH_ID,
      currentUserRol: "ADMIN",
    });

    const view = render(
      <ClassAgenda
        isLiveMode={true}
        testAhora="2026-12-16T12:00:00Z"
      />,
    );

    await vi.waitFor(() => {
      expect(net.rpcs.some((r) => r.nombre === "obtener_agenda_rango")).toBe(true);
      expect(useCoachStudioStore.getState().alumnos.some((a) => a.id === ALUMNO_ID)).toBe(true);
    });
    view.unmount();
    expect(net.rpcs.some((r) => r.nombre === "vista_alumnos")).toBe(true);
    expect(net.rpcs.some((r) => r.nombre === MONOLITO_DATASET)).toBe(false);
    expect(net.tablas).not.toContain("cobros");
  });

  it("Rutinas y Ficha de alumno: cargan planes/árbol y datos comerciales del alumno bajo demanda sin invocar al monolito", async () => {
    const datos = await cargarDatosStudio();
    useCoachStudioStore.setState({
      alumnos: datos.dataset.alumnos,
      planes: [],
      dias: [],
      ejerciciosEnRutina: [],
      contrataciones: [],
      alumnoActividades: [],
      isLiveDatabase: true,
      currentUserId: COACH_ID,
      currentUserRol: "ADMIN",
      arbolRutinasPendiente: true,
    });
    net.tablas = [];
    net.rpcs = [];

    await useCoachStudioStore.getState().asegurarPlanesRutinas();
    expect(useCoachStudioStore.getState().planes.some((p) => p.id === PLAN_RUTINA_ID)).toBe(true);
    // OPT-15 (GOZS-1667): el árbol se pide por plan, al abrirlo.
    await useCoachStudioStore.getState().asegurarArbolDePlan(PLAN_RUTINA_ID);
    expect(useCoachStudioStore.getState().dias.some((d) => d.id === DIA_ID)).toBe(true);
    expect(net.tablas).not.toContain("cobros");

    const storeApi = useCoachStudioStore.getState() as unknown as {
      cargarFichaAlumnoLazy?: (alumnoId: string) => Promise<void>;
    };
    expect(typeof storeApi.cargarFichaAlumnoLazy).toBe("function");
    await storeApi.cargarFichaAlumnoLazy!(ALUMNO_ID);

    expect(net.tablas).toContain("contrataciones");
    expect(net.tablas).toContain("alumno_actividades");
    expect(useCoachStudioStore.getState().contrataciones.some((c) => c.id === CONTRATACION_ID)).toBe(true);
    expect(useCoachStudioStore.getState().alumnoActividades.some((a) => a.alumno_id === ALUMNO_ID)).toBe(true);
    expect(net.rpcs.some((r) => r.nombre === MONOLITO_DATASET || r.nombre === MONOLITO_BOOTSTRAP)).toBe(false);
  });

  it("TRAMPA · Carga fría RutinasStudio: hidrata vía StudioDatosProvider y pide la lista al hidratar sin quedar vacía ni bajar el árbol (OPT-15)", async () => {
    const datos = await cargarDatosStudio();
    net.tablas = [];
    net.rpcs = [];

    const view = render(
      <StudioDatosProvider datos={datos}>
        <RutinasStudio />
      </StudioDatosProvider>,
    );

    await vi.waitFor(() => {
      expect(useCoachStudioStore.getState().planes.some((p) => p.id === PLAN_RUTINA_ID)).toBe(true);
      expect(view.container.textContent).toContain("De alumnos");
      expect(view.container.textContent).toContain("De alumnos 1");
    });
    const tabAlumnos = Array.from(view.container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("De alumnos"),
    );
    expect(tabAlumnos).toBeDefined();
    tabAlumnos!.click();
    await vi.waitFor(() => {
      expect(view.container.textContent).toContain("Fuerza Base");
    });
    view.unmount();
    expect(net.rpcs.some((r) => r.nombre === "vista_planes_rutinas")).toBe(true);
    expect(net.tablas).not.toContain("planes_entrenamiento");
    // OPT-15 (GOZS-1667): entrar a Rutinas no baja el árbol de ningún plan.
    expect(net.tablas).not.toContain("dias_rutina");
    expect(net.rpcs.some((r) => r.nombre === MONOLITO_DATASET || r.nombre === MONOLITO_BOOTSTRAP)).toBe(false);
  });

  it("TRAMPA · RutinasStudio propaga planesError desde useCoachStudioStore hacia useDatasetVivo (no oculta error como lista vacía)", async () => {
    const datos = await cargarDatosStudio();
    net.tablas = [];
    net.rpcs = [];
    net.planesErrorSimulado = { message: "fallo red rutinas" };

    const view = render(
      <StudioDatosProvider datos={datos}>
        <RutinasStudio />
      </StudioDatosProvider>,
    );

    await vi.waitFor(() => {
      expect(view.container.querySelector('[data-testid="rutinas-load-error"]')).not.toBeNull();
      expect(view.container.textContent).toContain("No se pudieron cargar las rutinas");
    });
    view.unmount();
  });

  it("TRAMPA · AgendaStudio con directorio paginado (>50 alumnos): dispara vista_alumnos aunque alumnosDisponibles ya tenga página 1", async () => {
    net.directorioSiguiente = CURSOR_P2;
    const datos = await cargarDatosStudio();
    net.tablas = [];
    net.rpcs = [];
    net.vistaAlumnosHandler = () => ({
      data: { filas: [filaAlumnoPagina2], siguiente: null },
      error: null,
    });

    const view = render(
      <StudioDatosProvider datos={datos}>
        <AgendaStudio />
      </StudioDatosProvider>,
    );

    await vi.waitFor(() => {
      expect(useCoachStudioStore.getState().alumnos.some((a) => a.id === ALUMNO_P2_ID)).toBe(true);
      expect(useCoachStudioStore.getState().hayMasAlumnosDirectorio).toBe(false);
    });
    view.unmount();
    const llamadasDir = net.rpcs.filter((r) => r.nombre === "vista_alumnos");
    expect(llamadasDir.length).toBe(1);
    expect(llamadasDir[0]?.args?.p_cursor).toEqual(CURSOR_P2);
  });

  it("TRAMPA · Carga fría RankingFuncionalStudio con directorio paginado: reacciona a la hidratación de StudioDatosProvider y trae página 2+", async () => {
    net.directorioSiguiente = CURSOR_P2;
    const datos = await cargarDatosStudio();
    net.tablas = [];
    net.rpcs = [];
    net.vistaAlumnosHandler = () => ({
      data: { filas: [filaAlumnoPagina2], siguiente: null },
      error: null,
    });

    const view = render(
      <StudioDatosProvider datos={datos}>
        <RankingFuncionalStudio clases={[]} vistaInicial={null} initialSyncError={null} />
      </StudioDatosProvider>,
    );

    await vi.waitFor(() => {
      expect(useCoachStudioStore.getState().alumnos.some((a) => a.id === ALUMNO_P2_ID)).toBe(true);
    });
    view.unmount();
    const llamadasDir = net.rpcs.filter((r) => r.nombre === "vista_alumnos");
    expect(llamadasDir.length).toBe(1);
    expect(llamadasDir[0]?.args?.p_cursor).toEqual(CURSOR_P2);
  });

  it("TRAMPA · Corte/error parcial en directorio (completo: false): conserva cursorDirectorioSiguiente y corta bucle automático de recargas", async () => {
    net.directorioSiguiente = CURSOR_P2;
    const datos = await cargarDatosStudio();
    net.tablas = [];
    net.rpcs = [];
    let intento = 0;
    net.vistaAlumnosHandler = () => {
      intento += 1;
      if (intento === 1) {
        return { data: { filas: [filaAlumnoPagina2], siguiente: CURSOR_P3 }, error: null };
      }
      return { data: null, error: { message: "timeout pagina 3" } };
    };

    const view = render(
      <StudioDatosProvider datos={datos}>
        <AgendaStudio />
      </StudioDatosProvider>,
    );

    await vi.waitFor(() => {
      expect(useCoachStudioStore.getState().alumnos.some((a) => a.id === ALUMNO_P2_ID)).toBe(true);
      expect(useCoachStudioStore.getState().directorioCargaFallida).toBe(true);
    });
    // Un nuevo intento automático (ej. re-ejecución de efecto al cambiar alumnos.length) no vuelve a consultar.
    await useCoachStudioStore.getState().asegurarAlumnosDirectorio();
    view.unmount();

    const llamadasDir = net.rpcs.filter((r) => r.nombre === "vista_alumnos");
    expect(llamadasDir.length).toBe(2);
    expect(llamadasDir[0]?.args?.p_cursor).toEqual(CURSOR_P2);
    expect(llamadasDir[1]?.args?.p_cursor).toEqual(CURSOR_P3);
    expect(useCoachStudioStore.getState().hayMasAlumnosDirectorio).toBe(true);
    expect(useCoachStudioStore.getState().cursorDirectorioSiguiente).toEqual(CURSOR_P3);
  });

  it("Retiro definitivo: 0 referencias a los monolitos en código fuente de producción (src/) y migración append-only > 20261229030000", () => {
    const srcDir = path.resolve(process.cwd(), "src");
    const archivos = listarArchivosProduccion(srcDir);
    const coincidencias: string[] = [];

    for (const archivo of archivos) {
      const contenido = fs.readFileSync(archivo, "utf-8");
      if (contenido.includes(MONOLITO_DATASET) || contenido.includes(MONOLITO_BOOTSTRAP)) {
        coincidencias.push(path.relative(process.cwd(), archivo));
      }
    }
    expect(coincidencias).toEqual([]);

    const migrationsDir = path.resolve(process.cwd(), "supabase/migrations");
    const posteriores = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith(".sql") && f > "20261229030000_sync_studio_delta_y_storage_rls.sql");
    expect(posteriores.length).toBeGreaterThan(0);

    const sqlCombinado = posteriores
      .map((f) => fs.readFileSync(path.join(migrationsDir, f), "utf-8"))
      .join("\n");
    expect(sqlCombinado).toMatch(new RegExp(`DROP\\s+FUNCTION\\s+IF\\s+EXISTS\\s+public\\.${MONOLITO_DATASET}\\s*\\(\\s*\\)`, "i"));
    expect(sqlCombinado).toMatch(
      new RegExp(`DROP\\s+FUNCTION\\s+IF\\s+EXISTS\\s+public\\.${MONOLITO_BOOTSTRAP}\\s*\\(\\s*integer\\s*,\\s*jsonb\\s*\\)`, "i"),
    );
  });
});
