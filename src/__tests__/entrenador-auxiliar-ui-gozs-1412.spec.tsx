import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { BusinessKpiStrip } from "@/components/coach/business-kpi-strip";
import { IngresosPanel } from "@/components/coach/ingresos-panel";
import { InviteStudentModal } from "@/components/coach/invite-student-modal";
import { mapearRpcAKpis, puedeVerMontos } from "@/lib/kpis-negocio";

// GOZS-1412: la UI pinta *** a partir del NULL de la base; con permiso, los mismos montos que el ADMIN.

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

const MONTO = 812_347;
const FILA_CON_MONTOS = {
  ingresos: MONTO,
  ingresos_6m: [700_000, 710_000, 720_000, 730_000, 740_000, MONTO],
  ingresos_periodo_anterior: 740_000,
  cobranza_esperada: MONTO + 90_000,
  cobranza_pendiente_monto: 90_000,
  cobranza_vencidas_cant: 1,
  cobranza_vencida_monto: 30_000,
  cobranza_por_vencer_monto: 60_000,
  ingresos_presencial: 600_000,
  ingresos_online: 212_347,
  activos_fin: 9,
  alumnos_al_dia: 8,
  alumnos_morosos: 1,
  altas: 1,
  bajas: 0,
  sin_entrenar_7d_ids: [],
};
// Lo que devuelve obtener_kpis_negocio a un ENTRENADOR sin permiso: NULL en cada monto.
const FILA_SIN_PERMISO = Object.fromEntries(
  Object.entries(FILA_CON_MONTOS).map(([k, v]) =>
    [
      "ingresos",
      "ingresos_6m",
      "ingresos_periodo_anterior",
      "cobranza_esperada",
      "cobranza_pendiente_monto",
      "cobranza_vencida_monto",
      "cobranza_por_vencer_monto",
      "ingresos_presencial",
      "ingresos_online",
    ].includes(k)
      ? [k, null]
      : [k, v],
  ),
);

const sinMontos = (html: string) => expect(html).not.toMatch(/\$\s?\d/);

describe("GOZS-1412: montos del negocio para el entrenador auxiliar", () => {
  it("puedeVerMontos: ADMIN siempre; ENTRENADOR solo con el permiso de su perfil", () => {
    expect(puedeVerMontos("ADMIN")).toBe(true);
    expect(puedeVerMontos("ENTRENADOR")).toBe(false);
    expect(puedeVerMontos("ENTRENADOR", false)).toBe(false);
    expect(puedeVerMontos("ENTRENADOR", true)).toBe(true);
    expect(puedeVerMontos("ALUMNO", true)).toBe(false);
  });

  describe("Inicio · tarjeta «Cobrado»", () => {
    it("sin permiso: *** y ningún monto en el DOM; la tarjeta sigue mostrando lo operativo", () => {
      const kpis = mapearRpcAKpis(FILA_SIN_PERMISO, "nov", "ENTRENADOR");
      const html = renderToStaticMarkup(<BusinessKpiStrip kpis={kpis} rol="ENTRENADOR" />);
      expect(html).toContain('data-testid="kpi-cobrado-oculto"');
      expect(html).toContain("***");
      expect(html).toContain('data-testid="kpi-alumnos-al-dia"');
      sinMontos(html);
    });

    it("con permiso: el mismo «Cobrado» que ve el ADMIN", () => {
      const aux = renderToStaticMarkup(
        <BusinessKpiStrip kpis={mapearRpcAKpis(FILA_CON_MONTOS, "nov", "ENTRENADOR")} rol="ENTRENADOR" puedeVer={true} />,
      );
      const admin = renderToStaticMarkup(
        <BusinessKpiStrip kpis={mapearRpcAKpis(FILA_CON_MONTOS, "nov", "ADMIN")} rol="ADMIN" />,
      );
      expect(aux).toContain("812.347");
      expect(aux).not.toContain('data-testid="kpi-cobrado-oculto"');
      const total = (h: string) => h.match(/data-testid="kpi-ingresos-total">([^<]+)</)?.[1];
      expect(total(aux)).toBe(total(admin));
    });

    it("si el cliente cree tener permiso pero la base devolvió NULL, se enmascara (nunca un $0 falso)", () => {
      const html = renderToStaticMarkup(
        <BusinessKpiStrip kpis={mapearRpcAKpis(FILA_SIN_PERMISO, "nov", "ENTRENADOR")} rol="ENTRENADOR" puedeVer={true} />,
      );
      expect(html).toContain('data-testid="kpi-cobrado-oculto"');
      sinMontos(html);
    });
  });

  describe("Ingresos · flujo de facturación", () => {
    it("sin permiso: cada monto como *** y ningún número de dinero en el DOM", () => {
      const html = renderToStaticMarkup(
        <IngresosPanel kpis={mapearRpcAKpis(FILA_SIN_PERMISO, "nov", "ENTRENADOR")} detalle={{ ingresos: null, cuotas: [] }} />,
      );
      expect(html).toContain('data-testid="sankey-kpi-cobrado"');
      expect(html).toContain("***");
      sinMontos(html);
    });

    it("con permiso: muestra los montos reales", () => {
      const html = renderToStaticMarkup(
        <IngresosPanel kpis={mapearRpcAKpis(FILA_CON_MONTOS, "nov", "ENTRENADOR")} detalle={{ ingresos: null, cuotas: [] }} />,
      );
      expect(html).toContain("812.347");
      expect(html).not.toContain("***");
    });
  });

  describe("Alta de alumno · rol «Entrenador auxiliar»", () => {
    const render = (puedeAltaAuxiliar: boolean) =>
      renderToStaticMarkup(
        <InviteStudentModal isOpen={true} onClose={vi.fn()} onInvited={vi.fn()} puedeAltaAuxiliar={puedeAltaAuxiliar} />,
      );

    it("el ADMIN ve la opción de rol con «Entrenador auxiliar»", () => {
      const html = render(true);
      expect(html).toContain('data-testid="alta-rol"');
      expect(html).toContain('value="ENTRENADOR_AUXILIAR"');
      expect(html).toContain("Entrenador auxiliar");
    });

    it("un ENTRENADOR no ve la opción (y la Edge Function igual la rechaza con 403)", () => {
      const html = render(false);
      expect(html).not.toContain('data-testid="alta-rol"');
      expect(html).not.toContain("Entrenador auxiliar");
      expect(html).toContain('data-testid="alta-email"');
    });
  });
});
