import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh }),
  usePathname: () => "/studio/dashboard",
  useSearchParams: () => new URLSearchParams(),
  redirect: (ruta: string) => {
    throw new Error(`redirect ${ruta}`);
  },
}));

const rpcRetencion = vi.fn();
vi.mock("@/services/analiticas-service", () => ({
  obtenerMetricasRetencionRpc: (...args: unknown[]) => rpcRetencion(...args),
}));

const kpisMock = vi.fn();
vi.mock("@/lib/kpis-negocio", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/kpis-negocio")>();
  return { ...real, obtenerKpisNegocio: (...args: unknown[]) => kpisMock(...args) };
});

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: null } }) },
  }),
}));

vi.mock("@/services/alumnos-service", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/services/alumnos-service")>();
  return {
    ...real,
    syncStudioDesdeSupabase: async () => ({
      ok: true,
      sinCambios: false,
      userId: null,
      userRole: "ENTRENADOR",
      coachName: "",
      accesoFinanciero: false,
      versiones: null,
      bloques: {},
      directorioP1: null,
      contadores: null,
      dataset: {
        alumnos: [],
        planes: [],
        dias: [],
        ejerciciosEnRutina: [],
        ejercicios: [],
        contrataciones: [],
        alumnoActividades: [],
        planesMembresia: [],
      },
    }),
    fetchAlumnosEstancados: async () => [],
  };
});

import StudioIngresosPage from "@/app/(coach)/studio/ingresos/page";
import CoachDashboardPage from "@/app/(coach)/studio/dashboard/page";
import { StudioSankeyView } from "@/components/coach/studio-sankey-view";
import { CoachDashboardView } from "@/components/coach/coach-dashboard-view";
import { crearKpisNegocioVacios } from "@/lib/kpis-negocio";
import { DEMO_KPIS_NEGOCIO } from "@/__tests__/fixtures/coach-demo-dataset";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useKpisNegocioCliente } from "@/components/coach/use-kpis-negocio-cliente";
import { useKpisNegocioCache } from "@/store/use-kpis-negocio-cache";
import { fireEvent, render } from "@/test-utils/no-demo-literals";

// Las páginas server usan el runtime JSX automático; vitest compila con el clásico.
(globalThis as any).React = React;

const flush = () => new Promise((r) => setTimeout(r, 0));
const RAW_SQL = 'relation "public.cobros" does not exist';
const montoDemo = `$${new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 }).format(DEMO_KPIS_NEGOCIO.facturado ?? 0)}`;
const filaRetencion = { cant_activas: 0, cant_sin_rutina: 0, churn_rate: 0 } as any;

/** GOZS-1408: los KPIs de Dashboard, Métricas e Ingresos se leen en el navegador con este hook. */
function SondaKpis({ mensaje, onEstado }: { mensaje: string; onEstado: (e: ReturnType<typeof useKpisNegocioCliente>) => void }) {
  onEstado(useKpisNegocioCliente("coach-912", "ENTRENADOR", mensaje));
  return null;
}
async function leerKpisCliente(mensaje: string) {
  let ultimo: ReturnType<typeof useKpisNegocioCliente> | null = null;
  render(<SondaKpis mensaje={mensaje} onEstado={(e) => (ultimo = e)} />);
  await flush();
  await flush();
  return ultimo!;
}

beforeEach(() => {
  vi.clearAllMocks();
  useKpisNegocioCache.setState({ porClave: {} });
  useCoachStudioStore.setState({ isLiveDatabase: true, filtroActividad: "TODAS" });
});

