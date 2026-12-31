/**
 * ADR-007 T10b (GOZS-1560, spec OPT-02) · el Inicio sale del snapshot y de un solo pedido.
 *
 *   GIVEN un coach con snapshot que ya trae los bloques del Inicio (molestias, clases de hoy,
 *         estancados, KPIs del mes) WHEN recarga /studio
 *   THEN KPIs, molestias y «Clases de hoy» se pintan con datos en el primer render, sin esqueletos,
 *   AND después de sync_studio no sale ninguna lectura aparte para esos bloques ni para «también entrena».
 *
 *   GIVEN un coach sin snapshot WHEN el primer sync_studio trae los bloques
 *   THEN el Inicio se pinta con ellos y tampoco hay lecturas aparte.
 *
 * Mismo armado que `arranque-inicio-snapshot-adr007.spec.tsx` (que sigue cubriendo el snapshot viejo,
 * sin bloques: ahí las lecturas sueltas siguen saliendo, después del arranque).
 */
import * as React from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const COACH = "00000000-0000-4000-8000-00000000c0ac";

const red = vi.hoisted(() => {
  const pedidos: string[] = [];
  let resolverSync: ((v: { data: unknown; error: unknown }) => void) | null = null;
  const builder = (tabla: string) => {
    pedidos.push(`rest:${tabla}`);
    const b: any = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") {
            return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
              Promise.resolve({ data: [], error: null, count: 0 }).then(res, rej);
          }
          if (prop === "maybeSingle" || prop === "single") return async () => ({ data: null, error: null });
          return () => b;
        },
      },
    );
    return b;
  };
  const cliente = {
    from: (tabla: string) => builder(tabla),
    rpc: (nombre: string) => {
      pedidos.push(`rpc:${nombre}`);
      if (nombre === "sync_studio") {
        return new Promise((r) => {
          resolverSync = r;
        });
      }
      return Promise.resolve({ data: [], error: null });
    },
    auth: {
      getUser: async () => ({ data: { user: { id: "00000000-0000-4000-8000-00000000c0ac" } }, error: null }),
      getSession: async () => ({ data: { session: { user: { id: "00000000-0000-4000-8000-00000000c0ac" } } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
    channel: () => {
      const ch: any = { on: () => ch, subscribe: () => ch };
      return ch;
    },
    removeChannel: () => Promise.resolve(),
  };
  return { pedidos, cliente, resolverSync: (v: { data: unknown; error: unknown }) => resolverSync?.(v) };
});

vi.mock("@/lib/supabase/client", () => ({ supabase: red.cliente }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => red.cliente }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/session-scope", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/session-scope")>();
  return { ...actual, leerUsuarioIdDesdeCookieSupabase: vi.fn(() => "00000000-0000-4000-8000-00000000c0ac") };
});

import { render } from "@/test-utils/no-demo-literals";
import {
  correrIdlePendientes,
  desinstalarIdleManual,
  instalarIdleManual,
  precargarSupabaseDiferido,
} from "@/__tests__/helpers/supabase-diferido";
import { StudioLocalFirstProvider } from "@/components/coach/studio-local-first-provider";
import { InicioStudio } from "@/components/coach/secciones/inicio-studio";
import { ChatSincronizacion } from "@/components/coach/chat-sincronizacion";
import { useTambienEntrenaPropio } from "@/components/coach/use-tambien-entrena-propio";
import { reiniciarArranqueStudio } from "@/lib/arranque-studio";
import { guardarSnapshotStudio, purgarSnapshotStudio, type StudioSnapshotGuardado } from "@/lib/studio-snapshot-cache";
import { calcularPeriodoMesEnCurso } from "@/lib/kpis-negocio";
import { claveDia } from "@/lib/hora-gimnasio";
import { olvidarBloquesInicio } from "@/store/use-inicio-studio-sync";
import { useKpisNegocioCache } from "@/store/use-kpis-negocio-cache";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

