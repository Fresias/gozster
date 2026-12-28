import * as React from "react";
import type { ColumnDef } from "@/components/ui/data-table";
import { AlertTriangle, Check, CreditCard, Receipt, Timer } from "@/components/ui/icons";
import { CuotaBadge } from "@/components/coach/cuota-badge";
import { StudioRowActions } from "@/components/coach/glass";
import { estadoDeCobro } from "@/lib/estado-cuota";
import { diasRelativosAr, fechaCorta } from "@/lib/fechas-ar";
import { formatearPorcentaje } from "@/lib/formato";
import { esCobroVencido, vencimientoVisible, type CobroItem } from "@/store/use-cobros-store";

export interface OpcionesColumnasCobros {
  hoyIso: string;
  /** Contrato con un registro de pago en curso: su acción queda deshabilitada. */
  accionEnCurso: string | null;
  menuInicialAbierto?: boolean;
  formatearDinero: (monto: number) => string;
  /** GOZS-1768: sin esta acción (coach con finanzas en solo lectura) la fila no ofrece cobrar. */
  onRegistrarPago?: (cobro: CobroItem, disparador?: HTMLElement | null) => void;
  onVerComprobante: (cobroId: string) => void;
  onVerHistorial: (alumnoId: string) => void;
  /** GOZS-1768: asignar plan crea suscripción y cobro; sin esta acción no se ofrece. */
  onAsignarPlan?: (cobro: CobroItem) => void;
}

