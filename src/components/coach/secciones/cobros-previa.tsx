"use client";

import * as React from "react";
import { mesAnio } from "@/lib/fechas-ar";
import { formatearDinero, formatearPorcentaje } from "@/lib/formato";
import { StudioKpi } from "@/components/coach/glass";
import { MontoOculto } from "@/components/coach/monto-oculto";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import type { KpisNegocio } from "@/lib/kpis-negocio";
import { useSeccionVisible } from "@/lib/seccion-visible";

/** Lo que todavía no se sabe. Nunca un 0: se leería como un importe real. */
const SIN_DATO = "…";

/** Memo: al mostrarse Cobros solo cambia el título; las tarjetas no se vuelven a renderizar en el clic. */
const Cuerpo = React.memo(function Cuerpo({ kpis, ocultarMontos }: { kpis: KpisNegocio | null; ocultarMontos: boolean }) {
  const monto = (n: number | null | undefined) => {
    if (ocultarMontos) return <MontoOculto />;
    return n == null ? SIN_DATO : formatearDinero(n);
  };
  // Mismas cuentas que `CobrosPanel`, solo con los tres importes conocidos.
  const { cobrado = null, porCobrar = null, vencido = null } = kpis ?? {};
  const alDia = kpis?.alumnos_al_dia ?? 0;
  const completo = !ocultarMontos && cobrado !== null && porCobrar !== null && vencido !== null;
  const facturado = completo ? cobrado + porCobrar + vencido : 0;
  const tasa = completo ? formatearPorcentaje(facturado > 0 ? Math.round((cobrado / facturado) * 100) : 0) : SIN_DATO;
  return (
    <>
      {/* Alto del selector de período: las tarjetas no se corren cuando entra el panel. */}
      <div className="h-9" aria-hidden="true" />
      <div className="s-grilla-kpi" data-testid="cobros-previa-kpis">
        <StudioKpi destacado label="Cobrado" value={monto(cobrado)} subtitle="este mes" />
        <StudioKpi label="Por cobrar" value={monto(porCobrar)} subtitle={SIN_DATO} />
        <StudioKpi label="Cuotas vencidas" tone="danger" value={monto(vencido)} subtitle={SIN_DATO} />
        <StudioKpi
          label="Tasa de cobro"
          value={ocultarMontos ? <MontoOculto /> : tasa}
          subtitle={completo ? <>{monto(cobrado)} de {monto(facturado)} facturado · {alDia} {alDia === 1 ? "alumno" : "alumnos"} al día</> : SIN_DATO}
        />
      </div>
      <Card className="s-card__cuerpo">
        <p role="status" className="s-t-sec text-muted-foreground">
          Cargando cuotas…
        </p>
      </Card>
    </>
  );
});

/**
 * GOZS-1609: primera visita a Cobros, sin esqueleto. Pinta la cabecera y los KPIs del mes que Studio ya leyó
 * (`kpis`, null si no hay una lectura vigente) hasta que llegan pagos y cuotas.
 *
 * `SeccionCliente` la monta oculta en ocio: ahí queda `inert` y sin h1 (el único h1 es el visible), pero con las
 * tarjetas ya armadas, así el clic solo la muestra.
 */
export function CobrosPrevia({ kpis, ocultarMontos }: { kpis: KpisNegocio | null; ocultarMontos: boolean }) {
  const visible = useSeccionVisible();
  return (
    <div className="space-y-6" data-testid="seccion-armazon-cargando" aria-busy={visible || undefined} inert={!visible}>
      <PageHeader
        title="Cobros"
        description={<span suppressHydrationWarning>{mesAnio()} · recibos internos, no fiscales.</span>}
        headingLevel={visible ? 1 : 2}
      />
      <Cuerpo kpis={kpis} ocultarMontos={ocultarMontos} />
    </div>
  );
}
