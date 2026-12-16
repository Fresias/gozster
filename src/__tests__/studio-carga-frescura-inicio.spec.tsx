import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi, beforeAll } from "vitest";

// Carga de Studio · frescura en Inicio y Dashboard: al volver a la sección se muestra la última
// lectura y no se repite la consulta si tiene menos de 30 s. Vencido ese tiempo, o si cambió el
// dato de origen, se vuelve a pedir. Un cliente Supabase simulado cuenta cada `from` y cada `rpc`.

const red = vi.hoisted(() => {
  const estado = {
    tablas: [] as string[],
    rpc: [] as string[],
    respuestas: {} as Record<string, unknown[]>,
    respuestasRpc: {} as Record<string, unknown>,
  };
  const builder = (tabla: string) => {
    estado.tablas.push(tabla);
    const b: any = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") {
            return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
              Promise.resolve({ data: estado.respuestas[tabla] ?? [], error: null }).then(res, rej);
          }
          return () => b;
        },
      },
    );
    return b;
  };
  const cliente = {
    from: (tabla: string) => builder(tabla),
    rpc: (nombre: string) => {
      estado.rpc.push(nombre);
      return Promise.resolve({ data: estado.respuestasRpc[nombre] ?? [], error: null });
    },
    auth: {
      getUser: async () => ({ data: { user: { id: "00000000-0000-4000-8000-00000000c0ac" } }, error: null }),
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
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));

import { render } from "@/test-utils/no-demo-literals";
import { CoachDashboardView } from "@/components/coach/coach-dashboard-view";
import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { actualizarEstadoDolor, molestiasActivasCache, MOLESTIAS_FRESCURA_MS } from "@/lib/dolor";
import { crearCacheFresca } from "@/lib/frescura";
import { crearKpisNegocioVacios } from "@/lib/kpis-negocio";
import { metricasRetencionCache, RETENCION_FRESCURA_MS } from "@/lib/metricas-retencion-cache";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useCobrosStore } from "@/store/use-cobros-store";
import { invalidarKpisNegocio, KPIS_FRESCURA_MS, useKpisNegocioCache } from "@/store/use-kpis-negocio-cache";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { precargarSupabaseDiferido } from "@/__tests__/helpers/supabase-diferido";

(globalThis as any).React = React;

const COACH = "00000000-0000-4000-8000-00000000c0ac";
const OTRO_COACH = "00000000-0000-4000-8000-00000000c0ad";
const T0 = new Date("2026-12-11T15:00:00.000Z").getTime();

const dataset = { alumnos: [], planes: [], dias: [], ejerciciosEnRutina: [], ejercicios: [] } as LiveSupabaseDataset;

const molestia = {
  id: "70000000-0000-4000-8000-000000000001",
  alumno_id: "11111111-1111-4111-8111-111111111101",
  alumno_nombre: "Brisa Hombro",
  zona_articular: "HOMBRO",
  eva: 7,
  severidad: "AGUDO",
  nivel: "alto",
  estado: "PENDIENTE",
  es_sintoma_alarma: false,
  sintomas_alarma: [],
  fecha_reporte: "2026-12-10",
  created_at: "2026-12-10T12:00:00.000Z",
  updated_at: "2026-12-10T12:00:00.000Z",
};

const filaKpis = {
  ingresos: 0,
  ingresos_6m: [],
  ingresos_periodo_anterior: 0,
  cobranza_esperada: 0,
  cobranza_pendiente_monto: 0,
  cobranza_vencidas_cant: 0,
  sin_entrenar_7d_ids: [],
  activos_fin: 3,
  altas: 0,
  bajas: 0,
  ingresos_presencial: 0,
  ingresos_online: 0,
  cobranza_vencida_monto: 0,
  cobranza_por_vencer_monto: 0,
  alumnos_al_dia: 3,
  alumnos_morosos: 0,
};

const dolor = () => red.estado.tablas.filter((t) => t === "v_dolor_activo").length;
const rpc = (nombre: string) => red.estado.rpc.filter((n) => n === nombre).length;
const kpis = () => rpc("obtener_kpis_negocio");
const retencion = () => rpc("obtener_metricas_retencion");
const vaciarMicrotareas = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

