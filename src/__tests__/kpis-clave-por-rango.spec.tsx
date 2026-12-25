import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@/test-utils/no-demo-literals";

// OPT-11 (b) (GOZS-1646): la clave de caché de los KPIs lleva las fechas reales del pedido. Dos
// rangos distintos nunca comparten entrada; Inicio, Dashboard, Ingresos y Cobros piden el mismo
// (día 1 a hoy, decisión de Gabriel en GOZS-1560) y Cobros siembra su lectura con esa clave.

const espias = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({ supabase: { rpc: espias.rpc } }));
vi.mock("@/lib/supabase/browser", () => ({
  SUPABASE_URL: "https://ejemplo.supabase.co",
  SUPABASE_ANON_KEY: "clave-de-prueba",
  createClient: () => ({ rpc: espias.rpc }),
}));

import { cargarDatosCobros } from "@/components/coach/secciones/cobros-studio";
import { useKpisNegocioCliente } from "@/components/coach/use-kpis-negocio-cliente";
import { calcularPeriodoMesEnCurso, rangoPeriodo } from "@/lib/kpis-negocio";
import {
  claveKpisMesEnCurso,
  claveKpisNegocio,
  faltaParaVencerKpis,
  invalidarKpisNegocio,
  periodoKpis,
  useKpisNegocioCache,
} from "@/store/use-kpis-negocio-cache";

const FILA_KPIS = {
  ingresos: 125000,
  ingresos_6m: null,
  ingresos_periodo_anterior: null,
  cobranza_esperada: null,
  cobranza_pendiente_monto: null,
  cobranza_vencidas_cant: 0,
  sin_entrenar_7d_ids: [],
  activos_fin: 7,
  altas: 1,
  bajas: 0,
  ingresos_presencial: null,
  ingresos_online: null,
  cobranza_vencida_monto: null,
  cobranza_por_vencer_monto: null,
  alumnos_al_dia: 5,
  alumnos_morosos: 2,
};

const llamadasKpis = () => espias.rpc.mock.calls.filter(([n]) => n === "obtener_kpis_negocio");

beforeEach(() => {
  espias.rpc.mockReset();
  espias.rpc.mockImplementation((nombre: string) =>
    Promise.resolve(
      nombre === "obtener_kpis_negocio" ? { data: [FILA_KPIS], error: null } : { data: [], error: null },
    ),
  );
  invalidarKpisNegocio();
  useKpisNegocioCache.setState({ porClave: {} });
});

describe("OPT-11 (b) · clave de KPIs por rango", () => {
  it("GIVEN un rango día 1 a hoy y otro del mes entero THEN las claves son distintas", () => {
    const ahora = new Date("2026-12-10T15:00:00-03:00");
    const hastaHoy = { desde: "2026-12-01", hasta: rangoPeriodo("hoy", ahora).hasta };
    const enCurso = calcularPeriodoMesEnCurso(ahora);
    expect(hastaHoy.hasta).not.toBe(enCurso.p_hasta);
    const a = claveKpisNegocio("coach-1", "ADMIN", periodoKpis(hastaHoy.desde, hastaHoy.hasta));
    const b = claveKpisMesEnCurso("coach-1", "ADMIN", ahora);
    expect(a).not.toBe(b);
    expect(b).toBe(claveKpisNegocio("coach-1", "ADMIN", periodoKpis(enCurso.p_desde, enCurso.p_hasta)));
  });

  it("la clave separa usuario y rol", () => {
    const ahora = new Date("2026-12-10T15:00:00-03:00");
    expect(claveKpisMesEnCurso("coach-1", "ADMIN", ahora)).not.toBe(claveKpisMesEnCurso("coach-2", "ADMIN", ahora));
    expect(claveKpisMesEnCurso("coach-1", "ADMIN", ahora)).not.toBe(claveKpisMesEnCurso("coach-1", "ENTRENADOR", ahora));
  });

  it("GIVEN Cobros leyó los KPIs WHEN se abre Dashboard o Ingresos dentro de la frescura THEN no se repite el pedido", async () => {
    await cargarDatosCobros("ADMIN", "coach-1");
    expect(llamadasKpis()).toHaveLength(1);
    const clave = claveKpisMesEnCurso("coach-1", "ADMIN");
    expect(useKpisNegocioCache.getState().porClave[clave]?.alumnosMorosos ?? null).not.toBeNull();
    expect(faltaParaVencerKpis(clave)).toBeGreaterThan(0);

    function Dashboard() {
      const { kpis } = useKpisNegocioCliente("coach-1", "ADMIN", "error");
      return <span data-testid="kpis">{kpis ? "con-datos" : "sin-datos"}</span>;
    }
    const v = render(<Dashboard />);
    for (let i = 0; i < 6; i++) await Promise.resolve();
    expect(v.getByTestId("kpis").textContent).toBe("con-datos");
    expect(llamadasKpis()).toHaveLength(1);
  });

  it("GIVEN Cobros leyó los KPIs de otro usuario THEN no se reusan", async () => {
    await cargarDatosCobros("ADMIN", "coach-1");
    expect(faltaParaVencerKpis(claveKpisMesEnCurso("coach-2", "ADMIN"))).toBe(0);
  });
});
