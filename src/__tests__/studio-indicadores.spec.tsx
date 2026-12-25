import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Indicadores de Coach Studio: que ninguna cifra sea un cero falso ni una cuenta parcial presentada como total.

import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { BusinessKpiStrip } from "@/components/coach/business-kpi-strip";
import { CobrosPanel } from "@/components/coach/cobros-panel";
import { IngresosPanel, type IngresosPanelProps } from "@/components/coach/ingresos-panel";
import {
  calcularPeriodoMesEnCurso,
  mapearRpcAKpis,
  obtenerKpisNegocio,
  type KpisNegocio,
} from "@/lib/kpis-negocio";
import { contarCuotasVencidas, mapearCobrosDataset, useCobrosStore, type CobroItem } from "@/store/use-cobros-store";

(globalThis as { React?: typeof React }).React = React;

const FILA_KPIS = {
  ingresos: 800_000,
  ingresos_6m: [0, 0, 0, 0, 0, 800_000],
  ingresos_periodo_anterior: 0,
  cobranza_esperada: 995_000,
  cobranza_pendiente_monto: 195_000,
  cobranza_vencidas_cant: 14,
  sin_entrenar_7d_ids: [],
  activos_fin: 120,
  altas: 2,
  bajas: 0,
  ingresos_presencial: 800_000,
  ingresos_online: 0,
  cobranza_vencida_monto: 120_000,
  cobranza_por_vencer_monto: 75_000,
  alumnos_al_dia: 109,
  alumnos_morosos: 11,
};

const HOY = new Date("2026-12-23T15:00:00Z");
const limpio = (t: string | null | undefined) => (t ?? "").replace(/[\u00a0\s]+/g, " ").trim();
const cuota = (id: string, c: Partial<CobroItem>): CobroItem =>
  ({
    id,
    alumnoId: `al-${id}`,
    alumnoNombre: `Alumno ${id}`,
    alumnoEmail: "",
    alumnoTelefono: null,
    contratacionId: `co-${id}`,
    servicioNombre: "Funcional 2x semana",
    actividad: "FUNCIONAL",
    monto: 0,
    diaVencimiento: 10,
    fechaVencimiento: "2026-12-10",
    estado: "PENDIENTE",
    ...c,
  }) as CobroItem;

let montada: { unmount: () => void } | null = null;
afterEach(() => {
  montada?.unmount();
  montada = null;
  vi.useRealTimers();
});

describe("Por cobrar: hasta el fin del período", () => {
  it("la app pide el mes entero, no hasta hoy", async () => {
    const rpc = vi.fn(async () => ({ data: [FILA_KPIS], error: null }));
    await obtenerKpisNegocio({ rpc }, { rol: "ADMIN", fecha: HOY });
    expect(rpc).toHaveBeenCalledExactlyOnceWith("obtener_kpis_negocio", { p_desde: "2026-12-01", p_hasta: "2026-12-31" });
    expect(calcularPeriodoMesEnCurso(new Date("2027-01-01T01:00:00Z")).p_hasta).toBe("2026-12-31");
  });
});

