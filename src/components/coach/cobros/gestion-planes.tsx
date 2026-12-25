import * as React from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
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
import { AlertTriangle, FileText, Pencil, Plus, Trash2 } from "@/components/ui/icons";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EliminarPlanDialog } from "@/components/coach/cobros/eliminar-plan-dialog";
import { PlanFormDialog } from "@/components/coach/cobros/plan-form-dialog";
import { useEliminarPlan } from "@/components/coach/cobros/use-eliminar-plan";
import { useFormularioPlan } from "@/components/coach/cobros/use-formulario-plan";
import { usePreciosProgramados } from "@/components/coach/cobros/use-precios-programados";
import { ConfirmacionStudio } from "@/components/coach/confirmaciones";
import { StudioButton } from "@/components/coach/glass";
import { fechaCorta } from "@/lib/fechas-ar";
import type { PlanMembresiaConVigencia } from "@/lib/planes";
import { AVISO_VIGENCIA_FUTURA, formatearActividadPlan, formatearDuracionPlan } from "@/lib/planes-formato";

export interface GestionPlanesProps {
  abierto: boolean;
  onAbiertoChange: (abierto: boolean) => void;
  /** Planes activos del catálogo. */
  planes: PlanMembresiaConVigencia[];
  hoyIso: string;
  formatearDinero: (monto: number) => string;
}

