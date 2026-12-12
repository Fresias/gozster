import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1408 (pendiente de QA GOZS-1406): el KPI «Cobrado» de Inicio salía «—» para el entrenador
// (la RPC obtener_kpis_negocio no le devuelve montos) mientras Cobros mostraba la suma de sus cobros.
// Trampa: tapar el «—» con un 0 o «$0» pasa el camino feliz y muestra un monto falso.

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(globalThis.location?.search ?? ""),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));
// En SSR Zustand lee el estado inicial; el render de cliente lee getState(): se emula eso.
vi.mock("@/store/use-cobros-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-cobros-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function" ? sel(mod.useCobrosStore.getState()) : mod.useCobrosStore.getState(),
    mod.useCobrosStore,
  );
  return { ...mod, useCobrosStore: hook };
});
vi.mock("@/store/use-coach-studio", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-coach-studio")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function" ? sel(mod.useCoachStudioStore.getState()) : mod.useCoachStudioStore.getState(),
    mod.useCoachStudioStore,
  );
  return { ...mod, useCoachStudioStore: hook };
});
vi.mock("@/store/use-kpis-negocio-cache", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-kpis-negocio-cache")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function" ? sel(mod.useKpisNegocioCache.getState()) : mod.useKpisNegocioCache.getState(),
    mod.useKpisNegocioCache,
  );
  return { ...mod, useKpisNegocioCache: hook };
});

import { CobrosPanel } from "@/components/coach/cobros-panel";
import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { mapearRpcAKpis } from "@/lib/kpis-negocio";
import { useCobrosStore } from "@/store/use-cobros-store";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { claveKpisNegocio, useKpisNegocioCache } from "@/store/use-kpis-negocio-cache";
import type { CobroItem } from "@/store/use-cobros-store";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import type { Perfil } from "@/types/database.types";

const COACH = "99999999-9999-4999-8999-999999999408";
const ANA = "11111111-1111-4111-8111-111111111408";
const BETO = "22222222-2222-4222-8222-222222222408";

const alumno = (id: string, nombre: string): Perfil =>
  ({
    id,
    nombre_completo: nombre,
    email: `${nombre.split(" ")[0]!.toLowerCase()}@ejemplo.test`,
    rol: "ALUMNO",
    estado_membresia: "ACTIVA",
    fecha_vencimiento_cuota: "2999-01-01",
    profesor_asignado_id: COACH,
    profesor_apoyo_id: null,
    apoyo_acceso_financiero: false,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  }) as unknown as Perfil;

const dataset: LiveSupabaseDataset = {
  alumnos: [alumno(ANA, "Ana Prueba"), alumno(BETO, "Beto Prueba")],
  planes: [],
  dias: [],
  ejerciciosEnRutina: [],
  ejercicios: [],
};

const cobro = (id: string, alumnoId: string, monto: number, estado: CobroItem["estado"]): CobroItem => ({
  id,
  alumnoId,
  alumnoNombre: alumnoId === ANA ? "Ana Prueba" : "Beto Prueba",
  alumnoEmail: "x@ejemplo.test",
  alumnoTelefono: null,
  contratacionId: `con-${id}`,
  servicioNombre: "Funcional 3x",
  actividad: "FUNCIONAL",
  monto,
  diaVencimiento: 10,
  fechaVencimiento: "2999-12-10",
  estado,
  ultimoPago:
    estado === "PAGADO"
      ? { id: `pago-${id}`, monto, medioPago: "EFECTIVO", fechaPago: "2026-12-05T12:00:00Z", confirmadoPor: COACH }
      : undefined,
});

/** 60.000 + 65.000 cobrados; el pendiente no suma a «Cobrado». */
const COBROS: CobroItem[] = [
  cobro("c1", ANA, 60_000, "PAGADO"),
  cobro("c2", BETO, 65_000, "PAGADO"),
  cobro("c3", BETO, 40_000, "PENDIENTE"),
];

/** Fila de obtener_kpis_negocio para un ENTRENADOR: la RPC no le devuelve montos (NULL). */
const filaEntrenador = {
  ingresos: null,
  ingresos_6m: null,
  ingresos_periodo_anterior: null,
  cobranza_esperada: null,
  cobranza_pendiente_monto: null,
  cobranza_vencidas_cant: 0,
  sin_entrenar_7d_ids: [],
  activos_fin: 2,
  altas: 0,
  bajas: 0,
  ingresos_presencial: null,
  ingresos_online: null,
  cobranza_vencida_monto: null,
  cobranza_por_vencer_monto: null,
  alumnos_al_dia: 2,
  alumnos_morosos: 0,
};

const filaAdmin = (ingresos: number) => ({
  ...filaEntrenador,
  ingresos,
  ingresos_6m: [],
  ingresos_periodo_anterior: 0,
  cobranza_esperada: ingresos,
  cobranza_pendiente_monto: 0,
  ingresos_presencial: ingresos,
  ingresos_online: 0,
  cobranza_vencida_monto: 0,
  cobranza_por_vencer_monto: 0,
});

