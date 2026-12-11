import { seedCobrosStore } from "@/__tests__/fixtures/store-seeders";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BusinessKpiStrip } from "@/components/coach/business-kpi-strip";
import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { ProveedorVidrio, precargarVidrio } from "@/components/coach/glass";
import { mapearRpcAKpis, obtenerKpisNegocio } from "@/lib/kpis-negocio";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { claveKpisNegocio, useKpisNegocioCache } from "@/store/use-kpis-negocio-cache";
import type { Perfil } from "@/types/database.types";

// GOZS-1389: al volver a Inicio, los KPIs nunca pintan un «$0» que no es el dato real. Sin dato todavía
// hay un hueco (skeleton); con un dato previo de la sesión se pinta ese valor desde el primer render.

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(globalThis.location?.search ?? ""),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));
// En SSR Zustand lee el estado inicial; el render de cliente (volver a Inicio) lee getState(): se emula eso.
vi.mock("@/store/use-kpis-negocio-cache", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-kpis-negocio-cache")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function" ? sel(mod.useKpisNegocioCache.getState()) : mod.useKpisNegocioCache.getState(),
    mod.useKpisNegocioCache,
  );
  return { ...mod, useKpisNegocioCache: hook };
});

const COACH = "99999999-9999-4999-8999-999999999999";
const ANA = "11111111-1111-4111-8111-111111111111";

const dataset: LiveSupabaseDataset = {
  alumnos: [
    {
      id: ANA,
      nombre_completo: "Ana Prueba",
      email: "ana@ejemplo.test",
      rol: "ALUMNO",
      estado_membresia: "ACTIVA",
      fecha_vencimiento_cuota: "2999-01-01",
      profesor_asignado_id: COACH,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    } as unknown as Perfil,
  ],
  planes: [],
  dias: [],
  ejerciciosEnRutina: [],
  ejercicios: [],
};

const filaRpc = (ingresos: number) => ({
  ingresos,
  ingresos_6m: [],
  ingresos_periodo_anterior: 100_000,
  cobranza_esperada: ingresos + 20_000,
  cobranza_pendiente_monto: 20_000,
  cobranza_vencidas_cant: 1,
  sin_entrenar_7d_ids: [],
  activos_fin: 1,
  altas: 1,
  bajas: 0,
  ingresos_presencial: ingresos,
  ingresos_online: 0,
  cobranza_vencida_monto: 20_000,
  cobranza_por_vencer_monto: 0,
  alumnos_al_dia: 1,
  alumnos_morosos: 0,
});