/** «Planes y precios»: el catálogo y, desde ahí, crear, modificar o eliminar un plan. */
export function GestionPlanes({
  abierto,
  onAbiertoChange,
  planes,
  hoyIso,
  formatearDinero,
}: GestionPlanesProps): React.JSX.Element {
  const formulario = useFormularioPlan(hoyIso);
  const eliminacion = useEliminarPlan();
  const precios = usePreciosProgramados(abierto, planes, hoyIso);

  return (
    <>
      <Dialog open={abierto} onOpenChange={onAbiertoChange}>
        <DialogContent
          forceMount
          layout="sections"
          size="xl"
          fullOnMobile
          aria-labelledby="gestion-planes-titulo"
          data-testid="gestion-planes-dialog"
        >
          <DialogHeader>
            <DialogTitle id="gestion-planes-titulo">Planes de membresía y precios</DialogTitle>
            <DialogDescription className="s-t-sec">
              Configuración de aranceles por actividad (Funcional, Boxeo, Rutinas) y períodos (Mensual, Trimestral, Semestral, Anual).
            </DialogDescription>
          </DialogHeader>

          <DialogBody className="space-y-4">
            <div className="flex justify-end">
              <StudioButton type="button" onClick={formulario.abrirCrear} data-testid="btn-crear-plan">
                <Plus className="s-ic s-ic-16" />
                Crear plan
              </StudioButton>
            </div>

            {/* Aviso regla vigencia futura */}
            <Alert
              variant="warning"
              role="note"
              icon={<AlertTriangle className="s-ic s-ic-16" />}
              data-testid="aviso-vigencia-futura-banner"
            >
              <p className="s-aviso__titulo">Regla de vigencia futura</p>
              <p className="s-aviso__desc">{AVISO_VIGENCIA_FUTURA}</p>
            </Alert>

            {/* Tabla de planes (si aun así no entra, se desplaza: nunca se recorta) */}
            <Card className="overflow-x-auto">
              <Table compact stacked embedded data-testid="planes-table">
                <TableHeader>
                  <TableRow>
                    <TableHead>Plan</TableHead>
                    <TableHead>Actividad</TableHead>
                    <TableHead>Duración</TableHead>
                    <TableHead>Límite</TableHead>
                    <TableHead>Precio vigente</TableHead>
                    <TableHead>Vigencia</TableHead>
                    <TableHead className="text-right">Acción</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {planes.map((p) => (
                    <TableRow key={p.id} data-testid={`plan-row-${p.id}`}>
                      <TableCell className="s-tabla__principal">
                        <div className="s-t-strong text-foreground">{p.nombre}</div>
                        {p.notas && (
                          <div className="s-t-sec text-muted-foreground flex items-center gap-1">
                            <FileText className="s-ic s-ic-16 shrink-0" />
                            <span>{p.notas}</span>
                          </div>
                        )}
                      </TableCell>
                      <TableCell data-rot="Actividad">
                        <Badge variant="neutral">{formatearActividadPlan(p.actividad_tipo)}</Badge>
                      </TableCell>
                      <TableCell data-rot="Duración">
                        <Badge variant="outline">{formatearDuracionPlan(p.duracion_meses)}</Badge>
                      </TableCell>
                      <TableCell data-rot="Límite" className="s-t-body text-muted-foreground">
                        {p.limite_semanal ? `${p.limite_semanal}x/sem` : "Pase libre"}
                      </TableCell>
                      <TableCell data-rot="Precio vigente" className="s-t-num text-foreground">
                        {formatearDinero(p.precio)}
                      </TableCell>
                      <TableCell data-rot="Vigencia" className="s-t-body text-muted-foreground">
                        {p.vigente_desde ? `Desde ${fechaCorta(p.vigente_desde)}` : "Actual"}
                        {precios.programados
                          .filter((pr) => pr.plan_membresia_id === p.id)
                          .map((pr) => (
                            <div
                              key={pr.vigente_desde}
                              className="mt-1 flex flex-wrap items-center gap-2"
                              data-testid={`precio-programado-${p.id}`}
                            >
                              {/* Recién programado, la fila ya muestra ese precio y su fecha: alcanza con el botón. */}
                              {p.vigente_desde !== pr.vigente_desde && (
                                <span>
                                  Cambia a {formatearDinero(pr.precio)} el {fechaCorta(pr.vigente_desde)}
                                </span>
                              )}
                              <StudioButton
                                plano
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => precios.abrir(p, pr)}
                                aria-label={`Cancelar el cambio de precio de ${p.nombre} del ${fechaCorta(pr.vigente_desde)}`}
                                data-testid={`btn-cancelar-precio-${p.id}`}
                              >
                                Cancelar cambio
                              </StudioButton>
                            </div>
                          ))}
                      </TableCell>
                      {/* Acciones con ícono (mismas variantes de botón): con nombres o vigencias largas la tabla
                          no entraba en el diálogo y «Eliminar» quedaba fuera de la tarjeta. */}
                      <TableCell className="s-tabla__accion w-px whitespace-nowrap text-right">
                        <div className="flex items-center justify-end gap-2">
                          <StudioButton
                            plano
                            type="button"
                            size="sm"
                            variant="outline"
                            className="px-2"
                            onClick={() => formulario.abrirEditar(p)}
                            aria-label={`Modificar ${p.nombre}`}
                            title="Modificar"
                            data-testid={`btn-editar-plan-${p.id}`}
                          >
                            <Pencil className="s-ic s-ic-16" aria-hidden="true" />
                          </StudioButton>
                          <StudioButton
                            plano
                            type="button"
                            size="sm"
                            variant="destructive-soft"
                            className="px-2"
                            onClick={() => eliminacion.abrir(p)}
                            aria-label={`Eliminar ${p.nombre}`}
                            title="Eliminar"
                            data-testid={`btn-eliminar-plan-${p.id}`}
                          >
                            <Trash2 className="s-ic s-ic-16" aria-hidden="true" />
                          </StudioButton>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </DialogBody>

          <DialogFooter>
            <StudioButton type="button" variant="outline" onClick={() => onAbiertoChange(false)}>
              Cerrar
            </StudioButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <PlanFormDialog formulario={formulario} hoyIso={hoyIso} />
      <EliminarPlanDialog eliminacion={eliminacion} />
      <ConfirmacionStudio
        open={precios.confirmando}
        onOpenChange={(sigueAbierto) => !sigueAbierto && precios.cerrar()}
        forceMount
        title={
          precios.elegido
            ? `¿Cancelar el cambio de precio de «${precios.elegido.plan.nombre}»?`
            : "¿Cancelar el cambio de precio?"
        }
        titleId="cancelar-precio-titulo"
        description={
          precios.elegido
            ? `El plan no pasa a ${formatearDinero(precios.elegido.precio.precio)} el ${fechaCorta(precios.elegido.precio.vigente_desde)} y nadie cambia de arancel. Sigue con el precio de hoy.`
            : undefined
        }
        confirmLabel="Cancelar el cambio"
        busyLabel="Cancelando…"
        cancelLabel="Volver"
        destructive
        busy={precios.cancelando}
        error={precios.error}
        onConfirm={() => void precios.confirmar()}
        testIds={{
          cancel: "btn-volver-cancelar-precio",
          confirm: "btn-confirmar-cancelar-precio",
          error: "alerta-error-cancelar-precio",
        }}
        data-testid="dialog-cancelar-precio"
      />
    </>
  );
}