describe("GOZS-912: /studio/ingresos propaga el error de KPIs", () => {
  it("GIVEN la página THEN no espera obtenerKpisNegocio en SSR (GOZS-1408: los pide el navegador)", () => {
    const el = StudioIngresosPage() as React.ReactElement<any>;
    expect(React.isValidElement(el)).toBe(true);
    expect(kpisMock).not.toHaveBeenCalled();
  });

  it("GIVEN falla obtenerKpisNegocio en el navegador THEN error legible (sin SQL crudo) y sin KPIs inventados", async () => {
    kpisMock.mockRejectedValueOnce(new Error(RAW_SQL));
    const estado = await leerKpisCliente("No pudimos cargar los ingresos y la cobranza.");
    expect(kpisMock).toHaveBeenCalledTimes(1);
    expect(estado.error).toBeTruthy();
    expect(estado.error).not.toContain("relation");
    expect(estado.kpis).toBeNull();
  });

  it("GIVEN base vacía sin error THEN error es null y llegan los KPIs reales", async () => {
    kpisMock.mockResolvedValueOnce(crearKpisNegocioVacios("ENTRENADOR"));
    const estado = await leerKpisCliente("No pudimos cargar los ingresos y la cobranza.");
    expect(estado.error).toBeNull();
    expect(estado.kpis?.alumnos_activos).toBe(0);
  });

  it("GIVEN errorCarga en modo live THEN muestra role=alert, sin montos demo, y Reintentar refresca", () => {
    const { getByTestId, getByText, container } = render(
      <StudioSankeyView kpis={crearKpisNegocioVacios()} isLiveMode errorCarga="No pudimos cargar los ingresos y la cobranza." />,
    );
    expect(getByTestId("sankey-error-carga").getAttribute("role")).toBe("alert");
    expect(container.textContent).not.toContain(montoDemo);
    fireEvent.click(getByText("Reintentar"));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("GIVEN onReintentar opcional THEN lo usa en lugar de router.refresh", () => {
    const onReintentar = vi.fn();
    const { getByText } = render(
      <StudioSankeyView isLiveMode errorCarga="No pudimos cargar los ingresos y la cobranza." onReintentar={onReintentar} />,
    );
    fireEvent.click(getByText("Reintentar"));
    expect(onReintentar).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("GIVEN sin error (base vacía) THEN no hay banner y se ven ceros reales", () => {
    // GOZS-1412: sin rol, los KPIs vacíos traen montos NULL (se ven como ***); los ceros reales son de quien ve montos.
    const { queryByTestId, container } = render(<StudioSankeyView kpis={crearKpisNegocioVacios("ADMIN")} isLiveMode />);
    expect(queryByTestId("sankey-error-carga")).toBeNull();
    expect(container.textContent).not.toContain(montoDemo);
    expect(container.textContent).toContain("$0");
  });
});

describe("GOZS-912: /studio/dashboard propaga errores de KPIs y retención", () => {
  it("GIVEN la página THEN no espera obtenerKpisNegocio en SSR (GOZS-1408: TTFB sin la RPC)", () => {
    const el = CoachDashboardPage() as React.ReactElement<any>;
    expect(React.isValidElement(el)).toBe(true);
    expect(kpisMock).not.toHaveBeenCalled();
  });

  it("GIVEN falla obtenerKpisNegocio en el navegador THEN errorKpis legible sin SQL crudo", async () => {
    kpisMock.mockRejectedValueOnce(new Error(RAW_SQL));
    const estado = await leerKpisCliente("No pudimos cargar los KPIs del negocio.");
    expect(estado.error).toBe("No pudimos cargar los KPIs del negocio.");
  });

  it("GIVEN KPIs todavía en camino THEN el banner muestra el hueco y no una cifra", async () => {
    rpcRetencion.mockResolvedValue(filaRetencion);
    const { queryByTestId } = render(<CoachDashboardView kpis={null} />);
    await flush();
    expect(queryByTestId("kpi-cargando")).not.toBeNull();
    expect(queryByTestId("kpi-cant-activas")).toBeNull();
  });

  it("GIVEN /studio/metricas THEN redirige a /studio/dashboard", async () => {
    const metricas = await import("@/app/(coach)/studio/metricas/page");
    expect(() => metricas.default()).toThrow("redirect /studio/dashboard");
  });

  it("GIVEN errorKpis THEN muestra role=alert y Reintentar reintenta la RPC y refresca", async () => {
    rpcRetencion.mockResolvedValue(filaRetencion);
    const { getByTestId, getByText } = render(
      <CoachDashboardView kpis={crearKpisNegocioVacios()} errorKpis="No pudimos cargar los KPIs del negocio." />,
    );
    await flush();
    expect(getByTestId("dashboard-error-carga").getAttribute("role")).toBe("alert");
    const llamadas = rpcRetencion.mock.calls.length;
    fireEvent.click(getByText("Reintentar"));
    await flush();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(rpcRetencion.mock.calls.length).toBe(llamadas + 1);
  });

  it("GIVEN falla obtenerMetricasRetencionRpc en cliente THEN aviso; al reintentar con éxito se limpia", async () => {
    rpcRetencion.mockRejectedValueOnce(new Error(RAW_SQL)).mockResolvedValue(filaRetencion);
    const { getByText, queryByTestId, container } = render(
      <CoachDashboardView kpis={crearKpisNegocioVacios()} />,
    );
    await flush();
    const alerta = queryByTestId("dashboard-error-carga");
    expect(alerta?.getAttribute("role")).toBe("alert");
    expect(container.textContent).not.toContain("relation");
    fireEvent.click(getByText("Reintentar"));
    await flush();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(queryByTestId("dashboard-error-carga")).toBeNull();
  });

  it("GIVEN base vacía sin error THEN no aparece banner", async () => {
    rpcRetencion.mockResolvedValue(filaRetencion);
    const { queryByTestId } = render(<CoachDashboardView kpis={crearKpisNegocioVacios()} />);
    await flush();
    expect(queryByTestId("dashboard-error-carga")).toBeNull();
  });
});