(globalThis as any).React = React;

function crearCacheStorageMemoria() {
  const buckets = new Map<string, Map<string, Response>>();
  return {
    open: async (name: string) => {
      if (!buckets.has(name)) buckets.set(name, new Map());
      const map = buckets.get(name)!;
      return {
        match: async (k: string) => map.get(k)?.clone() ?? undefined,
        put: async (k: string, resp: Response) => {
          map.set(k, resp.clone());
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

const ANA = "11111111-1111-4111-8111-111111111101";

/**
 * GOZS-1599 · relojes fijos: el spec no depende de la hora real de la máquina. 01:30Z cae en la franja
 * 00:00–03:00 UTC, donde el día UTC (17/12) ya no es el del gimnasio (16/12 en Argentina).
 */
const RELOJES = [
  ["dentro de la franja 00–03 UTC", "2026-12-17T01:30:00Z"],
  ["fuera de la franja", "2026-12-17T15:00:00Z"],
] as const;

/** Bloques del Inicio como los devuelve `sync_studio` (rango y día de hoy). */
function bloquesInicio() {
  const periodo = calcularPeriodoMesEnCurso();
  // 23:30 del día de hoy en el gimnasio (Argentina, UTC−3 fijo), no de la zona de la máquina:
  // el producto compara `claveDia(clase.inicio)` contra `claveDia(hoy)`, las dos en hora de Argentina.
  const inicioClase = new Date(`${claveDia(new Date())}T23:30:00-03:00`);
  return {
    dolor_activo: [
      {
        id: "dolor-1",
        alumno_id: ANA,
        alumno_nombre: "Ana Snapshot",
        ejercicio_id: "ej-1",
        ejercicio_nombre: "Sentadilla",
        zona_articular: "RODILLA",
        severidad: "MODERADO",
        estado: "PENDIENTE",
        eva: 6,
        nivel: "MODERADO",
        es_sintoma_alarma: false,
        sintomas_alarma: [],
        fecha_reporte: periodo.p_hasta,
        created_at: inicioClase.toISOString(),
        updated_at: inicioClase.toISOString(),
        momento_aparicion: null,
        notas_alumno: null,
        notas_profesor: null,
      },
    ],
    clases_hoy: {
      dia: claveDia(new Date()),
      clases: [
        {
          id: "clase-1",
          horario_id: null,
          actividad: "FUNCIONAL",
          inicio: inicioClase.toISOString(),
          duracion_minutos: 60,
          capacidad: 10,
          estado: "PROGRAMADA",
          motivo_cancelacion: null,
          created_at: inicioClase.toISOString(),
          updated_at: inicioClase.toISOString(),
        },
      ],
      reservas: [],
    },
    estancados: [{ alumno_id: ANA, dias_sin_pr: 45 }],
    kpis_mes: {
      desde: periodo.p_desde,
      hasta: periodo.p_hasta,
      fila: {
        ingresos: 125000,
        ingresos_6m: [0, 0, 0, 0, 0, 125000],
        ingresos_periodo_anterior: 100000,
        cobranza_esperada: 150000,
        cobranza_pendiente_monto: 25000,
        cobranza_vencidas_cant: 0,
        sin_entrenar_7d_ids: [],
        activos_fin: 1,
        altas: 0,
        bajas: 0,
        ingresos_presencial: 125000,
        ingresos_online: 0,
        cobranza_vencida_monto: 0,
        cobranza_por_vencer_monto: 25000,
        alumnos_al_dia: 1,
        alumnos_morosos: 0,
      },
    },
    // Inicio · «Entrenando ahora» y «Actividad» (20261231266000): viajan en el mismo `sync_studio`.
    entrenando_ahora: { total: 0, sesiones: [] },
    actividad: { avisos: [] },
  };
}

/** Se arma dentro de cada test, con el reloj ya fijado (los bloques dependen de «hoy»). */
const armarSnapshot = (): StudioSnapshotGuardado => ({
  esquema: 1,
  userId: COACH,
  guardadoEn: 1_700_000_000_000,
  versiones: {
    perfil: "vp-1",
    staff: "vs-1",
    planes_membresia: "vpm-1",
    directorio: "vd-1",
    catalogo: "vcat-1",
    dolor_activo: "vdol-1",
    clases_hoy: "vcla-1",
    estancados: "vest-1",
    kpis_mes: "vkpi-1",
    entrenando_ahora: "vviv-1",
    actividad: "vact-1",
  },
  perfil: {
    user_id: COACH,
    rol: "ENTRENADOR",
    nombre_completo: "Coach Snapshot",
    acceso_financiero: true,
    tambien_entrena: false,
  },
  staff: [{ id: COACH, nombre_completo: "Coach Snapshot" }],
  planes_membresia: [],
  contadores: { todos: 1, activos: 1, nuevos: 0, al_dia: 1, pendiente: 0, debe: 0, inactivos: 0, baja: 0 },
  directorio_p1: {
    filas: [
      {
        id: "11111111-1111-4111-8111-111111111101",
        nombre_completo: "Ana Snapshot",
        email: "ana@correo.test",
        rol: "ALUMNO",
        estado_membresia: "ACTIVA",
        estado_cuenta: "ACTIVO",
        profesor_asignado_id: COACH,
        cuota: "AL_DIA",
      },
    ],
    siguiente: null,
  },
  inicio: bloquesInicio(),
}) as unknown as StudioSnapshotGuardado;

/** Las lecturas que el armazón hace por su cuenta (badges del chat y «también entrena»). */
function LecturasDelArmazon() {
  useTambienEntrenaPropio();
  const [, setNoLeidos] = React.useState(0);
  return <ChatSincronizacion isChatOpen={false} isOnline onNoLeidos={setNoLeidos} />;
}

const vaciar = async () => {
  for (let v = 0; v < 3; v++) {
    await vi.dynamicImportSettled();
    for (let i = 0; i < 30; i++) await Promise.resolve();
  }
};

/** Lecturas sueltas que el Inicio hacía antes de GOZS-1560 (ahora viajan en sync_studio). */
const LECTURAS_DEL_INICIO = [
  "rest:v_dolor_activo",
  "rpc:obtener_kpis_negocio",
  "rpc:obtener_alumnos_estancados",
  "rest:clases",
  "rest:perfiles",
];

async function terminarArranque(respuesta: unknown) {
  red.resolverSync({ data: respuesta, error: null });
  for (let i = 0; i < 3; i++) {
    await vaciar();
    await correrIdlePendientes();
  }
}

function montar() {
  return render(
    <StudioLocalFirstProvider>
      <LecturasDelArmazon />
      <InicioStudio />
    </StudioLocalFirstProvider>,
  );
}

beforeAll(async () => {
  await precargarSupabaseDiferido();
  await import("@/components/coach/clases-hoy-atajos-chat");
});

beforeEach(async () => {
  (globalThis as unknown as { caches: CacheStorage }).caches = crearCacheStorageMemoria();
  await purgarSnapshotStudio();
  olvidarBloquesInicio();
  useKpisNegocioCache.setState({ porClave: {} });
  instalarIdleManual();
  reiniciarArranqueStudio();
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  Object.defineProperty(globalThis.navigator, "onLine", { value: true, configurable: true });
  red.pedidos.length = 0;
});

afterEach(() => {
  reiniciarArranqueStudio();
  desinstalarIdleManual();
});

describe.each(RELOJES)("GOZS-1560 · Inicio desde los bloques de sync_studio (reloj %s: %s)", (_franja, reloj) => {
  let snapshot: StudioSnapshotGuardado;
  beforeEach(() => {
    // Solo `Date`: los timers reales siguen andando para `vi.waitFor` y el idle manual.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(reloj));
    snapshot = armarSnapshot();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("GIVEN snapshot con los bloques del Inicio WHEN recarga /studio THEN KPIs, molestias y clases de hoy se pintan sin esqueleto y no hay lecturas aparte", async () => {
    await guardarSnapshotStudio(snapshot);
    const vista = montar();

    await vi.waitFor(() => expect(vista.container.textContent).toContain("Ana Snapshot"));
    await vaciar();
    // Primer render con datos: el valor del mes y no el esqueleto de la cifra.
    expect(vista.getByTestId("kpi-ingresos-total").textContent).toBe("$125.000");
    expect(vista.queryByTestId("kpi-cargando")).toBeNull();
    expect(vista.getByTestId("para-revisar-hoy-list").textContent).toContain("Ana Snapshot");
    expect(vista.getAllByTestId("clase-hoy-card")).toHaveLength(1);
    expect(vista.queryByTestId("clases-hoy-cargando")).toBeNull();
    expect(vista.container.querySelector(".animate-pulse")).toBeNull();
    expect(vista.container.querySelector('[aria-busy="true"]')).toBeNull();

    // El arranque manda las versiones de los bloques que ya tiene.
    expect(red.pedidos).toEqual(["rpc:sync_studio"]);
    await terminarArranque({ sin_cambios: true, versiones: snapshot.versiones, bloques: {} });

    expect(red.pedidos.filter((p) => p === "rpc:sync_studio")).toHaveLength(1);
    for (const lectura of LECTURAS_DEL_INICIO) expect(red.pedidos).not.toContain(lectura);
    // Lo único que sigue saliendo aparte, en idle: la bandeja del chat (OPT-04, fuera de alcance) y la
    // copia del catálogo que T07 baja en reposo cuando no hay una local.
    expect([...red.pedidos].sort()).toEqual(
      ["rest:ejercicios", "rpc:bandeja_chat", "rpc:sync_studio"],
    );
    vista.unmount();
  });

  it("GIVEN un coach sin snapshot WHEN el primer sync_studio trae los bloques THEN el Inicio se pinta con ellos y no salen las lecturas sueltas", async () => {
    const vista = montar();
    await vaciar();
    expect(red.pedidos).toEqual(["rpc:sync_studio"]);

    await terminarArranque({
      sin_cambios: false,
      versiones: snapshot.versiones,
      bloques: {
        perfil: snapshot.perfil,
        staff: snapshot.staff,
        planes_membresia: [],
        contadores: snapshot.contadores,
        directorio_p1: snapshot.directorio_p1,
        ...bloquesInicio(),
      },
    });

    await vi.waitFor(() => expect(vista.getByTestId("kpi-ingresos-total").textContent).toBe("$125.000"));
    expect(vista.getByTestId("para-revisar-hoy-list").textContent).toContain("Ana Snapshot");
    expect(vista.getAllByTestId("clase-hoy-card")).toHaveLength(1);
    for (const lectura of LECTURAS_DEL_INICIO) expect(red.pedidos).not.toContain(lectura);
    vista.unmount();
  });

  it("GIVEN un bloque de KPIs de otro rango (snapshot del mes anterior) THEN no se muestra y el Inicio pide los del mes en curso", async () => {
    const viejo = {
      ...snapshot,
      inicio: { ...snapshot.inicio, kpis_mes: { desde: "2000-01-01", hasta: "2000-01-31", fila: snapshot.inicio!.kpis_mes!.fila } },
    } as StudioSnapshotGuardado;
    await guardarSnapshotStudio(viejo);
    const vista = montar();
    await vi.waitFor(() => expect(vista.container.textContent).toContain("Ana Snapshot"));
    expect(vista.queryByTestId("kpi-ingresos-total")?.textContent ?? "").not.toBe("$125.000");
    await terminarArranque({ sin_cambios: true, versiones: viejo.versiones, bloques: {} });
    expect(red.pedidos).toContain("rpc:obtener_kpis_negocio");
    vista.unmount();
  });
});
