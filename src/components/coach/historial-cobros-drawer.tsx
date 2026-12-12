"use client";

import * as React from "react";
import type { CobroItem } from "@/store/use-cobros-store";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { EmptyState } from "@/components/ui/empty-state";
import { AlertTriangle, Check, CreditCard, Receipt, Tag, Timer } from "@/components/ui/icons";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { StatusBadge } from "@/components/ui/status-badge";
import { Timeline, TimelineItem } from "@/components/ui/timeline";
import { StudioKpi } from "@/components/coach/glass";

export interface HistorialCobrosDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  alumnoId: string | null;
  cobros: CobroItem[];
  onAbrirComprobante: (contratacionId: string) => void;
  onRegistrarPago?: (cobro: CobroItem) => void;
}

export function HistorialCobrosDrawer({
  isOpen,
  onClose,
  alumnoId,
  cobros,
  onAbrirComprobante,
  onRegistrarPago,
}: HistorialCobrosDrawerProps) {
  const studentCobros = React.useMemo(() => {
    if (!alumnoId) return [];
    return cobros
      .filter((c) => c.alumnoId === alumnoId)
      .sort((a, b) => b.fechaVencimiento.localeCompare(a.fechaVencimiento));
  }, [cobros, alumnoId]);

  if (!alumnoId) return null;

  const currentAlumno = studentCobros[0];
  const alumnoNombre = currentAlumno?.alumnoNombre ?? "Alumno";
  const alumnoEmail = currentAlumno?.alumnoEmail ?? "";
  const alumnoTelefono = currentAlumno?.alumnoTelefono ?? null;

  const formatearDinero = (monto: number) =>
    `$${monto.toLocaleString("es-AR")}`;

  const formatearFecha = (fechaStr: string) => {
    if (!fechaStr) return "—";
    const parte = fechaStr.includes("T") ? fechaStr.split("T")[0]! : fechaStr;
    const [anio, mes, dia] = parte.split("-");
    if (!anio || !mes || !dia) return fechaStr;
    return `${dia}/${mes}/${anio}`;
  };

  const totalCobrado = studentCobros.reduce((acc, c) => {
    if (c.estado === "PAGADO" && c.ultimoPago) {
      return acc + c.ultimoPago.monto;
    }
    return acc;
  }, 0);

  return (
    <Sheet open={isOpen} onOpenChange={(abierto) => !abierto && onClose()}>
      <SheetContent
        side="right"
        wide
        aria-labelledby="historial-cobros-drawer-title"
        data-testid="historial-cobros-drawer"
        closeLabel="Cerrar historial"
        closeTestId="cerrar-historial-drawer"
      >
        {/* Cabecera del panel */}
        <SheetHeader>
          <div className="flex items-center gap-2 min-w-0">
            <CreditCard className="s-ic s-ic-24 text-muted-foreground shrink-0" />
            <SheetTitle id="historial-cobros-drawer-title" className="truncate">
              Historial de Cobros y Pagos
            </SheetTitle>
          </div>
          <p className="s-t-strong text-foreground">{alumnoNombre}</p>
          <p className="s-t-sec text-muted-foreground flex items-center gap-x-3 gap-y-1 flex-wrap">
            <span>{alumnoEmail}</span>
            {alumnoTelefono && <span>{alumnoTelefono}</span>}
          </p>
        </SheetHeader>

        {/* Resumen rápido de métricas del alumno */}
        <div className="grid grid-cols-2 gap-3 mb-4">
          <StudioKpi compact label="Cuotas registradas" value={studentCobros.length} />
          <StudioKpi compact label="Total abonado histórico" value={formatearDinero(totalCobrado)} />
        </div>

        {/* Listado cronológico de cuotas y recibos (K27 Timeline) */}
        {studentCobros.length === 0 ? (
          <div data-testid="historial-cobros-lista">
            <EmptyState
              bordered={false}
              size="compact"
              title="No hay cobros ni pagos registrados para este alumno."
            />
          </div>
        ) : (
          <Timeline data-testid="historial-cobros-lista">
            {studentCobros.map((item) => {
              const esPagado = item.estado === "PAGADO";
              const esVencido = item.estado === "VENCIDO";

              const montoEfectivo = item.ultimoPago?.monto ?? item.monto;
              const precioLista =
                item.montoLista ?? item.ultimoPago?.montoLista ?? item.monto;
              const montoDescuento =
                item.descuento ??
                item.ultimoPago?.descuento ??
                (precioLista > montoEfectivo ? precioLista - montoEfectivo : 0);
              const tieneDescuento =
                montoDescuento > 0 ||
                Boolean(item.notaDescuento) ||
                (precioLista > montoEfectivo);

              const notaDescuento =
                item.notaDescuento ||
                (tieneDescuento && item.ultimoPago?.notas?.toLowerCase().includes("descuento")
                  ? item.ultimoPago?.notas
                  : undefined);

              return (
                <TimelineItem
                  key={item.id}
                  title={item.servicioNombre}
                  when={`Vence ${formatearFecha(item.fechaVencimiento)} · Día ${item.diaVencimiento}`}
                  dateTime={item.fechaVencimiento}
                  tone={esPagado ? "success" : esVencido ? "error" : "warning"}
                  toneLabel={esPagado ? "Pagado:" : esVencido ? "Vencido:" : "Pendiente:"}
                  icon={
                    esPagado ? (
                      <Check className="s-ic s-ic-16" />
                    ) : esVencido ? (
                      <AlertTriangle className="s-ic s-ic-16" />
                    ) : (
                      <Timer className="s-ic s-ic-16" />
                    )
                  }
                >
                  <Card
                    data-testid="historial-cobro-card"
                    className="s-card__cuerpo space-y-3 mt-2"
                  >
                    {/* Fila 1: Actividad y Estado */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <Chip variant="neutral">
                          {item.actividad ? `Actividad: ${item.actividad}` : "Combinado / General"}
                        </Chip>
                        <span className="s-t-sec text-subtle-foreground">
                          Día {item.diaVencimiento}
                        </span>
                      </div>

                      <StatusBadge
                        size="sm"
                        className="shrink-0"
                        variant={esPagado ? "success" : esVencido ? "destructive" : "warning"}
                        icon={
                          esPagado ? (
                            <Check className="s-ic s-ic-16" />
                          ) : esVencido ? (
                            <AlertTriangle className="s-ic s-ic-16" />
                          ) : (
                            <Timer className="s-ic s-ic-16" />
                          )
                        }
                      >
                        {esPagado ? "Pagado" : esVencido ? "Vencido" : "Pendiente"}
                      </StatusBadge>
                    </div>

                    {/* Fila 2: Fechas y Cronología */}
                    <dl className="grid grid-cols-2 gap-2 border-t border-border pt-3">
                      <div>
                        <dt className="s-t-sec text-muted-foreground">Vencimiento:</dt>
                        <dd className="s-t-num text-foreground">
                          {formatearFecha(item.fechaVencimiento)}
                        </dd>
                      </div>

                      {item.ultimoPago ? (
                        <div>
                          <dt className="s-t-sec text-muted-foreground">Fecha de pago:</dt>
                          <dd className="s-t-num text-foreground">
                            {formatearFecha(item.ultimoPago.fechaPago)} ({item.ultimoPago.medioPago})
                          </dd>
                        </div>
                      ) : (
                        <div>
                          <dt className="s-t-sec text-muted-foreground">Fecha de pago:</dt>
                          <dd className="s-t-body text-subtle-foreground">Sin pago registrado</dd>
                        </div>
                      )}
                    </dl>

                    {/* Fila 3: Montos y descuento */}
                    <div className="s-bloque flex items-center justify-between gap-2">
                      <div>
                        <span className="s-t-sec text-muted-foreground block">
                          Monto cobrado
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="s-t-num-lg text-foreground">
                            {formatearDinero(montoEfectivo)}
                          </span>
                          {tieneDescuento && precioLista > montoEfectivo && (
                            <span className="s-t-sec s-tachado text-subtle-foreground tabular-nums">
                              {formatearDinero(precioLista)}
                            </span>
                          )}
                        </div>
                      </div>

                      {tieneDescuento && (
                        <div className="flex flex-col items-end gap-1 min-w-0">
                          <Chip
                            variant="outline"
                            icon={<Tag className="s-ic s-ic-16" />}
                            data-testid="descuento-n-badge"
                            title={notaDescuento || "Descuento aplicado"}
                            aria-label={`Descuento aplicado: ${formatearDinero(montoDescuento)}`}
                            className="tabular-nums"
                          >
                            -{formatearDinero(montoDescuento)}
                          </Chip>
                          {notaDescuento && (
                            <span
                              className="s-t-sec text-muted-foreground truncate max-w-full"
                              title={notaDescuento}
                            >
                              {notaDescuento}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Fila 4: Comprobante y Acciones */}
                    {esPagado ? (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="s-t-sec text-muted-foreground">
                          Recibo:{" "}
                          <strong className="s-t-code text-foreground">
                            REC-{item.ultimoPago?.id.slice(-6).toUpperCase() || "OK"}
                          </strong>
                        </span>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => onAbrirComprobante(item.contratacionId)}
                          data-testid="ver-recibo-historial-btn"
                        >
                          <Receipt className="s-ic s-ic-16" />
                          Ver recibo
                        </Button>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="s-t-sec text-subtle-foreground">
                          Sin recibo emitido (pendiente)
                        </span>
                        {onRegistrarPago && (
                          <Button
                            type="button"
                            variant="default"
                            size="sm"
                            onClick={() => onRegistrarPago(item)}
                            data-testid="btn-cobrar-historial"
                          >
                            Cobrar cuota
                          </Button>
                        )}
                      </div>
                    )}
                  </Card>
                </TimelineItem>
              );
            })}
          </Timeline>
        )}
      </SheetContent>
    </Sheet>
  );
}
