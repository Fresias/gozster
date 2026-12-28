import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1770: los montos de la Tasa de cobro son del mes en curso. Con el reloj real, del día 27 a
// fin de mes la cuota «por cobrar» (HOY + 5) cae en el mes siguiente y el test daba 67 % en vez de
// 50 %. Fijamos un día de mitad de mes (solo `Date`, sin tocar los timers).
vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-06-15T15:00:00Z"));
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/studio/cobros",
  useSearchParams: () => new URLSearchParams(),
}));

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

import { CobrosPanel } from "@/components/coach/cobros-panel";
import { BusinessKpiStrip } from "@/components/coach/business-kpi-strip";
import { StudentDetail } from "@/components/coach/student-detail";
import { claveDia } from "@/lib/clases";
import { crearKpisNegocioVacios, type KpisNegocio } from "@/lib/kpis-negocio";
import { contarCuotasVencidas, useCobrosStore, type CobroItem, type FiltroCobros } from "@/store/use-cobros-store";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { Perfil } from "@/types/database.types";

/**
 * GOZS-1423 (dogfood GOZS-1420 B2, B3 y B1-texto).
 * B2: Inicio, sidebar y Cobros cuentan las mismas cuotas vencidas, y cada pill de Cobros
 *     coincide con las filas que muestra al filtrar. Incluye el caso `dogfood-b0612`: una
 *     cuota vencida y una pagada más reciente del mismo contrato.
 * B3: una cuota pagada en el alta vence cuando termina la vigencia persistida de la
 *     contratación (fecha_fin = D + 1 mes), no el día del alta.
 */

const HOY = claveDia(new Date());

function sumarDias(iso: string, dias: number): string {
  const [a = 2026, m = 1, d = 1] = iso.split("-").map(Number);
  const f = new Date(Date.UTC(a, m - 1, d + dias));
  return f.toISOString().slice(0, 10);
}

/** D + 1 mes con el mismo recorte de fin de mes que `date + interval '1 month'` en Postgres. */
function sumarUnMes(iso: string): string {
  const [a = 2026, m = 1, d = 1] = iso.split("-").map(Number);
  const ultimoDia = new Date(Date.UTC(a, m + 1, 0)).getUTCDate();
  const f = new Date(Date.UTC(a, m, Math.min(d, ultimoDia)));
  return f.toISOString().slice(0, 10);
}

