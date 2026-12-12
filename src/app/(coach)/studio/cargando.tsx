import * as React from "react";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * L01-P14 · Carga de ruta (K15, M8). Dentro del ámbito el brillo de cada `Skeleton` reemplaza al
 * pulso del bloque entero (`s-carga`); `animate-pulse` queda como base fuera de Studio v3.
 * GOZS-1299: ya no es `loading.tsx` (que se interponía en cada cambio de sección: dos transiciones);
 * es el respaldo que pone `ConDatosStudio` en cada sección con datos, solo mientras llega el dataset
 * en la primera carga.
 */
export default function StudioLoading() {
  return (
    <div
      role="status"
      data-testid="studio-loading-skeleton"
      className="s-carga space-y-6 animate-pulse"
      aria-busy="true"
      aria-label="Cargando Coach Studio"
    >
      <span className="sr-only">Cargando Coach Studio</span>

      {/* Título y descripción de la página */}
      <div className="s-carga__cab">
        <Skeleton style={{ height: 32, width: 176 }} />
        <Skeleton shape="text" style={{ height: 16, width: "min(384px, 100%)" }} />
      </div>

      {/* Indicadores */}
      <div className="s-grilla-kpi">
        {[...Array(4)].map((_, i) => (
          <Card key={i}>
            <Skeleton shape="text" style={{ width: 112 }} />
            <Skeleton shape="metric" />
            <Skeleton shape="text" style={{ width: 144 }} />
          </Card>
        ))}
      </div>

      {/* Directorio: cabecera, herramientas y filas */}
      <Card className="s-carga__lista">
        <Skeleton shape="title" style={{ width: 112 }} />
        <div className="s-carga__barra">
          <Skeleton style={{ height: 36, width: "min(320px, 100%)" }} />
          <Skeleton shape="button" style={{ height: 32, width: 80 }} />
          <Skeleton shape="button" style={{ height: 32, width: 96 }} />
          <Skeleton shape="button" style={{ height: 32, width: 80 }} />
        </div>
        <div>
          {[...Array(5)].map((_, i) => (
            <div key={i} className="s-carga__fila">
              <Skeleton shape="circle" />
              <div className="s-carga__txt">
                <Skeleton shape="text" style={{ width: "min(176px, 60%)" }} />
                <Skeleton shape="text" style={{ width: "min(112px, 40%)" }} />
              </div>
              <Skeleton shape="button" style={{ height: 32, width: 96 }} />
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
