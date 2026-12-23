"use client";

import * as React from "react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { EmptyState } from "@/components/ui/empty-state";
import { AlertTriangle, Check, CheckCircle, Timer } from "@/components/ui/icons";
import { PageHeader } from "@/components/ui/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ErrorSeccion } from "@/components/coach/error-seccion";
import { StudioButton, StudioTabs } from "@/components/coach/glass";
import { MontoOculto } from "@/components/coach/monto-oculto";
import { diasRelativosAr, esCobroPorVencer, FORMATO_MONTO, formatearMesAnioAr } from "@/lib/cobros-formato";
import { claveDia } from "@/lib/hora-gimnasio";
import {
  cobradoPorActividad,
  repartirPorActividad,
  totalDe,
  trimestreDe,
  type FilaActividad,
  type MontosPorEstado,
} from "@/lib/ingresos-vista";
import { MESES_CALENDARIO, type IngresosMensuales, type PagoMensualInput } from "@/lib/kpi-anual";
import type { KpisNegocio } from "@/lib/kpis-negocio";
import { esCobroVencido, type CobroItem } from "@/store/use-cobros-store";

/** Lo que Cobros ya lee además de los KPIs: cobrado por mes y actividad, y las cuotas impagas. */
export interface DetalleIngresos {
  /** null mientras no llegó. */
  ingresos: Pick<IngresosMensuales, "meses"> | null;
  pagosDeLaSesion?: ReadonlyArray<PagoMensualInput>;
  cuotas: ReadonlyArray<CobroItem>;
  fallo?: boolean;
  onReintentar?: () => void;
  esActivo?: (alumnoId: string) => boolean;
}

export interface IngresosPanelProps {
  kpis: KpisNegocio;
  detalle: DetalleIngresos;
  /** Mensaje legible cuando falló la carga de KPIs (GOZS-912); nunca el error crudo. */
  errorCarga?: string | null;
  onReintentar?: () => void;
  /** Selector «Cuotas / Ingresos». */
  vistas?: React.ReactNode;
  onRenovar?: (cuota: CobroItem) => void;
  onVerVencidas?: () => void;
  onRegistrarPago?: () => void;
  onPlanes?: () => void;
  /** Fecha de referencia (inyectable en pruebas); por defecto, ahora. */
  ahora?: Date;
}

type Estado = keyof MontosPorEstado;
const ESTADOS: readonly Estado[] = ["cobrado", "porCobrar", "vencido"];
const NOMBRE_ESTADO: Record<Estado, string> = { cobrado: "Cobrado", porCobrar: "Por cobrar", vencido: "Vencido" };
const ICONO_ESTADO: Record<Estado, typeof Check> = { cobrado: Check, porCobrar: Timer, vencido: AlertTriangle };
const NOMBRE_ACTIVIDAD = { FUNCIONAL: "Funcional", BOXEO: "Boxeo", RUTINAS: "Rutina online" } as const;
const VENCIDAS_A_LA_VISTA = 5;
/** Con menos lugar que esto, el porcentaje no entra dentro de su parte de la barra. */
const PARTE_CON_TEXTO = 7;

const PCT = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 });
const PCT_DETALLE = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 });
const parte = (n: number, total: number) => (total > 0 ? (n / total) * 100 : 0);
const pct = (n: number, total: number) => `${PCT.format(parte(n, total))} %`;
const pctDetalle = (n: number, total: number) => `${PCT_DETALLE.format(parte(n, total))} %`;
const dinero = (n: number) => `$${FORMATO_MONTO.format(Math.round(n))}`;
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;
const iniciales = (nombre: string) =>
  nombre
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p.charAt(0))
    .join("")
    .toUpperCase();