describe("Ingresos", () => {
  const KPIS = mapearRpcAKpis(FILA_KPIS, "nov", "ADMIN");
  const MESES = [
    { mes: "2026-10-01", categoria: "FUNCIONAL" as const, total: 999_999, cantidad: 9, cantidad_positivos: 9 },
    { mes: "2026-11-01", categoria: "FUNCIONAL" as const, total: 100_000, cantidad: 4, cantidad_positivos: 4 },
    { mes: "2026-12-01", categoria: "FUNCIONAL" as const, total: 200_000, cantidad: 8, cantidad_positivos: 8 },
    { mes: "2027-01-01", categoria: "FUNCIONAL" as const, total: 800_000, cantidad: 32, cantidad_positivos: 32 },
  ];
  const pintar = (props: Partial<IngresosPanelProps>) => {
    const v = render(
      <IngresosPanel kpis={KPIS} detalle={{ ingresos: { meses: MESES }, cuotas: [] }} ahora={HOY} {...props} />,
    );
    montada = v;
    return v;
  };

  it("ENERO: los últimos tres meses cruzan el año y llevan el mismo nombre que en Cuotas", () => {
    const v = pintar({ ahora: new Date("2027-01-15T15:00:00Z") });
    const boton = v.getByTestId("filter-periodo-trimestre");
    expect(limpio(boton.textContent)).toBe("Últimos 3 meses");
    fireEvent.click(boton);
    expect(limpio(v.getByTestId("sankey-kpi-cobrado").textContent)).toBe("$1.100.000");
    expect(limpio(v.getByTestId("sankey-metrics-strip").textContent)).toContain("Cobrado en los últimos 3 meses");
    v.unmount();

    const cuotas = render(<CobrosPanel />);
    montada = cuotas;
    expect(limpio(cuotas.getByTestId("selector-periodo").textContent)).toContain("Últimos 3 meses");
  });

  it("si la carga falla no hay $0: los montos van como «—»", () => {
    const v = pintar({ kpis: null, veMontos: true, errorCarga: "No pudimos cargar los ingresos y la cobranza." });
    expect(v.getByTestId("sankey-error-carga")).toBeTruthy();
    expect(limpio(v.container.textContent)).not.toMatch(/\$\s?0\b/);
    expect(limpio(v.getByTestId("sankey-kpi-cobrado").textContent)).toBe("—");
    expect(limpio(v.getByTestId("ingresos-tasa-cobro").textContent)).toBe("—");
    expect(v.queryByTestId("ingresos-detalle")).toBeNull();
  });

  it("sin permiso y con la carga caída sigue el aviso, sin «Planes y precios» ni esqueletos", () => {
    const v = pintar({
      kpis: null,
      veMontos: false,
      errorCarga: "No pudimos cargar los ingresos y la cobranza.",
      detalle: { ingresos: null, cuotas: [] },
      onPlanes: () => {},
    });
    expect(v.getByTestId("ingresos-sin-permiso")).toBeTruthy();
    expect(v.queryByText("Planes y precios")).toBeNull();
    expect(v.queryByText(/^Cargando/)).toBeNull();
    expect(limpio(v.container.textContent)).not.toMatch(/\$\d/);
  });

  it("si falla una recarga, quedan los montos de la última lectura", () => {
    const v = pintar({ errorCarga: "No pudimos cargar los ingresos y la cobranza." });
    expect(limpio(v.getByTestId("sankey-kpi-cobrado").textContent)).toBe("$800.000");
  });

  it("monto, cantidad y lista de vencidas son de los activos; la deuda de un inactivo va aparte", () => {
    const v = pintar({
      detalle: {
        ingresos: { meses: MESES },
        cuotas: [
          cuota("a1", { monto: 50_000, alumnoId: "al-a", alumnoActivo: true }),
          cuota("a2", { monto: 70_000, alumnoId: "al-a", alumnoActivo: true }),
          cuota("i1", { monto: 30_000, alumnoId: "al-i", alumnoActivo: false }),
          cuota("p1", { monto: 75_000, fechaVencimiento: "2026-12-28" }),
          cuota("p2", { monto: 11_000, fechaVencimiento: "2027-01-10" }),
        ],
      },
    });
    expect(limpio(v.getByTestId("ingresos-leyenda-vencido").textContent)).toMatch(/\$120\.000 ?2 cuotas de 1 alumno/);
    expect(limpio(v.getByTestId("ingresos-leyenda-porCobrar").textContent)).toContain("1 cuota hasta el 31 dic");
    expect(v.getAllByTestId("ingresos-vencida")).toHaveLength(2);
    expect(limpio(v.getByTestId("ingresos-vencidas-inactivos").textContent)).toContain("$30.000 en 1 cuota de 1 alumno con la membresía inactiva");
  });
});