/** Columnas del objetivo Cobros.html: Alumno · Plan · Vence · Monto · Estado · Último pago · acciones. */
export function columnasCobros({
  hoyIso,
  accionEnCurso,
  menuInicialAbierto,
  formatearDinero,
  onRegistrarPago,
  onVerComprobante,
  onVerHistorial,
  onAsignarPlan,
}: OpcionesColumnasCobros): ColumnDef<CobroItem>[] {
  return [
    {
      id: "alumno",
      accessorKey: "alumnoNombre",
      header: "Alumno",
      sortable: true,
      mobile: "title",
      cell: ({ row }) => (
        <div className="min-w-0">
          <span className="block truncate s-t-strong text-foreground">{row.alumnoNombre}</span>
          <span className="block truncate s-t-sec text-muted-foreground">{row.alumnoEmail}</span>
        </div>
      ),
    },
    {
      id: "servicio",
      accessorKey: "servicioNombre",
      header: "Plan",
      sortable: true,
      mobile: "meta",
      cell: ({ row }) => {
        // P08: el descuento va junto al plan ("Pase libre −20%") y el monto final en una línea
        const pctDescuento =
          row.montoLista && row.montoLista > row.monto
            ? Math.round(((row.montoLista - row.monto) / row.montoLista) * 100)
            : 0;
        const nota = row.ultimoPago?.notas || row.notaDescuento;
        return (
          <span className="s-t-body text-foreground" title={nota ? `Nota: ${nota}` : undefined}>
            {row.servicioNombre}
            {pctDescuento > 0 && <span className="text-muted-foreground tabular-nums"> −{formatearPorcentaje(pctDescuento, 0)}</span>}
            {nota && (
              <span className="sr-only" data-testid="cobro-nota-texto">
                Nota: {nota}
              </span>
            )}
          </span>
        );
      },
    },
    {
      id: "vencimiento",
      accessorKey: "fechaVencimiento",
      header: "Vence",
      sortable: true,
      mobile: "meta",
      cell: ({ row }) => (
        <div title={`Día ${row.diaVencimiento} anclado`}>
          <span className="block s-t-num text-foreground">{fechaCorta(vencimientoVisible(row))}</span>
          <span className="block s-t-sec text-muted-foreground">{diasRelativosAr(vencimientoVisible(row), hoyIso)}</span>
        </div>
      ),
    },
    {
      id: "monto",
      accessorKey: "monto",
      header: "Monto",
      sortable: true,
      mobile: "meta",
      className: "text-right",
      headerClassName: "text-right",
      cell: ({ row }) => (
        <span className="s-t-num text-foreground" data-testid="cobro-monto">
          {formatearDinero(row.monto)}
        </span>
      ),
    },
    {
      id: "estado",
      accessorKey: "estado",
      header: "Estado",
      sortable: true,
      mobile: "meta",
      cell: ({ row }) => {
        const esPagado = row.estado === "PAGADO";
        const esVencido = esCobroVencido(row, hoyIso);
        return (
          <CuotaBadge
            estado={estadoDeCobro(esPagado, esVencido)}
            icon={
              esPagado ? (
                <Check className="s-ic s-ic-16" />
              ) : esVencido ? (
                <AlertTriangle className="s-ic s-ic-16" />
              ) : (
                <Timer className="s-ic s-ic-16" />
              )
            }
            data-testid="estado-cobro-badge"
          />
        );
      },
    },
    {
      id: "ultimoPago",
      header: "Último pago",
      mobile: "meta",
      cell: ({ row }) =>
        row.ultimoPago ? (
          <span className="s-t-body text-foreground">
            {row.ultimoPago.medioPago === "TRANSFERENCIA" ? "Transferencia" : "Efectivo"} ·{" "}
            {fechaCorta(row.ultimoPago.fechaPago)}
          </span>
        ) : (
          <span className="s-t-body text-subtle-foreground">{row.estado === "PAGADO" ? "Sin detalle" : "Sin pagos"}</span>
        ),
    },
    {
      id: "acciones",
      header: <span className="sr-only">Acciones</span>,
      mobile: "action",
      className: "text-right",
      headerClassName: "text-right",
      cell: ({ row }) => {
        const esPagado = row.estado === "PAGADO";
        // GOZS-1696: con la cuota vencida la acción directa es «Renovar» (mismo modal, alumno cargado).
        const esVencido = !esPagado && esCobroVencido(row, hoyIso);
        return (
          <div
            className="flex items-center justify-end gap-2"
            data-contratacion-id={row.contratacionId}
            id={`cobro-row-${row.contratacionId}`}
            tabIndex={-1}
          >
            <StudioRowActions
              nombres
              aria-label={`Acciones para ${row.alumnoNombre}`}
              etiquetaMenu={`Más acciones para ${row.alumnoNombre}`}
              menuTestId="cobro-acciones-menu-btn"
              menuAbierto={menuInicialAbierto}
              acciones={[
                ...(esPagado
                  ? [{
                      id: "recibo",
                      etiqueta: "Ver recibo",
                      icono: <Receipt aria-hidden="true" />,
                      onSelect: () => onVerComprobante(row.id),
                      "aria-label": "Ver comprobante",
                      "data-testid": "ver-recibo-btn",
                    }]
                  : onRegistrarPago
                  ? [{
                      id: "pago",
                      etiqueta: esVencido ? "Renovar" : "Registrar pago",
                      icono: <CreditCard aria-hidden="true" />,
                      principal: esVencido,
                      deshabilitada: accionEnCurso === row.contratacionId,
                      onSelect: (e?: React.MouseEvent<HTMLElement>) => onRegistrarPago(row, e?.currentTarget),
                      "aria-label": esVencido ? `Renovar cuota de ${row.alumnoNombre}` : undefined,
                      "data-accion": esVencido ? "renovar" : "registrar",
                      "data-testid": "registrar-pago-btn",
                    }]
                  : []),
              ]}
              menu={[
                ...(esPagado
                  ? [{
                      id: "comprobante",
                      etiqueta: "Ver comprobante",
                      onSelect: () => onVerComprobante(row.id),
                      "aria-label": "Ver comprobante",
                      "data-testid": "menu-item-ver-comprobante",
                    }]
                  : onRegistrarPago
                  ? [{
                      id: "registrar",
                      etiqueta: "Registrar pago",
                      deshabilitada: accionEnCurso === row.contratacionId,
                      onSelect: (e?: React.MouseEvent<HTMLElement>) => onRegistrarPago(row, e?.currentTarget),
                      "data-testid": "menu-item-registrar-pago",
                    }]
                  : []),
                {
                  id: "historial",
                  etiqueta: "Historial de cobros",
                  onSelect: () => onVerHistorial(row.alumnoId),
                  "data-testid": "ver-historial-btn",
                },
                ...(onAsignarPlan
                  ? [{
                      id: "plan",
                      etiqueta: "Cambiar o asignar plan",
                      onSelect: () => onAsignarPlan(row),
                      "data-testid": "btn-cambiar-plan-cobros",
                    }]
                  : []),
              ]}
            />
          </div>
        );
      },
    },
  ];
}