/** Barra de un total partida por estado; el nombre y el monto de cada parte van en la leyenda. */
function Reparto({ montos, alto = false, etiqueta }: { montos: MontosPorEstado; alto?: boolean; etiqueta: string }) {
  const total = totalDe(montos);
  return (
    <div role="img" aria-label={etiqueta} className={alto ? "s-reparto s-reparto--alto" : "s-reparto"}>
      {ESTADOS.filter((e) => montos[e] > 0).map((e) => {
        const conTexto = alto && parte(montos[e], total) >= PARTE_CON_TEXTO;
        return (
          <span
            key={e}
            data-estado={e}
            className={conTexto ? "s-reparto__parte s-t-num" : "s-reparto__parte s-reparto__parte--fina"}
            style={{ "--parte": montos[e] } as React.CSSProperties}
          >
            {conTexto ? pct(montos[e], total) : null}
          </span>
        );
      })}
    </div>
  );
}

interface FilaDetalle {
  testId: string;
  concepto: string;
  incluye: string;
  monto: number;
}

/** Tabla de «Detalle»: los mismos números de arriba, con su total. */
function TablaDetalle({
  titulo,
  filas,
  total,
  rotuloTotal,
  testIdTotal,
  monto,
}: {
  titulo: string;
  filas: FilaDetalle[];
  total: number;
  rotuloTotal: string;
  testIdTotal: string;
  monto: (n: number) => React.ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-2">
      <h3 className="s-t-strong text-foreground">{titulo}</h3>
      <Table embedded>
        <TableCaption className="sr-only">{`Ingresos ${titulo.toLowerCase()}`}</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Concepto</TableHead>
            <TableHead scope="col" className="s-num">
              Monto
            </TableHead>
            <TableHead scope="col" className="s-num">
              %
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {filas.map((f) => (
            <TableRow key={f.testId} data-testid={f.testId}>
              <TableCell role="rowheader">
                <span className="s-t-strong block text-foreground">{f.concepto}</span>
                <span className="s-t-sec block text-muted-foreground">{f.incluye}</span>
              </TableCell>
              <TableCell className="s-t-num text-right text-foreground">{monto(f.monto)}</TableCell>
              <TableCell className="s-t-num text-right text-muted-foreground whitespace-nowrap">
                {pctDetalle(f.monto, total)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow data-testid={testIdTotal}>
            <TableCell role="rowheader" className="s-t-strong text-foreground">
              {rotuloTotal}
            </TableCell>
            <TableCell className="s-t-num text-right text-foreground">{monto(total)}</TableCell>
            <TableCell className="s-t-num text-right text-foreground whitespace-nowrap">
              {pctDetalle(total, total)}
            </TableCell>
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  );
}

function CargandoFilas({ que }: { que: string }) {
  return (
    <div role="status" className="space-y-4 py-2">
      <span className="sr-only">Cargando {que}</span>
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} shape="text" style={{ width: `${90 - i * 20}%` }} />
      ))}
    </div>
  );
}

/**
 * Ingresos, vista de Cobros (`/studio/ingresos`): cuánto se cobró de lo facturado, en qué actividad y qué
 * cuotas están vencidas. Los totales son los KPIs de Inicio y de Cuotas; sin permiso financiero llegan en
 * NULL y se muestran como ***.
 */