describe("Cuotas", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(HOY);
  });
  const KPIS: KpisNegocio = { ...mapearRpcAKpis(FILA_KPIS, "nov", "ADMIN"), cobrado: 100_000, porCobrar: 75_000, vencido: 50_000 };
  const COBROS = [
    cuota("v1", { monto: 50_000, estado: "VENCIDO", alumnoActivo: true }),
    cuota("v2", { monto: 30_000, estado: "VENCIDO", alumnoActivo: false }),
    cuota("s1", { monto: 25_000, fechaVencimiento: "2026-12-26" }),
    cuota("m1", { monto: 50_000, fechaVencimiento: "2026-12-30" }),
    cuota("e1", { monto: 90_000, fechaVencimiento: "2027-01-10" }),
  ];
  const pintar = (periodo: "semana" | "mes") => {
    useCobrosStore.setState({ cobros: COBROS, pagosHistorial: [], pagosIncompletos: false });
    const v = render(<CobrosPanel kpis={KPIS} userRole="ADMIN" initialPeriodo={periodo} />);
    montada = v;
    const tarjeta = (id: string) => limpio(v.getByTestId(id).parentElement!.textContent);
    return tarjeta;
  };

  it("en el mes, el monto y la cantidad de «Por cobrar» cuentan las mismas cuotas", () => {
    const tarjeta = pintar("mes");
    expect(tarjeta("kpi-cobranza-pendiente")).toContain("$75.000");
    expect(tarjeta("kpi-cobranza-pendiente")).toContain("2 cuotas próximas a vencer, hasta el 31 dic");
  });

  it("en la semana, «Por cobrar» llega hasta el domingo", () => {
    const tarjeta = pintar("semana");
    expect(tarjeta("kpi-cobranza-pendiente")).toContain("$25.000");
    expect(tarjeta("kpi-cobranza-pendiente")).toContain("1 cuota próxima a vencer, hasta el 27 dic");
  });

  it("las vencidas de inactivos se nombran aparte del total", () => {
    const tarjeta = pintar("mes");
    expect(tarjeta("kpi-vencido")).toContain("1 alumno con cuota vencida");
    expect(tarjeta("kpi-vencido")).toContain("Aparte, $30.000 de 1 inactivo");
  });

  const ESTADOS = [
    ["ACTIVA", true],
    ["PENDIENTE", true],
    ["VENCIDA", true],
    ["INACTIVA", false],
    ["BAJA", false],
  ] as const;
  const leidas = (vence: string) =>
    mapearCobrosDataset(
      {
        cobros: ESTADOS.map(([e]) => ({ id: `c-${e}`, contratacion_id: `x-${e}`, alumno_id: e, monto: 10_000, fecha_vencimiento: vence, estado: "PENDIENTE" })),
        contrataciones: [],
        planesMembresia: [],
        alumnoActividades: [],
        pagos: [],
      } as never,
      ESTADOS.map(([e]) => ({ id: e, nombre_completo: `Alumno ${e}`, email: "a@t", telefono: null, estado_membresia: e })) as never,
    ).cobros;

  it.each(ESTADOS)("membresía %s: su deuda entra en los totales = %s", (estado, entra) => {
    expect(leidas("2026-12-10").find((c) => c.alumnoId === estado)!.alumnoActivo).toBe(entra);
  });

  it("PENDIENTE y VENCIDA cuentan igual en Inicio, el riel, el filtro y las tarjetas", () => {
    const cobros = [...leidas("2026-12-10"), ...leidas("2026-12-28").map((c) => ({ ...c, id: `f-${c.id}` }))].filter(
      (c) => c.alumnoActivo,
    );
    const kpis: KpisNegocio = { ...KPIS, porCobrar: 30_000, vencido: 30_000, a_cobrar: 60_000 };
    useCobrosStore.setState({ cobros, pagosHistorial: [], pagosIncompletos: false, cuotasFrescas: true });
    const v = render(
      <>
        <CobrosPanel kpis={kpis} userRole="ADMIN" />
        <BusinessKpiStrip kpis={kpis} rol="ADMIN" />
      </>,
    );
    montada = v;
    const tarjeta = (id: string) => limpio(v.getByTestId(id).parentElement!.textContent);
    // El globo del riel (`studio-shell`) es esta misma cuenta sobre el store.
    expect(contarCuotasVencidas(cobros, "2026-12-23")).toBe(3);
    expect(limpio(v.getByTestId("filtro-vencidos-btn").textContent)).toMatch(/3$/);
    expect(tarjeta("kpi-vencido")).toContain("3 alumnos con cuota vencida");
    expect(tarjeta("kpi-vencido")).not.toContain("Aparte");
    expect(tarjeta("kpi-vencido")).not.toContain("suman");
    expect(tarjeta("kpi-cobranza-pendiente")).toContain("3 cuotas próximas a vencer, hasta el 31 dic");
    expect(limpio(v.getByTestId("kpi-ingresos-a-cobrar").textContent)).toBe("$60.000 por cobrar · 3 cuotas vencidas de 3 alumnos");
  });

  it("con la función vieja, si el monto no cierra con las cuotas de la lista, lo dice", () => {
    // La función vieja suma solo las de membresía ACTIVA: $10.000 de $30.000.
    const cobros = leidas("2026-12-10").filter((c) => c.alumnoActivo);
    useCobrosStore.setState({ cobros, pagosHistorial: [], pagosIncompletos: false, cuotasFrescas: true });
    const kpis: KpisNegocio = { ...KPIS, porCobrar: 0, vencido: 10_000, a_cobrar: 10_000 };
    const v = render(
      <>
        <CobrosPanel kpis={kpis} userRole="ADMIN" />
        <BusinessKpiStrip kpis={kpis} rol="ADMIN" />
      </>,
    );
    montada = v;
    expect(limpio(v.getByTestId("kpi-vencido").parentElement!.textContent)).toContain(
      "3 alumnos con cuota vencidaLas cuotas de la lista suman $30.000",
    );
    expect(limpio(v.getByTestId("kpi-ingresos-a-cobrar").textContent)).toContain("$30.000 por cobrar");
  });

  it("un monto sin ninguna cuota en la lista no dice «0 alumnos» ni «0 cuotas»", () => {
    useCobrosStore.setState({ cobros: [], pagosHistorial: [], pagosIncompletos: false });
    const v = render(<CobrosPanel kpis={KPIS} userRole="ADMIN" />);
    montada = v;
    for (const id of ["kpi-vencido", "kpi-cobranza-pendiente"]) {
      const texto = limpio(v.getByTestId(id).parentElement!.textContent);
      expect(texto).toContain("En contratos sin cuotas cargadas");
      expect(texto).not.toMatch(/\b0 (alumnos|cuotas)/);
    }
  });
});