async function abrirInicio(userId = COACH) {
  const vista = render(<CoachStudioView initialDataset={dataset} userRole="ENTRENADOR" userId={userId} />);
  // La hidratación del store va en un setTimeout(0): se la deja correr antes de contar.
  await vi.advanceTimersByTimeAsync(1);
  await vaciarMicrotareas();
  return vista;
}

async function abrirDashboard(userId: string | null = COACH) {
  const vista = render(
    <CoachDashboardView initialDataset={dataset} kpis={crearKpisNegocioVacios("ENTRENADOR")} userId={userId} />,
  );
  await vi.advanceTimersByTimeAsync(1);
  await vaciarMicrotareas();
  return vista;
}

// ADR-007 T07 (GOZS-1545): el cliente de Supabase llega por `import()` diferido; se carga una vez
// antes de los relojes falsos para que cada pedido salga en el mismo tick que antes.
beforeAll(async () => {
  await precargarSupabaseDiferido();
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  red.estado.tablas = [];
  red.estado.rpc = [];
  red.estado.respuestas = { v_dolor_activo: [molestia] };
  red.estado.respuestasRpc = {
    obtener_kpis_negocio: [filaKpis],
    obtener_metricas_retencion: [{ cant_activas: 3, cant_sin_rutina: 0, churn_rate: 0 }],
  };
  molestiasActivasCache.vaciar();
  metricasRetencionCache.vaciar();
  invalidarKpisNegocio();
  useKpisNegocioCache.setState({ porClave: {} });
  useCoachStudioStore.setState({ isLiveDatabase: false });
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Carga de Studio · caché con frescura", () => {
  it("GIVEN un valor guardado WHEN pasa el tiempo THEN le queda frescura hasta el límite y después 0", () => {
    const cache = crearCacheFresca<string>(30_000);
    expect(cache.leer("a")).toBeNull();
    expect(cache.faltaParaVencer("a", 1_000)).toBe(0);

    cache.guardar("a", "valor", 1_000);
    expect(cache.leer("a")).toBe("valor");
    expect(cache.faltaParaVencer("a", 1_000)).toBe(30_000);
    expect(cache.faltaParaVencer("a", 21_000)).toBe(10_000);
    expect(cache.faltaParaVencer("a", 31_000)).toBe(0);
    // Otra clave (otro usuario) no hereda nada.
    expect(cache.leer("b")).toBeNull();
    expect(cache.faltaParaVencer("b", 1_000)).toBe(0);
  });

  it("GIVEN sin clave (usuario desconocido) WHEN se guarda o se lee THEN no hay memoria", () => {
    const cache = crearCacheFresca<string>(30_000);
    cache.guardar(null, "valor", 1_000);
    cache.guardar("", "valor", 1_000);
    expect(cache.leer(null)).toBeNull();
    expect(cache.leer("")).toBeNull();
    expect(cache.faltaParaVencer(undefined, 1_000)).toBe(0);
  });

  it("GIVEN el reloj del equipo retrocede WHEN se consulta THEN no se alarga la frescura", () => {
    const cache = crearCacheFresca<string>(30_000);
    cache.guardar("a", "valor", 50_000);
    expect(cache.faltaParaVencer("a", 10_000)).toBe(0);
  });

  it("GIVEN valores guardados WHEN se vacía THEN no queda ninguno", () => {
    const cache = crearCacheFresca<string>(30_000);
    cache.guardar("a", "valor", 1_000);
    cache.vaciar();
    expect(cache.leer("a")).toBeNull();
    expect(cache.faltaParaVencer("a", 1_000)).toBe(0);
  });
});

