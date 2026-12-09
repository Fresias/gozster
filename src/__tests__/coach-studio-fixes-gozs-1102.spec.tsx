import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { CobrosPanel } from "@/components/coach/cobros-panel";
import {
  esCobroPorVencer,
  esCobroVencido,
  fechaCortaPagoAR,
  fechaHoraAR,
  hoyIsoAR,
  tituloMesAR,
} from "@/components/coach/cobros-fechas";
import { agruparProgresionReal } from "@/components/coach/student-detail/islas/isla-metricas-1rm";
import { useCobrosStore } from "@/store/use-cobros-store";

// 2026-12-04T01:30Z = 2026-12-03 22:30 en Argentina (UTC-3): caso "nocturno".
const NOCHE_AR = new Date("2026-12-04T01:30:00Z");

describe("GOZS-1102 A-N1: fechas en America/Argentina/Buenos_Aires (SSR == CSR)", () => {
  const tzOriginal = process.env.TZ;
  afterEach(() => {
    process.env.TZ = tzOriginal;
  });

  it("hoyIsoAR devuelve el día argentino tras las 21:00 ART, no el día UTC", () => {
    expect(NOCHE_AR.toISOString().slice(0, 10)).toBe("2026-12-04");
    expect(hoyIsoAR(NOCHE_AR)).toBe("2026-12-03");
  });

  it("el resultado es idéntico con TZ=UTC y TZ=America/Argentina/Buenos_Aires", () => {
    const calcular = () => ({
      hoy: hoyIsoAR(NOCHE_AR),
      corta: fechaCortaPagoAR("2026-12-04T01:30:00Z"),
      mes: tituloMesAR(NOCHE_AR),
      hora: fechaHoraAR("2026-12-04T01:30:00Z"),
    });
    process.env.TZ = "UTC";
    const ssr = calcular();
    process.env.TZ = "America/Argentina/Buenos_Aires";
    const csr = calcular();
    expect(csr).toEqual(ssr);
    expect(ssr.corta).toBe("3 dic");
    expect(ssr.mes).toBe("Diciembre de 2026");
  });

  it("Vencidos y Por vencer son disjuntos", () => {
    const hoy = "2026-12-03";
    const casos = [
      { estado: "PENDIENTE", fechaVencimiento: "2026-12-01" },
      { estado: "PENDIENTE", fechaVencimiento: "2026-12-03" },
      { estado: "PENDIENTE", fechaVencimiento: "2026-12-10" },
      { estado: "VENCIDO", fechaVencimiento: "2026-11-01" },
      { estado: "PAGADO", fechaVencimiento: "2026-11-01" },
    ];
    for (const c of casos) {
      expect(esCobroVencido(c, hoy) && esCobroPorVencer(c, hoy)).toBe(false);
    }
    expect(esCobroVencido(casos[0]!, hoy)).toBe(true);
    expect(esCobroPorVencer(casos[0]!, hoy)).toBe(false);
    expect(esCobroPorVencer(casos[1]!, hoy)).toBe(true); // vence hoy: aún no vencida
    expect(esCobroPorVencer(casos[2]!, hoy)).toBe(true);
    expect(esCobroVencido(casos[3]!, hoy)).toBe(true);
    expect(esCobroVencido(casos[4]!, hoy)).toBe(false);
  });
});

describe("GOZS-1102 B-N1: KPIs de cobros con propKpis.cobrado === null (ENTRENADOR)", () => {
  beforeEach(() => {
    useCobrosStore.setState({ isLiveMode: false, cobros: [] });
  });

  it("usa los KPIs locales derivados de los cobros visibles en vez de $0 / 0%", () => {
    const hoy = hoyIsoAR();
    const alu1 = "00000000-0000-4000-8000-000000000001";
    const alu2 = "00000000-0000-4000-8000-000000000002";
    const html = renderToStaticMarkup(
      <CobrosPanel
        isLiveMode
        userRole="ENTRENADOR"
        kpis={
          {
            cobrado: null,
            porCobrar: null,
            vencido: null,
            tasaCobroPct: null,
          } as never
        }
        initialPerfiles={[
          { id: alu1, nombre_completo: "Ana Real", email: "ana@real.local", telefono: null },
          { id: alu2, nombre_completo: "Beto Real", email: "beto@real.local", telefono: null },
        ]}
        initialDataset={
          {
            cobros: [
              { id: "c1", contratacion_id: "k1", alumno_id: alu1, monto: 50000, fecha_vencimiento: hoy, estado: "PAGADO", concepto: "Cuota", notas: null },
              { id: "c2", contratacion_id: "k2", alumno_id: alu2, monto: 50000, fecha_vencimiento: hoy, estado: "PENDIENTE", concepto: "Cuota", notas: null },
            ],
            contrataciones: [],
            planesMembresia: [],
            pagos: [
              { id: "p1", cobro_id: "c1", alumno_id: alu1, monto: 50000, medio_pago: "TRANSFERENCIA", fecha_pago: `${hoy}T12:00:00Z`, notas: null },
            ],
            alumnoActividades: [],
          } as never
        }
      />,
    );
    const texto = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(texto).toContain("$50.000");
    expect(texto).toContain("50%");
    expect(texto).toContain("hoy");
    expect(texto).toMatch(/Vencidos\s*0/);
    expect(texto).toMatch(/Por vencer\s*1/);
  });
});

describe("GOZS-1102 B-N3: Fuerza y progreso solo con ejercicios reales", () => {
  it("no inventa Press Militar cuando el alumno no lo entrenó", () => {
    const fecha = "2026-12-01T10:00:00Z";
    const res = agruparProgresionReal([
      {
        sesion: { id: "s1", fecha },
        series: [
          { id: "a", ejercicioNombre: "Press Plano con Barra", peso_kg: 80, reps_hechas: 5 },
          { id: "b", ejercicioNombre: "Remo Inclinado Agarre Prono con Barra", peso_kg: 60, reps_hechas: 8 },
          { id: "c", ejercicioNombre: "Sentadilla con Barra", peso_kg: 100, reps_hechas: 5 },
        ],
      },
    ] as never);
    const nombres = res.map((e) => e.ejercicioNombre).sort();
    expect(nombres).toEqual([
      "Press Plano con Barra",
      "Remo Inclinado Agarre Prono con Barra",
      "Sentadilla con Barra",
    ]);
    expect(nombres.join(" ")).not.toContain("Militar");
  });

  it("historial vacío o indefinido devuelve lista vacía y limita a 6 ejercicios", () => {
    expect(agruparProgresionReal(undefined)).toEqual([]);
    expect(agruparProgresionReal([])).toEqual([]);
    const series = Array.from({ length: 9 }, (_, i) => ({
      id: `s${i}`,
      ejercicioNombre: `Ejercicio ${i}`,
      peso_kg: 50 + i,
      reps_hechas: 5,
    }));
    expect(
      agruparProgresionReal([{ sesion: { id: "x", fecha: "2026-12-01T10:00:00Z" }, series }] as never),
    ).toHaveLength(6);
  });
});