export function IngresosPanel({
  kpis,
  detalle,
  errorCarga = null,
  onReintentar,
  vistas,
  onRenovar,
  onVerVencidas,
  onRegistrarPago,
  onPlanes,
  ahora,
}: IngresosPanelProps) {
  const [periodo, setPeriodo] = React.useState<"mes" | "trimestre">("mes");
  const fecha = React.useMemo(() => ahora ?? new Date(), [ahora]);
  const hoyIso = claveDia(fecha);
  const mes = MESES_CALENDARIO[Number(hoyIso.slice(5, 7)) - 1]!;
  const etiquetaMes = `${mes.nombre} ${hoyIso.slice(0, 4)}`;
  const trimestre = trimestreDe(hoyIso);
  const sinPermiso = kpis.cobrado === null && !errorCarga;
  const { ingresos, cuotas, pagosDeLaSesion, esActivo, fallo } = detalle;

  const delMes = React.useMemo(
    () => (ingresos ? cobradoPorActividad(ingresos, { desde: `${hoyIso.slice(0, 7)}-01`, hasta: hoyIso }, pagosDeLaSesion) : null),
    [ingresos, pagosDeLaSesion, hoyIso],
  );
  const delTrimestre = React.useMemo(
    () => (ingresos ? cobradoPorActividad(ingresos, trimestreDe(hoyIso).rango, pagosDeLaSesion) : null),
    [ingresos, pagosDeLaSesion, hoyIso],
  );
  const enTrimestre = periodo === "trimestre" && delTrimestre !== null;
  const cobrado = enTrimestre ? delTrimestre : delMes;

  // Lo impago es el estado de hoy en los dos períodos, como lo define `obtener_kpis_negocio`: el trimestre
  // solo cambia lo cobrado, con pagos reales de esos meses.
  const totales = React.useMemo<MontosPorEstado>(() => {
    const cobradoMes = kpis.cobrado ?? 0;
    return {
      cobrado: enTrimestre && delMes ? delTrimestre.total - delMes.total + cobradoMes : cobradoMes,
      porCobrar: kpis.porCobrar ?? 0,
      vencido: kpis.vencido ?? 0,
    };
  }, [kpis, enTrimestre, delTrimestre, delMes]);
  const facturado = totalDe(totales);
  const pendiente = totales.porCobrar + totales.vencido;

  const reparto = React.useMemo(
    () => (cobrado ? repartirPorActividad({ totales, cobrado: cobrado.porActividad, cuotas, hoyIso, esActivo }) : null),
    [cobrado, totales, cuotas, hoyIso, esActivo],
  );
  const vencidas = React.useMemo(
    () => cuotas.filter((c) => esCobroVencido(c, hoyIso)).sort((a, b) => a.fechaVencimiento.localeCompare(b.fechaVencimiento)),
    [cuotas, hoyIso],
  );
  const alumnosConVencida = new Set(vencidas.map((c) => c.alumnoId)).size;
  const totalVencidas = vencidas.reduce((n, c) => n + c.monto, 0);
  const porVencer = cuotas.filter((c) => esCobroPorVencer(c, hoyIso)).length;

  const monto = (n: number): React.ReactNode => (sinPermiso ? <MontoOculto /> : dinero(n));
  const notas: Record<Estado, string | null> = {
    cobrado: cobrado ? plural(cobrado.pagos, "pago", "pagos") : null,
    porCobrar: ingresos ? plural(porVencer, "cuota por vencer", "cuotas por vencer") : null,
    vencido: ingresos ? plural(alumnosConVencida, "alumno", "alumnos") : null,
  };

  // Por canal: con el reparto completo, lo facturado; si no, solo lo cobrado, que es lo que se sabe.
  const conEstados = reparto?.conEstados ?? false;
  const canal = (() => {
    const de = (online: boolean) =>
      reparto?.filas
        .filter((f) => f.actividad !== null && (f.actividad === "RUTINAS") === online)
        .reduce((n, f) => n + totalDe(f), 0) ?? 0;
    if (conEstados || enTrimestre) {
      const sinActividad = reparto?.filas.filter((f) => f.actividad === null).reduce((n, f) => n + totalDe(f), 0) ?? 0;
      return { presencial: de(false), online: de(true), sinActividad };
    }
    return { presencial: kpis.ingresos_presencial ?? 0, online: kpis.ingresos_online ?? 0, sinActividad: 0 };
  })();
  const totalCanales = canal.presencial + canal.online + canal.sinActividad;
  const totalActividades = reparto?.filas.reduce((n, f) => n + totalDe(f), 0) ?? 0;
  const mayor = Math.max(1, ...(reparto?.filas.map(totalDe) ?? []));
  const enPeriodo = enTrimestre ? trimestre.etiqueta : mes.nombre.toLowerCase();

  return (
    <section className="space-y-6" aria-labelledby="cobros-titulo" data-testid="ingresos-panel">
      <PageHeader
        title={<span id="cobros-titulo">Cobros</span>}
        description={`${formatearMesAnioAr(fecha)} · recibos internos, no fiscales.`}
        actions={
          <>
            {!sinPermiso && onPlanes ? (
              <StudioButton type="button" variant="outline" onClick={onPlanes}>
                Planes y precios
              </StudioButton>
            ) : null}
            {onRegistrarPago ? (
              <StudioButton type="button" onClick={onRegistrarPago}>
                Registrar pago
              </StudioButton>
            ) : null}
          </>
        }
      />

      {errorCarga ? (
        <ErrorSeccion
          titulo={errorCarga}
          detalle="Los montos se muestran en cero hasta que la carga funcione."
          onReintentar={onReintentar}
          data-testid="sankey-error-carga"
        />
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        {vistas}
        <StudioTabs<"mes" | "trimestre">
          data-testid="filter-periodo"
          aria-label="Período"
          size="sm"
          value={enTrimestre ? "trimestre" : "mes"}
          onChange={setPeriodo}
          options={[
            { value: "mes", label: etiquetaMes },
            { value: "trimestre", label: trimestre.etiqueta, disabled: delTrimestre === null },
          ]}
        />
      </div>

      <Card className="s-card__cuerpo" data-testid="sankey-metrics-strip">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <h2 className="s-t-body text-muted-foreground">Cobrado en {enPeriodo}</h2>
            <p className="flex flex-wrap items-baseline gap-x-3">
              <span className="s-t-metric-lg text-foreground" data-testid="sankey-kpi-cobrado">
                {monto(totales.cobrado)}
              </span>
              <span className="s-t-body text-muted-foreground">
                de <span data-testid="sankey-kpi-facturado">{monto(facturado)}</span> facturados
              </span>
            </p>
          </div>
          <div className="sm:text-right">
            <p className="s-t-metric text-foreground" data-testid="ingresos-tasa-cobro">
              {sinPermiso ? <MontoOculto /> : pct(totales.cobrado, facturado)}
            </p>
            <p className="s-t-sec text-muted-foreground">tasa de cobro</p>
          </div>
        </div>

        {!sinPermiso && facturado > 0 ? (
          <div className="mt-4">
            <Reparto
              alto
              montos={totales}
              etiqueta={ESTADOS.map((e) => `${NOMBRE_ESTADO[e]} ${dinero(totales[e])}, ${pct(totales[e], facturado)}`).join(". ")}
            />
          </div>
        ) : null}

        <ul className="m-0 mt-3 flex list-none flex-wrap gap-x-7 gap-y-2 p-0">
          {ESTADOS.map((e) => {
            const Icono = ICONO_ESTADO[e];
            return (
              <li key={e} className="flex flex-wrap items-center gap-2" data-testid={`ingresos-leyenda-${e}`}>
                <span className="s-reparto__marca" data-estado={e} aria-hidden="true" />
                <span className="s-t-strong inline-flex items-center gap-1 text-foreground">
                  <Icono className="s-ic s-ic-16" aria-hidden="true" />
                  {NOMBRE_ESTADO[e]}
                </span>
                <span className="s-t-num text-foreground">{monto(totales[e])}</span>
                {notas[e] && !sinPermiso ? <span className="s-t-sec text-muted-foreground">{notas[e]}</span> : null}
              </li>
            );
          })}
        </ul>
        <p className="sr-only">
          Pendiente en total: <span data-testid="sankey-kpi-pendiente">{monto(pendiente)}</span>
        </p>
      </Card>

      {sinPermiso ? (
        <Card className="s-card__cuerpo" data-testid="ingresos-sin-permiso">
          <p className="s-t-body text-muted-foreground">
            Tu usuario no tiene permiso para ver montos. Pedile acceso a quien administra el gimnasio.
          </p>
        </Card>
      ) : (
        <>
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <Card className="s-card__cuerpo min-w-0" data-testid="ingresos-por-actividad">
              <div className="flex flex-wrap items-baseline gap-x-3">
                <h2 className="s-t-bs text-foreground">Por actividad</h2>
                {reparto ? (
                  <span className="s-t-sec text-muted-foreground">
                    {conEstados ? "facturado y cuánto falta cobrar" : "solo lo cobrado"}
                  </span>
                ) : null}
              </div>
              {fallo && !reparto ? (
                <ErrorSeccion
                  className="mt-3"
                  titulo="No pudimos cargar el reparto por actividad."
                  onReintentar={detalle.onReintentar}
                  data-testid="ingresos-detalle-error"
                  testIdReintentar="btn-reintentar-ingresos-detalle"
                />
              ) : !reparto ? (
                <CargandoFilas que="el reparto por actividad" />
              ) : reparto.filas.length === 0 ? (
                <EmptyState bordered={false} size="compact" title="Sin movimientos en este período" />
              ) : (
                <>
                  <ul className="m-0 mt-2 list-none divide-y divide-border p-0">
                    {reparto.filas.map((f) => (
                      <FilaPorActividad key={f.actividad ?? "resto"} fila={f} mayor={mayor} total={totalActividades} conEstados={conEstados} />
                    ))}
                  </ul>
                  {conEstados ? (
                    <div className="flex flex-wrap gap-x-5 gap-y-1 border-t border-border pt-3 s-t-sec text-muted-foreground" aria-hidden="true">
                      {ESTADOS.map((e) => (
                        <span key={e} className="inline-flex items-center gap-1.5">
                          <span className="s-reparto__marca" data-estado={e} />
                          {NOMBRE_ESTADO[e]}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="border-t border-border pt-3 s-t-sec text-muted-foreground" data-testid="ingresos-sin-cruce">
                      Lo pendiente no se puede repartir por actividad: las cuotas cargadas no suman lo mismo que el total.
                    </p>
                  )}
                </>
              )}
            </Card>

            <Card className="s-card__cuerpo min-w-0" data-testid="ingresos-vencidas">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <h2 className="s-t-bs text-foreground">Cuotas vencidas</h2>
                  {ingresos && vencidas.length > 0 ? (
                    <span className="s-t-sec text-muted-foreground">{plural(alumnosConVencida, "alumno", "alumnos")}</span>
                  ) : null}
                </div>
                {/* Si las cuotas cargadas no suman lo mismo que el total de arriba, no se muestran dos cifras. */}
                {totalVencidas > 0 && Math.abs(totalVencidas - totales.vencido) <= 1 ? (
                  <Chip variant="error" icon={<AlertTriangle className="s-ic s-ic-16" aria-hidden="true" />}>
                    {dinero(totalVencidas)}
                  </Chip>
                ) : null}
              </div>
              {fallo && !ingresos ? (
                <ErrorSeccion className="mt-3" titulo="No pudimos cargar las cuotas vencidas." onReintentar={detalle.onReintentar} />
              ) : !ingresos ? (
                <CargandoFilas que="las cuotas vencidas" />
              ) : vencidas.length === 0 ? (
                <EmptyState
                  bordered={false}
                  size="compact"
                  icon={<CheckCircle className="s-ic s-ic-24" aria-hidden="true" />}
                  title="No hay cuotas vencidas"
                />
              ) : (
                <>
                  <ul className="m-0 mt-2 list-none divide-y divide-border p-0">
                    {vencidas.slice(0, VENCIDAS_A_LA_VISTA).map((c) => (
                      <li key={c.id} className="flex items-center gap-3 py-2.5" data-testid="ingresos-vencida">
                        <Avatar size="md" className="shrink-0" aria-hidden="true">
                          <AvatarFallback>{iniciales(c.alumnoNombre)}</AvatarFallback>
                        </Avatar>
                        <span className="min-w-0 flex-1">
                          <span className="s-t-strong block truncate text-foreground">{c.alumnoNombre}</span>
                          <span className="s-t-sec block text-muted-foreground">
                            {c.servicioNombre} · {diasRelativosAr(c.fechaVencimiento, hoyIso)}
                          </span>
                        </span>
                        <span className="s-t-num text-foreground">{dinero(c.monto)}</span>
                        {onRenovar ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => onRenovar(c)}
                            aria-label={`Renovar cuota de ${c.alumnoNombre}`}
                          >
                            Renovar
                          </Button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                  {onVerVencidas ? (
                    <div className="border-t border-border pt-3">
                      <StudioButton type="button" variant="link" size="sm" onClick={onVerVencidas}>
                        {vencidas.length > VENCIDAS_A_LA_VISTA ? `Ver las ${vencidas.length} en Cuotas` : "Ver en Cuotas"}
                      </StudioButton>
                    </div>
                  ) : null}
                </>
              )}
            </Card>
          </div>

          <Card className="s-card__cuerpo" data-testid="ingresos-detalle">
            <div className="flex flex-wrap items-baseline gap-x-3">
              <h2 className="s-t-bs text-foreground">Detalle</h2>
              <span className="s-t-sec text-muted-foreground">los mismos números, en tabla</span>
            </div>
            <div className="mt-4 grid gap-6 lg:grid-cols-2">
              <TablaDetalle
                titulo="Por canal"
                monto={monto}
                total={totalCanales}
                rotuloTotal={conEstados ? "Total facturado" : "Total cobrado"}
                testIdTotal="ingresos-total-canal"
                filas={[
                  { testId: "sankey-row-presencial", concepto: "Presencial", incluye: "Funcional y Boxeo, en sede", monto: canal.presencial },
                  { testId: "sankey-row-online", concepto: "Online", incluye: "Rutinas y asesoría remota", monto: canal.online },
                  ...(canal.sinActividad > 0
                    ? [{ testId: "ingresos-row-sin-actividad", concepto: "Sin actividad", incluye: "Montos sin actividad identificada", monto: canal.sinActividad }]
                    : []),
                ]}
              />
              <TablaDetalle
                titulo="Por estado"
                monto={monto}
                total={facturado}
                rotuloTotal="Total facturado"
                testIdTotal="sankey-row-facturado"
                filas={[
                  {
                    testId: "sankey-row-cobrado",
                    concepto: "Cobrado",
                    incluye: enTrimestre ? "Pagos confirmados en el trimestre" : "Pagos confirmados en el mes",
                    monto: totales.cobrado,
                  },
                  { testId: "sankey-row-por-cobrar", concepto: "Por cobrar", incluye: "Cuotas que todavía no vencieron", monto: totales.porCobrar },
                  { testId: "sankey-row-vencido", concepto: "Vencido", incluye: "Cuotas con fecha pasada", monto: totales.vencido },
                ]}
              />
            </div>
          </Card>
        </>
      )}
    </section>
  );
}

function FilaPorActividad({ fila, mayor, total, conEstados }: { fila: FilaActividad; mayor: number; total: number; conEstados: boolean }) {
  const suma = totalDe(fila);
  const nombre = fila.actividad ? NOMBRE_ACTIVIDAD[fila.actividad] : "Sin actividad";
  const etiqueta = conEstados
    ? `${nombre}: ${dinero(suma)} facturados. ${ESTADOS.map((e) => `${NOMBRE_ESTADO[e]} ${dinero(fila[e])}`).join(". ")}`
    : `${nombre}: ${dinero(suma)} cobrados`;
  return (
    <li className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:gap-4" data-testid={`ingresos-actividad-${(fila.actividad ?? "resto").toLowerCase()}`}>
      <span className="shrink-0 sm:w-40">
        <span className="s-t-strong block text-foreground">{nombre}</span>
        <span className="s-t-sec block text-muted-foreground">
          {pct(suma, total)} de lo {conEstados ? "facturado" : "cobrado"}
        </span>
      </span>
      <span className="flex min-w-0 flex-1 items-center gap-3">
        <span className="block min-w-0 flex-1">
          <span className="block" style={{ width: `${(suma / mayor) * 100}%` }}>
            <Reparto montos={fila} etiqueta={etiqueta} />
          </span>
        </span>
        <span className="s-t-num shrink-0 text-foreground sm:w-24 sm:text-right">{dinero(suma)}</span>
      </span>
    </li>
  );
}