describe("Carga de Studio · volver a Inicio", () => {
  it("GIVEN Inicio ya leído WHEN el coach vuelve antes de 30 s THEN no repite pedidos y ve la molestia desde el primer dibujo", async () => {
    const primera = await abrirInicio();
    expect(dolor()).toBe(1);
    expect(kpis()).toBe(1);
    primera.unmount();

    vi.setSystemTime(T0 + 10_000);
    const segunda = render(<CoachStudioView initialDataset={dataset} userRole="ENTRENADOR" userId={COACH} />);
    // Antes de cualquier efecto o respuesta: el dato ya está a la vista.
    expect(segunda.container.textContent).toContain("Brisa Hombro");
    await vi.advanceTimersByTimeAsync(1);
    await vaciarMicrotareas();

    expect(dolor()).toBe(1);
    expect(kpis()).toBe(1);
    segunda.unmount();
  });

  it("GIVEN la primera entrada a Inicio WHEN se dibuja THEN no hay molestias inventadas hasta que responde la base", async () => {
    const vista = render(<CoachStudioView initialDataset={dataset} userRole="ENTRENADOR" userId={COACH} />);
    expect(vista.container.textContent).not.toContain("Brisa Hombro");
    await vi.advanceTimersByTimeAsync(1);
    await vaciarMicrotareas();
    expect(vista.container.textContent).toContain("Brisa Hombro");
    vista.unmount();
  });

  it("GIVEN Inicio ya leído WHEN el coach vuelve pasados 30 s THEN vuelve a pedir las dos cosas", async () => {
    (await abrirInicio()).unmount();

    vi.setSystemTime(T0 + Math.max(MOLESTIAS_FRESCURA_MS, KPIS_FRESCURA_MS));
    const segunda = await abrirInicio();

    expect(dolor()).toBe(2);
    expect(kpis()).toBe(2);
    segunda.unmount();
  });

  it("GIVEN el coach volvió a los 10 s y se queda en Inicio WHEN se cumplen los 30 s THEN se actualiza solo, una vez", async () => {
    (await abrirInicio()).unmount();
    vi.setSystemTime(T0 + 10_000);
    const segunda = await abrirInicio();
    expect(dolor()).toBe(1);
    expect(kpis()).toBe(1);

    await vi.advanceTimersByTimeAsync(19_000);
    expect(dolor()).toBe(1);
    expect(kpis()).toBe(1);

    await vi.advanceTimersByTimeAsync(1_100);
    await vaciarMicrotareas();
    expect(dolor()).toBe(2);
    expect(kpis()).toBe(2);

    // No queda un pedido periódico: es una sola actualización.
    await vi.advanceTimersByTimeAsync(120_000);
    await vaciarMicrotareas();
    expect(dolor()).toBe(2);
    expect(kpis()).toBe(2);
    segunda.unmount();
  });

  it("GIVEN el coach se fue de Inicio antes de los 30 s WHEN se cumple el plazo THEN no se pide nada", async () => {
    (await abrirInicio()).unmount();
    vi.setSystemTime(T0 + 10_000);
    (await abrirInicio()).unmount();

    await vi.advanceTimersByTimeAsync(60_000);
    await vaciarMicrotareas();
    expect(dolor()).toBe(1);
    expect(kpis()).toBe(1);
  });

  it("GIVEN cambió el estado de una molestia WHEN el coach vuelve antes de 30 s THEN las molestias se piden de nuevo", async () => {
    (await abrirInicio()).unmount();

    const res = await actualizarEstadoDolor({ reporteId: molestia.id, nuevoEstado: "RESUELTO" });
    expect(res.ok).toBe(true);
    red.estado.respuestas.v_dolor_activo = [];

    vi.setSystemTime(T0 + 5_000);
    const segunda = render(<CoachStudioView initialDataset={dataset} userRole="ENTRENADOR" userId={COACH} />);
    expect(segunda.container.textContent).not.toContain("Brisa Hombro");
    await vi.advanceTimersByTimeAsync(1);
    await vaciarMicrotareas();

    expect(dolor()).toBe(2);
    expect(kpis()).toBe(1);
    segunda.unmount();
  });

  it("GIVEN falló el cambio de estado de una molestia WHEN el coach vuelve antes de 30 s THEN la lectura guardada sigue valiendo", async () => {
    (await abrirInicio()).unmount();

    const fallo = await actualizarEstadoDolor(
      { reporteId: molestia.id, nuevoEstado: "RESUELTO" },
      { rpc: async () => ({ data: null, error: { message: "sin permiso" } }) },
    );
    expect(fallo.ok).toBe(false);

    vi.setSystemTime(T0 + 5_000);
    const segunda = await abrirInicio();
    expect(dolor()).toBe(1);
    segunda.unmount();
  });

  it("GIVEN se registró un cobro en el store WHEN el coach vuelve antes de 30 s THEN los KPIs se piden de nuevo y las molestias no", async () => {
    (await abrirInicio()).unmount();

    useCobrosStore.setState({ cobros: [...useCobrosStore.getState().cobros] });

    vi.setSystemTime(T0 + 5_000);
    const segunda = await abrirInicio();
    expect(kpis()).toBe(2);
    expect(dolor()).toBe(1);
    segunda.unmount();
  });

  it("GIVEN cambió la lista de alumnos del store WHEN el coach vuelve antes de 30 s THEN los KPIs se piden de nuevo", async () => {
    (await abrirInicio()).unmount();

    useCoachStudioStore.setState({ alumnos: [...useCoachStudioStore.getState().alumnos] });

    vi.setSystemTime(T0 + 5_000);
    const segunda = await abrirInicio();
    expect(kpis()).toBe(2);
    segunda.unmount();
  });

  it("GIVEN otro coach en la misma pestaña WHEN entra a Inicio THEN no ve las molestias del anterior y pide las suyas", async () => {
    (await abrirInicio()).unmount();
    red.estado.respuestas.v_dolor_activo = [];

    vi.setSystemTime(T0 + 5_000);
    const otro = render(<CoachStudioView initialDataset={dataset} userRole="ENTRENADOR" userId={OTRO_COACH} />);
    expect(otro.container.textContent).not.toContain("Brisa Hombro");
    await vi.advanceTimersByTimeAsync(1);
    await vaciarMicrotareas();

    expect(dolor()).toBe(2);
    expect(kpis()).toBe(2);
    expect(otro.container.textContent).not.toContain("Brisa Hombro");
    otro.unmount();
  });

  it("GIVEN una lectura de molestias que falla WHEN el coach vuelve THEN se reintenta (un error no cuenta como dato fresco)", async () => {
    const original = red.cliente.from;
    red.cliente.from = (tabla: string) => {
      if (tabla !== "v_dolor_activo") return original(tabla);
      red.estado.tablas.push(tabla);
      const b: any = new Proxy(
        {},
        {
          get(_t, prop) {
            if (prop === "then") {
              return (res: (v: unknown) => unknown) => Promise.resolve({ data: null, error: { message: "caída" } }).then(res);
            }
            return () => b;
          },
        },
      );
      return b;
    };
    try {
      (await abrirInicio()).unmount();
    } finally {
      red.cliente.from = original;
    }
    expect(dolor()).toBe(1);

    vi.setSystemTime(T0 + 5_000);
    const segunda = await abrirInicio();
    expect(dolor()).toBe(2);
    expect(segunda.container.textContent).toContain("Brisa Hombro");
    segunda.unmount();
  });
});