/** Texto visible de una tarjeta (sin etiquetas ni hojas <style>). */
function textoTarjeta(html: string, testId: string): string {
  const limpio = html.replace(/<style[\s\S]*?<\/style>/g, "");
  const desde = limpio.indexOf(`data-testid="${testId}"`);
  expect(desde, `falta ${testId}`).toBeGreaterThan(-1);
  const resto = limpio.slice(desde);
  const siguiente = resto.slice(40).search(/class="s-kpi |s-vidrio-kpi /);
  const fragmento = siguiente > 0 ? resto.slice(0, 40 + siguiente) : resto;
  return fragmento.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

/** «$0» o «$ 0» como monto completo (no el 0 de «$1.000» ni de «$105.000»). */
const CERO_PESOS = /\$\s?0(?![\d.,])/;

const renderInicio = () =>
  renderToStaticMarkup(
    <CoachStudioView initialDataset={dataset} coachName="Coach" userId={COACH} userRole="ADMIN" />,
  );

describe("GOZS-1389 · Studio: KPIs de Inicio sin «$0» falso", () => {
  beforeEach(() => {
    seedCobrosStore();
    useCoachStudioStore.setState({ isLiveDatabase: false });
    useKpisNegocioCache.setState({ porClave: {} });
  });

  it("GIVEN la primera entrada a Inicio sin KPIs cargados WHEN se pinta THEN hay un hueco y ningún monto", () => {
    const html = renderInicio();
    const cobrado = textoTarjeta(html, "kpi-ingresos");

    expect(html).toContain('data-testid="kpi-cargando"');
    expect(html).not.toContain('data-testid="kpi-ingresos-total"');
    expect(cobrado).not.toMatch(CERO_PESOS);
    expect(cobrado).not.toMatch(/\$\s?\d/);
    expect(textoTarjeta(html, "kpi-sin-entrenar")).toContain("Cargando");
  });

  it("GIVEN KPIs ya cargados en la sesión ($125.000) WHEN se vuelve a Inicio THEN el primer render muestra $125.000", () => {
    const kpis = mapearRpcAKpis(filaRpc(125_000), "nov.", "ADMIN");
    useKpisNegocioCache.getState().guardar(claveKpisNegocio(COACH, "ADMIN", "mes"), kpis);

    const html = renderInicio();
    const cobrado = textoTarjeta(html, "kpi-ingresos");

    expect(cobrado).toContain("$125.000");
    expect(html).toMatch(/data-testid="kpi-ingresos-total">\$125\.000</);
    expect(html).not.toContain('data-testid="kpi-cargando"');
  });

  it("GIVEN otro coach en la misma pestaña WHEN entra a Inicio THEN no ve los KPIs cacheados del anterior", () => {
    const kpis = mapearRpcAKpis(filaRpc(125_000), "nov.", "ADMIN");
    useKpisNegocioCache.getState().guardar(claveKpisNegocio("otro-coach", "ADMIN", "mes"), kpis);

    const html = renderInicio();
    expect(textoTarjeta(html, "kpi-ingresos")).not.toContain("$125.000");
    expect(html).toContain('data-testid="kpi-cargando"');
  });

  it("GIVEN un coach con $0 real WHEN termina la carga THEN se muestra «$0» y no el hueco", () => {
    const kpis = mapearRpcAKpis(filaRpc(0), "nov.", "ADMIN");
    useKpisNegocioCache.getState().guardar(claveKpisNegocio(COACH, "ADMIN", "mes"), kpis);

    const html = renderInicio();
    expect(textoTarjeta(html, "kpi-ingresos")).toMatch(/\$0(?![\d.,])/);
    expect(html).not.toContain('data-testid="kpi-cargando"');

    const strip = renderToStaticMarkup(<BusinessKpiStrip kpis={kpis} puedeVer rol="ADMIN" cargando={false} />);
    expect(textoTarjeta(strip, "kpi-ingresos")).toMatch(/\$0(?![\d.,])/);
  });

  it("GIVEN error de carga sin dato previo WHEN se pinta THEN gana el estado de error (—, Reintentar), no el hueco", () => {
    const strip = renderToStaticMarkup(<BusinessKpiStrip error cargando puedeVer rol="ADMIN" onRetry={() => {}} />);
    expect(strip).not.toContain('data-testid="kpi-cargando"');
    expect(strip).toContain('data-testid="kpi-retry-btn"');
  });

  it("GIVEN la actualización en segundo plano trae el mismo valor WHEN se guarda THEN el estado no cambia (no hay re-render)", () => {
    const clave = claveKpisNegocio(COACH, "ADMIN", "mes");
    const cache = useKpisNegocioCache.getState();
    cache.guardar(clave, mapearRpcAKpis(filaRpc(125_000), "nov.", "ADMIN"));
    const antes = useKpisNegocioCache.getState().porClave;

    cache.guardar(clave, mapearRpcAKpis(filaRpc(125_000), "nov.", "ADMIN"));
    expect(useKpisNegocioCache.getState().porClave).toBe(antes);

    cache.guardar(clave, mapearRpcAKpis(filaRpc(130_000), "nov.", "ADMIN"));
    expect(useKpisNegocioCache.getState().porClave).not.toBe(antes);
    expect(useKpisNegocioCache.getState().porClave[clave]?.ingresos_mes).toBe(130_000);
  });

  it.each([
    ["2026-12-10T15:00:00Z", "nov"],
    ["2027-01-05T15:00:00Z", "dic"],
    ["2026-03-20T15:00:00Z", "feb"],
  ])("GIVEN la fecha %s WHEN se cargan los KPIs THEN la comparación es contra %s (no «oct.» fijo)", async (iso, esperado) => {
    const client = { rpc: vi.fn().mockResolvedValue({ data: [filaRpc(125_000)], error: null }) };
    const kpis = await obtenerKpisNegocio(client, { rol: "ADMIN", fecha: new Date(iso) });
    // El punto de la abreviatura depende de los datos ICU del runtime (es-AR: «nov» o «nov.»).
    expect(kpis.ingresos_mes_anterior_label.replace(/\.$/, "")).toBe(esperado);

    const strip = renderToStaticMarkup(<BusinessKpiStrip kpis={kpis} puedeVer rol="ADMIN" />);
    expect(strip).toMatch(new RegExp(`vs ${esperado}\\.?<`));
  });

  describe("con el vidrio prendido (StudioKpi / useVidrio)", () => {
    beforeAll(async () => {
      await precargarVidrio();
    });

    it("GIVEN cargando=true con vidrio prendido WHEN se pinta BusinessKpiStrip THEN muestra huecos sin «$0» y conserva los data-testid y destacado", () => {
      const strip = renderToStaticMarkup(
        <ProveedorVidrio activo>
          <BusinessKpiStrip cargando puedeVer rol="ADMIN" alumnosAlDia={5} totalAlumnos={8} sinRutina={1} />
        </ProveedorVidrio>,
      );

      expect(strip).toContain("data-glass-host");
      expect(strip).toContain("s-vidrio-kpi--tinta");
      for (const id of [
        "business-kpi-strip",
        "kpi-ingresos",
        "kpi-cobrado",
        "kpi-activos",
        "kpi-alumnos-al-dia",
        "kpi-sin-rutina",
        "kpi-sin-entrenar",
      ]) {
        expect(strip, id).toContain(`data-testid="${id}"`);
      }
      expect(strip.match(/data-testid="kpi-cargando"/g)).toHaveLength(2);
      expect(strip).not.toContain('data-testid="kpi-ingresos-total"');
      expect(textoTarjeta(strip, "kpi-ingresos")).not.toMatch(CERO_PESOS);
      expect(textoTarjeta(strip, "kpi-ingresos")).not.toMatch(/\$\s?\d/);
      expect(textoTarjeta(strip, "kpi-activos")).not.toContain("altas");
      expect(textoTarjeta(strip, "kpi-sin-entrenar")).toContain("Cargando");
      expect(strip).toContain("s-esq--texto");
    });

    it("GIVEN KPIs cargados o error con vidrio prendido WHEN se pinta BusinessKpiStrip THEN muestra la cifra real (o gana error sobre cargando)", () => {
      const kpis = mapearRpcAKpis(filaRpc(125_000), "nov.", "ADMIN");
      const cargado = renderToStaticMarkup(
        <ProveedorVidrio activo>
          <BusinessKpiStrip kpis={kpis} cargando={false} puedeVer rol="ADMIN" />
        </ProveedorVidrio>,
      );
      expect(cargado).toContain("s-vidrio-kpi--tinta");
      expect(cargado).toMatch(/data-testid="kpi-ingresos-total">\$125\.000</);
      expect(cargado).not.toContain('data-testid="kpi-cargando"');

      const ceroReal = renderToStaticMarkup(
        <ProveedorVidrio activo>
          <BusinessKpiStrip kpis={mapearRpcAKpis(filaRpc(0), "nov.", "ADMIN")} cargando={false} puedeVer rol="ADMIN" />
        </ProveedorVidrio>,
      );
      expect(ceroReal).toMatch(/data-testid="kpi-ingresos-total">\$0</);
      expect(ceroReal).not.toContain('data-testid="kpi-cargando"');

      const conError = renderToStaticMarkup(
        <ProveedorVidrio activo>
          <BusinessKpiStrip error cargando puedeVer rol="ADMIN" onRetry={() => {}} />
        </ProveedorVidrio>,
      );
      expect(conError).not.toContain('data-testid="kpi-cargando"');
      expect(conError).not.toContain("s-vidrio-kpi--tinta");
      expect(conError).toContain('data-testid="kpi-retry-btn"');
    });
  });
});