const D_MAS_1M = sumarUnMes(HOY);
const MESES = "ene feb mar abr may jun jul ago sep oct nov dic".split(" ");
const fechaDeStudio = (iso: string) => `${Number(iso.slice(8, 10))} ${MESES[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

const ALU_ALTA = "11111111-1111-4111-8111-111111111111";

function cobro(p: Partial<CobroItem> & Pick<CobroItem, "id" | "contratacionId" | "fechaVencimiento" | "estado">): CobroItem {
  return {
    alumnoId: `alu-${p.contratacionId}`,
    alumnoNombre: `Alumno ${p.contratacionId}`,
    alumnoEmail: `${p.contratacionId}@test.local`,
    alumnoTelefono: null,
    servicioNombre: "Funcional",
    actividad: "FUNCIONAL",
    monto: 25000,
    diaVencimiento: Number(p.fechaVencimiento.slice(8, 10)),
    ...p,
  };
}

const COBROS: CobroItem[] = [
  // Alta del día con arancel pagado: cuota del período vence D, vigencia persistida D + 1 mes.
  cobro({
    id: "c-alta",
    contratacionId: "cont-alta",
    alumnoId: ALU_ALTA,
    alumnoNombre: "Ana Alta Pagada",
    fechaVencimiento: HOY,
    vigenciaHasta: D_MAS_1M,
    estado: "PAGADO",
    monto: 50000,
  }),
  // dogfood-b0612: la cuota de este mes quedó vencida y se pagó la del período siguiente.
  cobro({ id: "c-b-dic", contratacionId: "cont-b", alumnoId: "alu-b", fechaVencimiento: sumarDias(HOY, -6), estado: "VENCIDO" }),
  cobro({
    id: "c-b-ene",
    contratacionId: "cont-b",
    alumnoId: "alu-b",
    fechaVencimiento: sumarDias(HOY, 25),
    vigenciaHasta: sumarDias(HOY, 56),
    estado: "PAGADO",
  }),
  cobro({ id: "c-v", contratacionId: "cont-v", fechaVencimiento: sumarDias(HOY, -3), estado: "VENCIDO" }),
  cobro({ id: "c-p", contratacionId: "cont-p", fechaVencimiento: sumarDias(HOY, 5), estado: "PENDIENTE" }),
  // Contrato con la cuota anterior pagada y la nueva por vencer.
  cobro({ id: "c-q-old", contratacionId: "cont-q", fechaVencimiento: sumarDias(HOY, -25), vigenciaHasta: sumarDias(HOY, 5), estado: "PAGADO" }),
  cobro({ id: "c-q-new", contratacionId: "cont-q", fechaVencimiento: sumarDias(HOY, 5), estado: "PENDIENTE" }),
];

function renderCobros(filtro: FiltroCobros) {
  return renderToStaticMarkup(
    <CobrosPanel
      kpis={crearKpisNegocioVacios("ENTRENADOR")}
      isLiveMode={true}
      userRole="ENTRENADOR"
      initialFiltroEstado={filtro}
    />,
  );
}

function filas(html: string): string[] {
  return html.split('data-testid="cobro-row"').slice(1);
}

function pill(html: string, testId: string): number {
  const m = html.match(new RegExp(`data-testid="${testId}"[^]*?<span class="s-chip__n">(\\d+)</span>`));
  if (!m) throw new Error(`pill ${testId} sin contador`);
  return Number(m[1]);
}

describe("GOZS-1423: Cobros, contadores de mora y vencimiento del alta pagada", () => {
  beforeEach(() => {
    useCobrosStore.setState({ cobros: COBROS, isLiveMode: true, cuotasFrescas: true, cargando: false, error: null, filtroEstado: "TODOS" });
    useCoachStudioStore.setState({ alumnos: [], contrataciones: [], isLiveDatabase: true });
  });

  it("GIVEN cuotas pagadas, vencidas y por vencer WHEN se filtra cada pill THEN su contador coincide con las filas que muestra", () => {
    const esperados: Array<[FiltroCobros, string, number]> = [
      ["TODOS", "filtro-todos-btn", 5],
      ["VENCIDOS", "filtro-vencidos-btn", 2],
      ["PENDIENTES", "filtro-pendientes-btn", 2],
      ["PAGADOS", "filtro-pagados-btn", 1],
    ];
    for (const [filtro, testId, cantidad] of esperados) {
      const html = renderCobros(filtro);
      expect(filas(html), filtro).toHaveLength(cantidad);
      expect(pill(html, testId), filtro).toBe(cantidad);
    }
  });

  it("GIVEN una cuota vencida y una pagada más reciente del mismo contrato (b0612) WHEN se filtra Vencidos THEN la vencida aparece y no figura como Pagado", () => {
    const vencidos = renderCobros("VENCIDOS");
    expect(vencidos).toContain("Alumno cont-b");
    expect(filas(renderCobros("PAGADOS")).some((f) => f.includes("Alumno cont-b"))).toBe(false);
  });

  it("GIVEN las mismas cuotas WHEN se mira Inicio, el sidebar y Cobros THEN las cuotas vencidas son las mismas en todas", () => {
    const cuotasEnMora = contarCuotasVencidas(useCobrosStore.getState().cobros, HOY);
    expect(cuotasEnMora).toBe(2);

    // Cobros: pill y filas de Vencidos
    const vencidos = renderCobros("VENCIDOS");
    expect(pill(vencidos, "filtro-vencidos-btn")).toBe(cuotasEnMora);
    expect(filas(vencidos)).toHaveLength(cuotasEnMora);

    // Inicio: aunque el RPC traiga otra cuenta (p. ej. contrataciones legacy), manda la de las cuotas cargadas.
    const kpisRpc: KpisNegocio = { ...crearKpisNegocioVacios("ENTRENADOR"), cobranza_vencidas: 5 };
    const inicio = renderToStaticMarkup(<BusinessKpiStrip kpis={kpisRpc} rol="ENTRENADOR" sinRutina={0} />);
    expect(inicio).toContain(`${cuotasEnMora} cuotas vencidas`);
    expect(inicio).not.toContain("5 cuotas vencidas");
  });

  it("GIVEN cobrado, por cobrar y vencido WHEN se mira la Tasa de cobro THEN el porcentaje y su leyenda usan los mismos montos", () => {
    // Cobrado $100.000 (alta + b0612 enero + q anterior); por cobrar $50.000; vencido $50.000.
    const html = renderCobros("TODOS");
    const tasa = html.match(/data-testid="kpi-tasa-cobranza"[^>]*>(?:<[^>]+>)*(\d+) %/)?.[1];
    expect(tasa).toBe("50");
    expect(html).toContain("$100.000 de $200.000 facturado");
    expect(html).not.toContain("contratos pagos");
  });

  it("GIVEN un alta del día D con arancel mensual pagado WHEN se mira Cobros THEN vence D + 1 mes y figura al día", () => {
    const html = renderCobros("PAGADOS");
    const filaAlta = filas(html).find((f) => f.includes("Ana Alta Pagada"));
    expect(filaAlta).toBeDefined();
    expect(filaAlta).toContain(fechaDeStudio(D_MAS_1M));
    expect(filaAlta).not.toContain(`>${fechaDeStudio(HOY)}<`);
    expect(filaAlta).toContain("Pagada");
    expect(filas(renderCobros("VENCIDOS")).some((f) => f.includes("Ana Alta Pagada"))).toBe(false);
  });

  it("GIVEN un alta del día D con arancel mensual pagado WHEN se abre la ficha THEN dice «Pagado · vence» D + 1 mes", () => {
    const alumno: Perfil = {
      id: ALU_ALTA,
      nombre_completo: "Ana Alta Pagada",
      email: "ana@test.local",
      telefono: null,
      rol: "ALUMNO",
      estado_membresia: "ACTIVA",
      profesor_asignado_id: null,
      fecha_baja: null,
      created_at: `${HOY}T10:00:00Z`,
      updated_at: `${HOY}T10:00:00Z`,
    } as Perfil;
    const html = renderToStaticMarkup(
      <StudentDetail
        alumno={alumno}
        activeTab="rutina_actual"
        onTabChange={vi.fn()}
        onBack={vi.fn()}
        rutinaActiva={null}
        historialPlanes={[]}
        dias={[]}
        ejerciciosEnRutina={[]}
        ejerciciosCatalogo={[]}
        onOpenHistoricalLoads={vi.fn()}
        onClonarUltimaRutina={vi.fn().mockResolvedValue(null)}
        isOffline={false}
      />,
    );
    const detalle = html.match(/data-testid="membresia-vencimiento-estado"[^>]*>([^<]*)</)?.[1] ?? "";
    expect(detalle).toBe(`Pagada · vence ${fechaDeStudio(D_MAS_1M)}`);
  });

  it("GIVEN el período Semana o Trimestre en Inicio THEN la leyenda de altas/bajas sigue al período", () => {
    const kpis = crearKpisNegocioVacios("ENTRENADOR");
    const semana = renderToStaticMarkup(<BusinessKpiStrip kpis={kpis} rol="ENTRENADOR" sinRutina={0} periodo="semana" />);
    const trimestre = renderToStaticMarkup(<BusinessKpiStrip kpis={kpis} rol="ENTRENADOR" sinRutina={0} periodo="trimestre" />);
    const mes = renderToStaticMarkup(<BusinessKpiStrip kpis={kpis} rol="ENTRENADOR" sinRutina={0} periodo="mes" />);
    expect(semana).toContain("esta semana");
    expect(semana).not.toContain("este mes");
    expect(trimestre).toContain("este trimestre");
    expect(trimestre).not.toContain("este mes");
    expect(mes).toContain("este mes");
  });
});