describe("Carga de Studio · volver a Dashboard o Métricas", () => {
  it("GIVEN retención ya leída WHEN el coach vuelve antes de 30 s THEN no la pide de nuevo; pasados 30 s, sí", async () => {
    (await abrirDashboard()).unmount();
    expect(retencion()).toBe(1);

    vi.setSystemTime(T0 + 10_000);
    (await abrirDashboard()).unmount();
    expect(retencion()).toBe(1);

    vi.setSystemTime(T0 + RETENCION_FRESCURA_MS);
    (await abrirDashboard()).unmount();
    expect(retencion()).toBe(2);
  });

  it("GIVEN el coach volvió a los 10 s y se queda WHEN se cumplen los 30 s THEN la retención se actualiza sola, una vez", async () => {
    (await abrirDashboard()).unmount();
    vi.setSystemTime(T0 + 10_000);
    const segunda = await abrirDashboard();
    expect(retencion()).toBe(1);

    await vi.advanceTimersByTimeAsync(20_100);
    await vaciarMicrotareas();
    expect(retencion()).toBe(2);

    await vi.advanceTimersByTimeAsync(120_000);
    expect(retencion()).toBe(2);
    segunda.unmount();
  });

  it("GIVEN otro coach o un usuario sin identificar WHEN abre Dashboard THEN siempre lee la suya", async () => {
    (await abrirDashboard()).unmount();
    vi.setSystemTime(T0 + 5_000);
    (await abrirDashboard(OTRO_COACH)).unmount();
    expect(retencion()).toBe(2);

    (await abrirDashboard(null)).unmount();
    (await abrirDashboard(null)).unmount();
    expect(retencion()).toBe(4);
  });
});