/** Texto visible del elemento con ese data-testid (sin etiquetas). */
function textoDe(html: string, testId: string): string {
  const limpio = html.replace(/<style[\s\S]*?<\/style>/g, "");
  const desde = limpio.indexOf(`data-testid="${testId}"`);
  expect(desde, `falta ${testId}`).toBeGreaterThan(-1);
  const resto = limpio.slice(limpio.indexOf(">", desde) + 1);
  // Hasta el cierre del bloque de la cifra (el detalle de la tarjeta empieza en otro bloque).
  const fin = resto.search(/<\/div>/);
  return resto.slice(0, fin).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

const CERO_PESOS = /\$\s?0(?![\d.,])/;

function prepararStores(rol: "ENTRENADOR" | "ADMIN", fila: Record<string, unknown>, cobrosListos = true) {
  useCoachStudioStore.setState({ isLiveDatabase: false, alumnos: dataset.alumnos });
  useCobrosStore.setState({
    cobros: cobrosListos ? COBROS : [],
    planes: [],
    pagosHistorial: [],
    isLiveMode: cobrosListos,
    cargando: !cobrosListos,
    error: null,
    aviso: null,
    filtroEstado: "TODOS",
    busqueda: "",
  });
  const kpis = mapearRpcAKpis(fila, "nov.", rol);
  useKpisNegocioCache.setState({ porClave: {} });
  useKpisNegocioCache.getState().guardar(claveKpisNegocio(COACH, rol, "mes"), kpis);
  return kpis;
}

const renderInicio = (rol: string) =>
  renderToStaticMarkup(
    <CoachStudioView initialDataset={dataset} coachName="Coach" userId={COACH} userRole={rol} />,
  );

const renderCobros = (rol: string, kpis: ReturnType<typeof mapearRpcAKpis>) =>
  renderToStaticMarkup(
    <CobrosPanel isLiveMode currentUserId={COACH} userRole={rol} kpis={kpis} initialPerfiles={dataset.alumnos} />,
  );

describe("GOZS-1408 · KPI «Cobrado» de Inicio igual al de Cobros (trampa: nunca «—» ni «$0» falso)", () => {
  beforeEach(() => {
    useKpisNegocioCache.setState({ porClave: {} });
  });

  it("GIVEN un entrenador con cobros del período WHEN se renderiza Inicio y después Cobros THEN kpi-cobrado de Inicio = «Cobrado» de Cobros y es distinto de 0", () => {
    const kpis = prepararStores("ENTRENADOR", filaEntrenador);

    const inicio = textoDe(renderInicio("ENTRENADOR"), "kpi-cobrado");
    const cobros = textoDe(renderCobros("ENTRENADOR", kpis), "kpi-ingresos-mes");

    expect(cobros).toBe("$125.000");
    expect(inicio).toBe(cobros);
    expect(inicio).not.toMatch(CERO_PESOS);
    expect(inicio).not.toContain("—");
  });

  it("GIVEN la RPC con 3 cuotas vencidas del negocio y 1 vencida entre los cobros del entrenador WHEN se renderiza Inicio THEN dice «1 cuota», como Cobros (QA ronda 1/2)", () => {
    prepararStores("ENTRENADOR", { ...filaEntrenador, cobranza_vencidas_cant: 3, alumnos_morosos: 3 });
    useCobrosStore.setState({
      cobros: [...COBROS, { ...cobro("c4", ANA, 30_000, "VENCIDO"), fechaVencimiento: "2026-11-10" }],
    });

    const detalle = textoDe(renderInicio("ENTRENADOR"), "kpi-ingresos-a-cobrar");

    expect(detalle).toContain("$70.000 por cobrar");
    expect(detalle).toContain("1 cuota");
    expect(detalle).not.toContain("3 cuotas");
  });

  it("GIVEN un admin WHEN se renderiza Inicio y Cobros THEN los dos muestran el mismo «Cobrado» de la RPC", () => {
    const kpis = prepararStores("ADMIN", filaAdmin(125_000));

    const inicio = textoDe(renderInicio("ADMIN"), "kpi-cobrado");
    const cobros = textoDe(renderCobros("ADMIN", kpis), "kpi-ingresos-mes");

    expect(inicio).toBe("$125.000");
    expect(inicio).toBe(cobros);
  });

  it("GIVEN cobros todavía cargando WHEN se renderiza Inicio THEN se ve el skeleton, nunca «$0» ni «—»", () => {
    prepararStores("ENTRENADOR", filaEntrenador, false);

    const html = renderInicio("ENTRENADOR");
    const cifra = textoDe(html, "kpi-cobrado");

    expect(html).toContain('data-testid="kpi-cargando"');
    expect(cifra).not.toMatch(CERO_PESOS);
    expect(cifra).not.toMatch(/\$\s?\d/);
    expect(cifra).not.toContain("—");
  });
});
