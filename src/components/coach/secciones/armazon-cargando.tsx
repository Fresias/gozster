import * as React from "react";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { useSeccionVisible } from "@/lib/seccion-visible";

/**
 * GOZS-1567 (ADR-007 T10d): primera visita de una sección que lee sus datos en el navegador (Cobros,
 * Auditoría). En vez del esqueleto genérico de Studio, el armazón de la sección: su `h1` real y la
 * estructura (indicadores y tabla) mientras llegan los datos. Así el cambio de pestaña pinta la
 * sección nueva en el mismo cuadro del clic, aunque los datos sigan en camino.
 */
export function ArmazonCargando({
  titulo,
  descripcion,
  indicadores = 0,
}: {
  titulo: React.ReactNode;
  descripcion?: React.ReactNode;
  /** Cantidad de tarjetas de indicadores del esqueleto (0 = sin fila de indicadores). */
  indicadores?: number;
}) {
  // GOZS-1581 (ADR-007 T10g): Cobros y Auditoría montan este armazón oculto en ocio (`SeccionCliente`). Oculto
  // queda `inert`, sin h1 (el único h1 de la pantalla es el visible) y sin esqueletos: no anima ni anuncia carga.
  // Al mostrarse se pintan en el mismo render del clic (son unos 40 nodos).
  const visible = useSeccionVisible();
  if (!visible) {
    return (
      <div className="space-y-6" data-testid="seccion-armazon-cargando" inert>
        <PageHeader title={titulo} description={descripcion} headingLevel={2} />
      </div>
    );
  }
  return (
    <div className="space-y-6" data-testid="seccion-armazon-cargando">
      <PageHeader title={titulo} description={descripcion} />
      <div role="status" aria-busy="true" aria-label="Cargando datos" className="s-carga space-y-6 animate-pulse">
        <span className="sr-only">Cargando datos</span>
        {indicadores > 0 ? (
          <div className="s-grilla-kpi">
            {Array.from({ length: indicadores }, (_, i) => (
              <Card key={i}>
                <Skeleton shape="text" style={{ width: 112 }} />
                <Skeleton shape="metric" />
                <Skeleton shape="text" style={{ width: 144 }} />
              </Card>
            ))}
          </div>
        ) : null}
        <Card className="s-carga__lista">
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="s-carga__fila">
              <div className="s-carga__txt">
                <Skeleton shape="text" style={{ width: "min(240px, 70%)" }} />
                <Skeleton shape="text" style={{ width: "min(140px, 45%)" }} />
              </div>
              <Skeleton shape="button" style={{ height: 32, width: 96 }} />
            </div>
          ))}
        </Card>
      </div>
    </div>
  );
}
