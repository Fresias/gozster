import * as React from "react";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DollarSign } from "@/components/ui/icons";
import { Progress } from "@/components/ui/progress";
import { Select } from "@/components/ui/select";
import { StudioButton, StudioTabs } from "@/components/coach/glass";
import { formatearPorcentaje } from "@/lib/formato";
import type { ActividadKpi, KpiAnualResultado } from "@/lib/kpi-anual";

export interface KpiAnualDialogProps {
  abierto: boolean;
  onAbiertoChange: (abierto: boolean) => void;
  resultado: KpiAnualResultado;
  filtroActividad: ActividadKpi;
  onFiltroActividadChange: (actividad: ActividadKpi) => void;
  pagosIncompletos: boolean;
  formatearDinero: (monto: number) => string;
}

/** KPI anual de ingresos (enero a diciembre y desagregado por actividad). */
export function KpiAnualDialog({
  abierto,
  onAbiertoChange,
  resultado,
  filtroActividad,
  onFiltroActividadChange,
  pagosIncompletos,
  formatearDinero,
}: KpiAnualDialogProps): React.JSX.Element {
  return (
    <Dialog open={abierto} onOpenChange={onAbiertoChange}>
      <DialogContent
        layout="sections"
        size="lg"
        fullOnMobile
        aria-labelledby="kpi-anual-titulo"
        data-testid="kpi-anual-dialog"
        closeLabel="Cerrar KPI anual"
        closeTestId="btn-cerrar-kpi-anual"
      >
        {abierto && (
          <>
            <DialogHeader>
              <div className="flex items-center gap-2">
                <DollarSign className="s-ic s-ic-24 text-muted-foreground shrink-0" />
                <DialogTitle id="kpi-anual-titulo" data-testid="kpi-anual-titulo">
                  Ingresos del año ({resultado.anio})
                </DialogTitle>
              </div>
              <DialogDescription className="s-t-sec">
                Ingresos cobrados de enero a diciembre y desagregado por actividad (funcional, boxeo, rutinas)
              </DialogDescription>
            </DialogHeader>

            {/* GOZS-1446: mientras faltan páginas de pagos del período, no se muestra un total parcial. */}
            {pagosIncompletos ? (
              <DialogBody data-testid="kpi-anual-cargando" aria-busy="true">
                <p role="status" className="s-t-sec text-muted-foreground">
                  Cargando los pagos del año…
                </p>
              </DialogBody>
            ) : (
            <DialogBody className="space-y-6" data-testid="kpi-anual-contenedor">
              <div>
                <span className="s-t-label text-muted-foreground block">Total facturado</span>
                <span className="s-t-metric text-foreground" data-testid="kpi-anual-total">
                  {formatearDinero(resultado.totalAnual)}
                </span>
              </div>

              {/* Selector de Filtro por Actividad */}
              <div className="s-bloque flex flex-wrap items-center gap-3">
                <span className="s-t-sec text-muted-foreground">Filtrar por actividad:</span>
                <div className="hidden sm:block max-w-full overflow-x-auto">
                  <StudioTabs<ActividadKpi>
                    aria-label="Filtro de actividades anual"
                    value={filtroActividad}
                    onChange={onFiltroActividadChange}
                    options={[
                      {
                        value: "TODAS",
                        label: `Todas (${formatearDinero(resultado.totalAnual)})`,
                        testId: "filtro-actividad-todas",
                      },
                      {
                        value: "FUNCIONAL",
                        icon: <span className="s-dot s-dot--funcional" aria-hidden="true" />,
                        label: `Funcional (${formatearDinero(resultado.desagregadoAnual.funcional)})`,
                        testId: "filtro-actividad-funcional",
                      },
                      {
                        value: "BOXEO",
                        icon: <span className="s-dot s-dot--boxeo" aria-hidden="true" />,
                        label: (
                          <>
                            <span data-testid="filtro-actividad-box" className="sr-only">Box</span>
                            Boxeo ({formatearDinero(resultado.desagregadoAnual.boxeo)})
                          </>
                        ),
                        testId: "filtro-actividad-boxeo",
                      },
                      {
                        value: "RUTINAS",
                        icon: <span className="s-dot s-dot--rutinas" aria-hidden="true" />,
                        label: (
                          <>
                            <span data-testid="filtro-actividad-rutina" className="sr-only">Rutinas</span>
                            Rutinas ({formatearDinero(resultado.desagregadoAnual.rutinas)})
                          </>
                        ),
                        testId: "filtro-actividad-rutinas",
                      },
                    ]}
                  />
                </div>

                {/* Select nativo accesible sincronizado (celular) */}
                <div className="sm:hidden w-full">
                  <Select
                    size="sm"
                    value={filtroActividad}
                    onChange={(e) => onFiltroActividadChange(e.target.value as ActividadKpi)}
                    data-testid="select-filtro-actividad"
                    aria-label="Seleccionar actividad"
                    options={[
                      { value: "TODAS", label: "Todas las actividades" },
                      { value: "FUNCIONAL", label: "Funcional" },
                      { value: "BOXEO", label: "Boxeo" },
                      { value: "RUTINAS", label: "Rutina online" },
                    ]}
                  />
                </div>
              </div>

              {/* Grilla de Enero a Diciembre (12 meses) */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3" data-testid="kpi-anual-meses">
                {resultado.meses.map((mes) => {
                  const maxIngreso = Math.max(...resultado.meses.map((m) => m.ingresos), 1);
                  const porcentaje = Math.round((mes.ingresos / maxIngreso) * 100);

                  return (
                    <Card
                      key={mes.mesNumero}
                      className="s-card__cuerpo flex flex-col justify-between gap-3"
                      data-testid={`kpi-mes-${mes.mesNumero}`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="s-t-strong text-foreground" data-testid={`kpi-mes-${mes.mesNombre.toLowerCase()}`}>
                            {mes.mesNombre}
                          </span>
                          <span className="s-t-label text-subtle-foreground" data-testid={`kpi-mes-${mes.mesClave}`}>
                            {mes.mesCorto}
                          </span>
                        </div>
                        <p className="mt-2 s-t-num-lg text-foreground" data-testid={`kpi-ingreso-${mes.mesClave}`}>
                          {formatearDinero(mes.ingresos)}
                        </p>
                      </div>

                      <div className="space-y-1 pt-2 border-t border-border" data-testid={`kpi-desagregado-${mes.mesClave}`}>
                        <div className="flex justify-between items-center gap-2 s-t-sec">
                          <span className="flex items-center gap-1 text-muted-foreground">
                            <span className="s-dot s-dot--funcional" aria-hidden="true" />
                            Func:
                          </span>
                          <span className="tabular-nums text-foreground">
                            {formatearDinero(mes.desagregado.funcional)}
                          </span>
                        </div>
                        <div className="flex justify-between items-center gap-2 s-t-sec">
                          <span className="flex items-center gap-1 text-muted-foreground">
                            <span className="s-dot s-dot--boxeo" aria-hidden="true" />
                            Box:
                          </span>
                          <span className="tabular-nums text-foreground">
                            {formatearDinero(mes.desagregado.boxeo)}
                          </span>
                        </div>
                        <div className="flex justify-between items-center gap-2 s-t-sec">
                          <span className="flex items-center gap-1 text-muted-foreground">
                            <span className="s-dot s-dot--rutinas" aria-hidden="true" />
                            Rut:
                          </span>
                          <span className="tabular-nums text-foreground">
                            {formatearDinero(mes.desagregado.rutinas)}
                          </span>
                        </div>

                        {/* Mini barra de progreso relativa */}
                        <Progress
                          value={porcentaje}
                          aria-label={`${mes.mesNombre}: ${formatearPorcentaje(porcentaje)} del mes de mayor ingreso`}
                        />
                      </div>
                    </Card>
                  );
                })}
              </div>

              {/* Desglose resumido por actividad al pie */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Card className="s-card__cuerpo flex items-center justify-between gap-2">
                  <div>
                    <span className="s-t-strong text-foreground flex items-center gap-2">
                      <span className="s-dot s-dot--funcional" aria-hidden="true" />
                      Total de Funcional
                    </span>
                    <span className="s-t-sec text-muted-foreground">Clases presenciales</span>
                  </div>
                  <span className="s-t-metric-sm text-foreground" data-testid="total-actividad-funcional">
                    {formatearDinero(resultado.desagregadoAnual.funcional)}
                  </span>
                </Card>

                <Card className="s-card__cuerpo flex items-center justify-between gap-2">
                  <div>
                    <span className="s-t-strong text-foreground flex items-center gap-2">
                      <span className="s-dot s-dot--boxeo" aria-hidden="true" />
                      Total de Boxeo
                    </span>
                    <span className="s-t-sec text-muted-foreground">Clases presenciales</span>
                  </div>
                  <span className="s-t-metric-sm text-foreground" data-testid="total-actividad-boxeo">
                    <span data-testid="total-actividad-box" className="sr-only">Box</span>
                    {formatearDinero(resultado.desagregadoAnual.boxeo)}
                  </span>
                </Card>

                <Card className="s-card__cuerpo flex items-center justify-between gap-2">
                  <div>
                    <span className="s-t-strong text-foreground flex items-center gap-2">
                      <span className="s-dot s-dot--rutinas" aria-hidden="true" />
                      Total de Rutina online
                    </span>
                    <span className="s-t-sec text-muted-foreground">Asesoría y entrenamiento online</span>
                  </div>
                  <span className="s-t-metric-sm text-foreground" data-testid="total-actividad-rutinas">
                    <span data-testid="total-actividad-rutina" className="sr-only">Rutina</span>
                    {formatearDinero(resultado.desagregadoAnual.rutinas)}
                  </span>
                </Card>
              </div>
            </DialogBody>
            )}

            <DialogFooter>
              <StudioButton
                type="button"
                variant="outline"
                onClick={() => onAbiertoChange(false)}
                data-testid="btn-cerrar-modal-kpi-anual"
              >
                Cerrar
              </StudioButton>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
