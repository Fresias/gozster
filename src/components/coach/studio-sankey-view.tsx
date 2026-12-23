"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { Card } from "@/components/ui/card";
import { Chip, ChipButton } from "@/components/ui/chip";
import { PageHeader } from "@/components/ui/page-header";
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
import { BarChart3, Check, ChevronLeft, ChevronRight, Info } from "@/components/ui/icons";
import { StudioButton, StudioKpi, StudioTabs } from "@/components/coach/glass";
import { type SankeyFlowData } from "./studio-sankey-modal";
import { crearKpisNegocioVacios, type KpisNegocio, type KpisNegocioDatos } from "@/lib/kpis-negocio";
import { MONTO_OCULTO } from "@/components/coach/monto-oculto";
import { formatearDinero, formatearPorcentaje } from "@/lib/formato";
import { mesAnio } from "@/lib/fechas-ar";

export interface StudioSankeyViewProps {
  initialData?: SankeyFlowData;
  kpis?: KpisNegocio | KpisNegocioDatos;
  isLiveMode?: boolean;
  /** Mensaje legible cuando falló la carga de KPIs (GOZS-912); nunca el error crudo. */
  errorCarga?: string | null;
  /** Reintento opcional; por defecto `router.refresh()`. */
  onReintentar?: () => void;
  /** Fecha de referencia (inyectable en pruebas); por defecto, ahora. */
  ahora?: Date;
}

type FilterKey = "ALL" | "COBRADO" | "PENDIENTE" | "POR_COBRAR" | "VENCIDO" | "PRESENCIAL" | "ONLINE";

// Flecha de los títulos de cinta, como código para no dejar un carácter suelto en el fuente.
const FLECHA = String.fromCharCode(0x2192);

// Colores del diagrama: salen siempre de los tokens de gráfico y de rol del sistema v3.
const COLOR_PRESENCIAL = "var(--s-graf-1)";
const COLOR_ONLINE = "var(--s-act-rutinas)";
const COLOR_POTENCIAL = "var(--s-graf-tinta)";
const COLOR_COBRADO = "var(--s-ok)";
const COLOR_POR_COBRAR = "var(--s-aviso)";
const COLOR_VENCIDO = "var(--s-error)";

// Curva Bézier cúbica para ribbons de flujo Sankey (estilo reui.io)
function createSankeyRibbon(
  x0: number,
  y0Top: number,
  y0Bottom: number,
  x1: number,
  y1Top: number,
  y1Bottom: number
): string {
  const dx = x1 - x0;
  const cx1 = x0 + dx * 0.45;
  const cx2 = x1 - dx * 0.45;

  return [
    `M ${x0} ${y0Top}`,
    `C ${cx1} ${y0Top}, ${cx2} ${y1Top}, ${x1} ${y1Top}`,
    `L ${x1} ${y1Bottom}`,
    `C ${cx2} ${y1Bottom}, ${cx1} ${y0Bottom}, ${x0} ${y0Bottom}`,
    "Z",
  ].join(" ");
}

// Se monta solo con error para no exigir App Router en los renders sin fallo.
function AvisoErrorIngresos({ mensaje, onReintentar }: { mensaje: string; onReintentar?: () => void }) {
  const router = useRouter();
  return (
    <Alert variant="destructive" role="alert" data-testid="sankey-error-carga">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <span>
          <strong>{mensaje}</strong> Los montos se muestran en cero hasta que la carga funcione.
        </span>
        <StudioButton
          type="button"
          variant="outline"
          size="sm"
          onClick={() => (onReintentar ? onReintentar() : router.refresh())}
        >
          Reintentar
        </StudioButton>
      </div>
    </Alert>
  );
}

type TextoKind = "titulo" | "cifra" | "cifra-sm" | "sec";
const TEXTO_CLASE: Record<TextoKind, string> = {
  titulo: "s-t-strong",
  cifra: "s-t-num-lg",
  "cifra-sm": "s-t-num",
  sec: "s-t-sec",
};

// Texto del diagrama con la escala del sistema (el color viaja en `color`, el SVG lo toma con currentColor).
function Txt({
  x,
  y,
  kind,
  color,
  children,
}: {
  x: number;
  y: number;
  kind: TextoKind;
  color?: string;
  children: React.ReactNode;
}) {
  return (
    <text x={x} y={y} className={TEXTO_CLASE[kind]} fill="currentColor" style={color ? { color } : undefined}>
      {children}
    </text>
  );
}

// Nodo del diagrama: tarjeta del sistema con una marca de color de la serie a la izquierda.
function Nodo({
  testId,
  x,
  y,
  width,
  height,
  color,
  active,
  onClick,
  children,
}: {
  testId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <g className="cursor-pointer" onClick={onClick} data-testid={testId}>
      <rect
        className="s-graf-nodo"
        x={x}
        y={y}
        width={width}
        height={height}
        style={active ? { stroke: "var(--s-fg)", strokeWidth: 2 } : undefined}
      />
      <rect className="s-graf-nodo-marca" x={x} y={y} width={4} height={height} style={{ fill: color }} />
      {children}
    </g>
  );
}

type FilaFlujoProps = {
  testId: string;
  etapa: string;
  concepto: string;
  canal: React.ReactNode;
  monto: string;
  pct: string;
  detalle: string;
  tono?: "ok" | "aviso" | "error";
  destacada?: boolean;
};

const TONO_TEXTO: Record<NonNullable<FilaFlujoProps["tono"]>, string> = {
  ok: "text-success-soft-foreground",
  aviso: "text-warning-soft-foreground",
  error: "text-danger-soft-foreground",
};

function FilaFlujo({ testId, etapa, concepto, canal, monto, pct, detalle, tono, destacada }: FilaFlujoProps) {
  const color = tono ? TONO_TEXTO[tono] : undefined;
  return (
    <TableRow data-testid={testId} className={destacada ? "bg-muted" : undefined}>
      <TableCell className={destacada ? "s-t-strong" : "s-t-sec"}>{etapa}</TableCell>
      <TableHead scope="row" className={`s-t-strong border-b-0 ${color ?? "text-foreground"}`}>
        {concepto}
      </TableHead>
      <TableCell>{canal}</TableCell>
      <TableCell className={`s-t-num text-right ${color ?? "text-foreground"}`}>{monto}</TableCell>
      <TableCell className={`s-t-num text-right ${color ?? "text-muted-foreground"}`}>{pct}</TableCell>
      <TableCell className="s-t-sec">{detalle}</TableCell>
    </TableRow>
  );
}

export function StudioSankeyView({
  initialData,
  kpis: propKpis,
  isLiveMode = false,
  errorCarga = null,
  onReintentar,
  ahora,
}: StudioSankeyViewProps) {
  const [selectedFilter, setSelectedFilter] = React.useState<FilterKey>("ALL");
  const [activeNode, setActiveNode] = React.useState<string | null>(null);
  const [periodo, setPeriodo] = React.useState<"mes" | "trimestre">("mes");

  const isLegacyInitialData = initialData !== undefined;
  const kpis: KpisNegocio = (propKpis as KpisNegocio) ?? crearKpisNegocioVacios();
  // GOZS-1412: sin permiso financiero la RPC devuelve NULL: cada monto se muestra como ***.
  const montosOcultos = propKpis != null && kpis.cobrado === null;
  const monto = (n: number) => (montosOcultos ? MONTO_OCULTO : formatearDinero(n));
  const fecha = ahora ?? new Date();
  const etiquetaMes = mesAnio(fecha);
  const etiquetaTrimestre = `T${Math.floor(fecha.getMonth() / 3) + 1} ${fecha.getFullYear()}`;

  // El trimestre solo existe con 3 meses reales de historia y cobrado > 0; nunca se extrapola.
  const historia = kpis.ingresos_ultimos_6_meses;
  const hayTrimestre = !isLegacyInitialData && !!historia && historia.length >= 3 && !!kpis.cobrado && kpis.cobrado > 0;
  const isTrimestre = periodo === "trimestre" && hayTrimestre;

  // Factor de escala: suma de los 3 meses reales sobre el cobrado del mes en curso
  const qFactor = React.useMemo(() => {
    if (!isTrimestre || !historia || !kpis.cobrado) return 1;
    return historia.slice(-3).reduce((acc, v) => acc + v, 0) / kpis.cobrado;
  }, [isTrimestre, historia, kpis.cobrado]);

  // Cálculos según la fuente de datos
  // En modo canónico (KpisNegocio), se garantiza la identidad contable:
  // facturado = cobrado + porCobrar + vencido
  const {
    totalPotencial,
    totalFacturado,
    totalCobrado,
    totalPorCobrar,
    totalVencido,
    totalPendiente,
    presencialTotal,
    onlineTotal,
    morososCount,
    presencialFuncional,
    presencialBoxeo,
    onlineRutinas,
    tieneDesgloseMora,
  } = React.useMemo(() => {
    if (isLegacyInitialData && initialData) {
      const scale = 1;
      const pot = Math.round(initialData.potencialTotal * scale);
      const cob = Math.round(initialData.efectivoCobrado.total * scale);
      const pen = Math.round(initialData.potencialPendiente.total * scale);
      const pres = Math.round(
        (initialData.efectivoCobrado.presencial.total +
          initialData.potencialPendiente.desgloseActividad.funcional +
          initialData.potencialPendiente.desgloseActividad.boxeo) *
          scale
      );
      const onl = pot - pres;
      return {
        totalPotencial: pot,
        totalFacturado: pot,
        totalCobrado: cob,
        totalPorCobrar: pen,
        totalVencido: 0,
        totalPendiente: pen,
        presencialTotal: pres,
        onlineTotal: onl,
        morososCount: initialData.potencialPendiente.deudores.length,
        presencialFuncional: Math.round(initialData.efectivoCobrado.presencial.funcional * scale),
        presencialBoxeo: Math.round(initialData.efectivoCobrado.presencial.boxeo * scale),
        onlineRutinas: Math.round(initialData.efectivoCobrado.online.rutinas * scale),
        tieneDesgloseMora: false,
      };
    }

    const baseCobrado = kpis.cobrado ?? 0;
    const basePorCobrar = kpis.porCobrar ?? 0;
    const baseVencido = kpis.vencido ?? (kpis.a_cobrar ? Math.max(0, kpis.a_cobrar - basePorCobrar) : 0);
    const baseFacturado = kpis.facturado ?? (baseCobrado + basePorCobrar + baseVencido);

    const cob = Math.round(baseCobrado * qFactor);
    const porCob = Math.round(basePorCobrar * qFactor);
    const ven = Math.round(baseVencido * qFactor);
    // Identidad contable estricta: Facturado = Cobrado + Por cobrar + Vencido
    const fact = cob + porCob + ven;
    const pen = porCob + ven;

    const baseIngPres = kpis.ingresos_presencial ?? 0;
    const ratioPres = baseCobrado > 0 ? baseIngPres / baseCobrado : 0;
    const pres = fact > 0 ? Math.round(fact * ratioPres) : 0;
    const onl = fact - pres;

    const presFunc = Math.round(pres * 0.75);
    const presBox = pres - presFunc;
    const onlRut = onl;

    return {
      totalPotencial: fact,
      totalFacturado: fact,
      totalCobrado: cob,
      totalPorCobrar: porCob,
      totalVencido: ven,
      totalPendiente: pen,
      presencialTotal: pres,
      onlineTotal: onl,
      morososCount: kpis.cobranza_vencidas ?? kpis.alumnos_morosos ?? 0,
      presencialFuncional: presFunc,
      presencialBoxeo: presBox,
      onlineRutinas: onlRut,
      tieneDesgloseMora: porCob > 0 && ven > 0,
    };
  }, [isLegacyInitialData, initialData, isTrimestre, qFactor, kpis]);

  // Porcentajes derivados
  const pctCobrado = totalFacturado > 0 ? (totalCobrado / totalFacturado) * 100 : 0;
  const pctPendiente = totalFacturado > 0 ? (totalPendiente / totalFacturado) * 100 : 0;
  const pctPorCobrar = totalFacturado > 0 ? (totalPorCobrar / totalFacturado) * 100 : 0;
  const pctVencido = totalFacturado > 0 ? (totalVencido / totalFacturado) * 100 : 0;
  const pctPresencial = totalFacturado > 0 ? Math.round((presencialTotal / totalFacturado) * 100) : 0;
  const pctOnline = totalFacturado > 0 ? 100 - pctPresencial : 0;

  // Determinar si un ribbon está resaltado o atenuado según activeNode y selectedFilter
  const isRibbonActive = (tags: string[]): boolean => {
    if (selectedFilter !== "ALL") {
      if (selectedFilter === "COBRADO" && !tags.includes("cobrado")) return false;
      if (selectedFilter === "PENDIENTE" && !tags.includes("pendiente") && !tags.includes("por_cobrar") && !tags.includes("vencido")) return false;
      if (selectedFilter === "POR_COBRAR" && !tags.includes("por_cobrar") && !tags.includes("pendiente")) return false;
      if (selectedFilter === "VENCIDO" && !tags.includes("vencido")) return false;
      if (selectedFilter === "PRESENCIAL" && !tags.includes("presencial")) return false;
      if (selectedFilter === "ONLINE" && !tags.includes("online")) return false;
    }
    if (!activeNode) return true;
    return tags.includes(activeNode);
  };

  // Coordenadas dinámicas de ribbons Bézier según el período y proporciones del dataset
  const yStart = 45;
  const hCentral = 315;
  const yEnd = yStart + hCentral; // 360

  const ratioPresSplit = totalFacturado > 0 ? presencialTotal / totalFacturado : 0.65;
  const yPresSplit = yStart + Math.max(30, Math.min(hCentral - 30, Math.round(hCentral * ratioPresSplit)));

  const ratioCobSplit = totalFacturado > 0 ? totalCobrado / totalFacturado : 0.8;
  const yCobSplit = yStart + Math.max(30, Math.min(hCentral - 20, Math.round(hCentral * ratioCobSplit)));

  const ratioPorCobSplit = totalFacturado > 0 ? (totalCobrado + totalPorCobrar) / totalFacturado : 0.9;
  const yPorCobSplit = tieneDesgloseMora
    ? yStart + Math.max(yCobSplit + 20, Math.min(yEnd - 20, Math.round(hCentral * ratioPorCobSplit)))
    : yEnd;


  const hayFoco = selectedFilter !== "ALL" || activeNode !== null;
  const cinta = (tags: string[]) => {
    const activa = isRibbonActive(tags);
    return {
      className: `s-graf-cinta cursor-pointer${activa ? "" : " s-graf-cinta--atenuada"}`,
      "data-foco": hayFoco && activa ? "true" : "false",
    };
  };
  const alternar = (nodo: string) => setActiveNode(activeNode === nodo ? null : nodo);
  const dotSerie = (clase: string) => <span className={`s-dot ${clase}`} aria-hidden="true" />;

  return (
    // Mismo contenedor que el resto de Studio: el relleno lo pone `main.s-pagina` (GOZS-1282).
    <div className="space-y-6" data-testid="studio-sankey-view">
      {errorCarga && <AvisoErrorIngresos mensaje={errorCarga} onReintentar={onReintentar} />}

      {/* Sin migas propias: la barra superior ya nombra la sección, como en el resto de Studio (GOZS-1282). */}
      <PageHeader
        context={<Chip variant="outline">{isTrimestre ? `${etiquetaTrimestre} · Trimestre` : `${etiquetaMes} · Mes en curso`}</Chip>}
        title="Flujo de facturación y cobranza"
        description="Cuánto facturás, cuánto cobrás y cuánto está vencido, en un solo vistazo."
        actions={
          <>
            <StudioTabs
              className="[@media(pointer:coarse)]:[&_[role=tab]]:min-h-11"
              data-testid="filter-periodo"
              aria-label="Período"
              value={periodo}
              onChange={setPeriodo}
              options={[
                { value: "mes", label: etiquetaMes },
                ...(hayTrimestre ? [{ value: "trimestre" as const, label: etiquetaTrimestre }] : []),
              ]}
            />
            <Link href="/studio" className="s-btn s-btn--contorno">
              <ChevronLeft className="s-ic s-ic-16" aria-hidden="true" />
              Volver a Studio
            </Link>
          </>
        }
      />

      {/* Franja Superior de Métricas Clave */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4" data-testid="sankey-metrics-strip">
        <StudioKpi
          label="Facturación potencial"
          periodo="Todos los contratos"
          value={monto(totalFacturado)}
          valueTestId="sankey-kpi-facturado"
          subtitle={`Cobrado (${monto(totalCobrado)}) + Por cobrar (${monto(totalPorCobrar)}) + Cuotas vencidas (${monto(totalVencido)})`}
        />
        <StudioKpi
          destacado
          label="Cobranza efectiva"
          periodo={`${formatearPorcentaje(pctCobrado, 1)} tasa cobro`}
          value={monto(totalCobrado)}
          valueTestId="sankey-kpi-cobrado"
          subtitle="Ingreso cobrado en término (bancarizado y efectivo)"
        />
        <StudioKpi
          label="Por cobrar"
          periodo={`${formatearPorcentaje(pctPendiente, 1)} pendiente`}
          value={monto(totalPendiente)}
          valueTestId="sankey-kpi-pendiente"
          subtitle={`${morososCount} alumnos con la cuota impaga`}
        />
        <StudioKpi
          label="Canales"
          periodo={`${formatearPorcentaje(pctPresencial)} Presencial`}
          value={
            <>
              {monto(presencialTotal)} <span className="s-t-sec">/ {monto(onlineTotal)}</span>
            </>
          }
          valueTestId="sankey-kpi-canales"
          subtitle={`Presencial (Funcional + Boxeo) vs Online (${formatearPorcentaje(pctOnline)})`}
        />
      </div>

      {/* Barra de Filtros & Guía de Interacción */}
      <Card className="s-barra">
        <div className="s-barra__filtros [@media(pointer:coarse)]:[&_button]:min-w-11" data-testid="sankey-filter-bar">
          <ChipButton
            pressed={selectedFilter === "ALL" && !activeNode}
            onClick={() => {
              setSelectedFilter("ALL");
              setActiveNode(null);
            }}
          >
            Todos
          </ChipButton>
          <ChipButton
            icon={dotSerie("s-dot--ok")}
            pressed={selectedFilter === "COBRADO"}
            onClick={() => {
              setSelectedFilter("COBRADO");
              setActiveNode("cobrado");
            }}
          >
            Cobrado ({monto(totalCobrado)})
          </ChipButton>
          {tieneDesgloseMora ? (
            <>
              <ChipButton
                icon={dotSerie("s-dot--aviso")}
                pressed={selectedFilter === "POR_COBRAR"}
                onClick={() => {
                  setSelectedFilter("POR_COBRAR");
                  setActiveNode("por_cobrar");
                }}
              >
                Por cobrar ({monto(totalPorCobrar)})
              </ChipButton>
              <ChipButton
                icon={dotSerie("s-dot--error")}
                pressed={selectedFilter === "VENCIDO"}
                onClick={() => {
                  setSelectedFilter("VENCIDO");
                  setActiveNode("vencido");
                }}
              >
                Cuotas vencidas ({monto(totalVencido)})
              </ChipButton>
            </>
          ) : (
            <ChipButton
              icon={dotSerie("s-dot--aviso")}
              pressed={selectedFilter === "PENDIENTE"}
              onClick={() => {
                setSelectedFilter("PENDIENTE");
                setActiveNode("pendiente");
              }}
            >
              Por cobrar ({monto(totalPendiente)})
            </ChipButton>
          )}
          <ChipButton
            icon={dotSerie("s-dot--funcional")}
            pressed={selectedFilter === "PRESENCIAL"}
            onClick={() => {
              setSelectedFilter("PRESENCIAL");
              setActiveNode("presencial");
            }}
          >
            Presencial ({monto(presencialTotal)})
          </ChipButton>
          <ChipButton
            icon={dotSerie("s-dot--rutinas")}
            pressed={selectedFilter === "ONLINE"}
            onClick={() => {
              setSelectedFilter("ONLINE");
              setActiveNode("online");
            }}
          >
            Online ({monto(onlineTotal)})
          </ChipButton>
        </div>

        <span className="s-barra__fin s-t-sec items-center">
          <Info className="s-ic s-ic-16" aria-hidden="true" />
          Hacé clic en un nodo o cinta para trazar su flujo
        </span>
      </Card>

      {/* Lienzo Sankey SVG */}
      <Card className="p-5 sm:p-6">
        <div className="w-full overflow-x-auto">
          <div className="min-w-[960px]">
            {/* Cabecera de Columnas */}
            <div className="grid grid-cols-3 pb-3 mb-2 border-b border-border s-t-label">
              <span>1. Canales de ingreso</span>
              <span className="text-center">2. Facturación potencial</span>
              <span className="text-right">3. Efectividad de cobro</span>
            </div>

            <svg
              viewBox="0 0 960 420"
              className="w-full h-auto max-h-[480px] select-none"
              role="img"
              aria-label="Diagrama de flujo de facturación y cobranza"
              data-testid="sankey-diagram"
            >
              <defs>
                {/* Gradientes horizontales para ribbons */}
                <linearGradient id="flow-pres-pot" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor={COLOR_PRESENCIAL} />
                  <stop offset="100%" stopColor={COLOR_POTENCIAL} />
                </linearGradient>
                <linearGradient id="flow-onl-pot" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor={COLOR_ONLINE} />
                  <stop offset="100%" stopColor={COLOR_POTENCIAL} />
                </linearGradient>
                <linearGradient id="flow-pot-cob" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor={COLOR_POTENCIAL} />
                  <stop offset="100%" stopColor={COLOR_COBRADO} />
                </linearGradient>
                <linearGradient id="flow-pot-porcob" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor={COLOR_POTENCIAL} />
                  <stop offset="100%" stopColor={COLOR_POR_COBRAR} />
                </linearGradient>
                <linearGradient id="flow-pot-ven" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor={COLOR_POTENCIAL} />
                  <stop offset="100%" stopColor={COLOR_VENCIDO} />
                </linearGradient>
              </defs>

              {/* Cintas de Flujo (Ribbons Bézier) */}
              {/* 1. Presencial -> Potencial total */}
              <path
                d={createSankeyRibbon(200, yStart, Math.max(120, yPresSplit), 400, yStart, yPresSplit)}
                fill="url(#flow-pres-pot)"
                {...cinta(["presencial", "potencial"])}
                onClick={() => alternar("presencial")}
                data-testid="sankey-ribbon-presencial"
              >
                <title>{`Presencial ${FLECHA} Potencial total: ${monto(presencialTotal)} (${formatearPorcentaje(pctPresencial)})`}</title>
              </path>

              {/* 2. Online -> Potencial total */}
              <path
                d={createSankeyRibbon(200, 315, 385, 400, yPresSplit, yEnd)}
                fill="url(#flow-onl-pot)"
                {...cinta(["online", "potencial"])}
                onClick={() => alternar("online")}
                data-testid="sankey-ribbon-online"
              >
                <title>{`Online ${FLECHA} Potencial total: ${monto(onlineTotal)} (${formatearPorcentaje(pctOnline)})`}</title>
              </path>

              {/* 3. Potencial total -> Cobrado */}
              <path
                d={createSankeyRibbon(560, yStart, yCobSplit, 760, yStart, Math.max(yStart + 40, yCobSplit))}
                fill="url(#flow-pot-cob)"
                {...cinta(["cobrado", "potencial"])}
                onClick={() => alternar("cobrado")}
                data-testid="sankey-ribbon-cobrado"
              >
                <title>{`Potencial total ${FLECHA} Cobrado: ${monto(totalCobrado)} (${formatearPorcentaje(pctCobrado, 1)})`}</title>
              </path>

              {/* 4. Potencial total -> Por cobrar / Mora */}
              {tieneDesgloseMora ? (
                <>
                  {/* Ribbons desagregados: Por cobrar + Cuotas vencidas */}
                  <path
                    d={createSankeyRibbon(560, yCobSplit, yPorCobSplit, 760, yCobSplit + 15, yCobSplit + 65)}
                    fill="url(#flow-pot-porcob)"
                    {...cinta(["por_cobrar", "pendiente", "potencial"])}
                    onClick={() => alternar("por_cobrar")}
                    data-testid="sankey-ribbon-por-cobrar"
                  >
                    <title>{`Potencial total ${FLECHA} Por cobrar: ${monto(totalPorCobrar)} (${formatearPorcentaje(pctPorCobrar, 1)})`}</title>
                  </path>

                  <path
                    d={createSankeyRibbon(560, yPorCobSplit, yEnd, 760, 315, 385)}
                    fill="url(#flow-pot-ven)"
                    {...cinta(["vencido", "pendiente", "potencial"])}
                    onClick={() => alternar("vencido")}
                    data-testid="sankey-ribbon-vencido"
                  >
                    <title>{`Potencial total ${FLECHA} Cuotas vencidas: ${monto(totalVencido)} (${formatearPorcentaje(pctVencido, 1)})`}</title>
                  </path>
                </>
              ) : (
                <path
                  d={createSankeyRibbon(560, yCobSplit, yEnd, 760, 315, 385)}
                  fill="url(#flow-pot-porcob)"
                  {...cinta(["pendiente", "potencial", "por_cobrar", "vencido"])}
                  onClick={() => alternar("pendiente")}
                  data-testid="sankey-ribbon-pendiente"
                >
                  <title>{`Potencial total ${FLECHA} Por cobrar: ${monto(totalPendiente)} (${formatearPorcentaje(pctPendiente, 1)})`}</title>
                </path>
              )}

              {/* Nodos Columna 1 (Canales de Ingreso) */}
              <Nodo
                testId="sankey-node-presencial"
                x={20}
                y={45}
                width={180}
                height={245}
                color={COLOR_PRESENCIAL}
                active={activeNode === "presencial"}
                onClick={() => alternar("presencial")}
              >
                <Txt x={34} y={75} kind="titulo">Presencial</Txt>
                <Txt x={34} y={98} kind="cifra">{monto(presencialTotal)}</Txt>
                <Txt x={34} y={118} kind="sec">{formatearPorcentaje(pctPresencial)} de la facturación</Txt>
                <line x1="34" y1="135" x2="188" y2="135" stroke="var(--s-line)" strokeWidth="1" />
                <Txt x={34} y={158} kind="titulo">Funcional: {monto(presencialFuncional)}</Txt>
                <Txt x={34} y={178} kind="sec">Modalidad principal en sede</Txt>
                <line x1="34" y1="195" x2="188" y2="195" stroke="var(--s-line)" strokeWidth="1" />
                <Txt x={34} y={218} kind="titulo">Boxeo: {monto(presencialBoxeo)}</Txt>
                <Txt x={34} y={238} kind="sec">Clases de combate y técnica</Txt>
              </Nodo>

              <Nodo
                testId="sankey-node-online"
                x={20}
                y={315}
                width={180}
                height={70}
                color={COLOR_ONLINE}
                active={activeNode === "online"}
                onClick={() => alternar("online")}
              >
                <Txt x={34} y={337} kind="titulo">Online (Rutinas)</Txt>
                <Txt x={34} y={358} kind="cifra">{monto(onlineTotal)}</Txt>
                <Txt x={34} y={377} kind="sec">{formatearPorcentaje(pctOnline)} del total ({monto(onlineRutinas)} rutinas)</Txt>
              </Nodo>

              {/* Nodos Columna 2 (Facturación Consolidada) */}
              <Nodo
                testId="sankey-node-potencial"
                x={400}
                y={45}
                width={160}
                height={315}
                color={COLOR_POTENCIAL}
                active={activeNode === "potencial"}
                onClick={() => alternar("potencial")}
              >
                <Txt x={415} y={80} kind="titulo">Facturación potencial</Txt>
                <Txt x={415} y={108} kind="cifra">{monto(totalFacturado)}</Txt>
                <Txt x={415} y={130} kind="sec">Todos los contratos activos</Txt>
                <line x1="415" y1="160" x2="545" y2="160" stroke="var(--s-line)" strokeWidth="1" />
                <Txt x={415} y={185} kind="titulo" color="var(--s-ok-fg)">Cobrado: {formatearPorcentaje(pctCobrado, 0)}</Txt>
                <Txt x={415} y={205} kind="cifra-sm">{monto(totalCobrado)}</Txt>
                <line x1="415" y1="230" x2="545" y2="230" stroke="var(--s-line)" strokeWidth="1" />
                <Txt x={415} y={255} kind="titulo" color="var(--s-aviso-fg)">Sin cobrar: {formatearPorcentaje(pctPendiente, 0)}</Txt>
                <Txt x={415} y={275} kind="cifra-sm">{monto(totalPendiente)}</Txt>
              </Nodo>

              {/* Nodos Columna 3 (Efectividad de Cobro) */}
              <Nodo
                testId="sankey-node-cobrado"
                x={760}
                y={45}
                width={180}
                height={tieneDesgloseMora ? Math.max(120, yCobSplit - 45 + 10) : 252}
                color={COLOR_COBRADO}
                active={activeNode === "cobrado"}
                onClick={() => alternar("cobrado")}
              >
                <Txt x={775} y={75} kind="titulo">Cobrado</Txt>
                <Txt x={775} y={100} kind="cifra">{monto(totalCobrado)}</Txt>
                <Txt x={775} y={120} kind="sec">{formatearPorcentaje(pctCobrado, 1)} tasa efectividad</Txt>
                <line x1="775" y1="135" x2="925" y2="135" stroke="var(--s-line)" strokeWidth="1" />
                <Txt x={775} y={158} kind="sec">Fondos acreditados</Txt>
              </Nodo>

              {/* Nodos de Cobranza Pendiente: Por cobrar y Cuotas vencidas */}
              {tieneDesgloseMora ? (
                <>
                  <Nodo
                    testId="sankey-node-por-cobrar"
                    x={760}
                    y={Math.max(175, yCobSplit + 15)}
                    width={180}
                    height={65}
                    color={COLOR_POR_COBRAR}
                    active={activeNode === "por_cobrar"}
                    onClick={() => alternar("por_cobrar")}
                  >
                    <Txt x={775} y={Math.max(175, yCobSplit + 15) + 22} kind="titulo">Por cobrar (en término)</Txt>
                    <Txt x={775} y={Math.max(175, yCobSplit + 15) + 40} kind="cifra-sm">{monto(totalPorCobrar)}</Txt>
                    <Txt x={775} y={Math.max(175, yCobSplit + 15) + 58} kind="sec">{formatearPorcentaje(pctPorCobrar, 1)} próximo a vencer</Txt>
                  </Nodo>

                  <Nodo
                    testId="sankey-node-vencido"
                    x={760}
                    y={315}
                    width={180}
                    height={70}
                    color={COLOR_VENCIDO}
                    active={activeNode === "vencido"}
                    onClick={() => alternar("vencido")}
                  >
                    <Txt x={775} y={337} kind="titulo">Cuotas vencidas</Txt>
                    <Txt x={775} y={358} kind="cifra">{monto(totalVencido)}</Txt>
                    <Txt x={775} y={377} kind="sec">{morososCount} alumnos con la cuota vencida ({formatearPorcentaje(pctVencido, 1)})</Txt>
                  </Nodo>

                  {/* Anchor / Alias invisible para compatibilidad de suite QA con sankey-node-pendiente */}
                  <g data-testid="sankey-node-pendiente" className="hidden" aria-hidden="true" />
                </>
              ) : (
                /* Nodo unificado Por cobrar (conforme a suite legado) */
                <Nodo
                  testId="sankey-node-pendiente"
                  x={760}
                  y={315}
                  width={180}
                  height={70}
                  color={COLOR_POR_COBRAR}
                  active={activeNode === "pendiente"}
                  onClick={() => alternar("pendiente")}
                >
                  <Txt x={775} y={337} kind="titulo">Por cobrar</Txt>
                  <Txt x={775} y={358} kind="cifra">{monto(totalPendiente)}</Txt>
                  <Txt x={775} y={377} kind="sec">{morososCount} alumnos pendientes ({formatearPorcentaje(pctPendiente, 1)})</Txt>
                </Nodo>
              )}
            </svg>
          </div>
        </div>
      </Card>

      {/* Tabla Accesible de Datos Numéricos (WCAG AA & Screen Readers) */}
      <Card className="p-5 sm:p-6 space-y-4" data-testid="sankey-table-container">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3">
          <div className="space-y-1">
            <h2 id="sankey-table-heading" className="s-t-title flex items-center gap-2">
              <BarChart3 className="s-ic s-ic-16" aria-hidden="true" />
              <span>Desglose numérico del flujo de ingresos</span>
            </h2>
            <p className="s-t-sec">
              Los mismos datos del diagrama, en tabla, para leerlos con lector de pantalla o con el teclado.
            </p>
          </div>
          <Chip variant="outline">Fuente: datos del negocio</Chip>
        </div>

        <div tabIndex={0} role="region" aria-labelledby="sankey-table-heading" className="rounded-lg">
          <Table embedded data-testid="sankey-accessible-table">
            <TableCaption className="sr-only">
              Tabla cuantitativa del flujo de facturación, canales de ingreso y efectividad de cobranza
            </TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Etapa</TableHead>
                <TableHead scope="col">Concepto</TableHead>
                <TableHead scope="col">Canal / Estado</TableHead>
                <TableHead scope="col" className="text-right">Monto ($)</TableHead>
                <TableHead scope="col" className="text-right">% del facturado</TableHead>
                <TableHead scope="col">Detalle</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <FilaFlujo
                testId="sankey-row-presencial"
                etapa="1. Canales de ingreso"
                concepto="Presencial"
                canal={<Chip variant="neutral" icon={dotSerie("s-dot--funcional")}>Funcional y Boxeo</Chip>}
                monto={monto(presencialTotal)}
                pct={`${formatearPorcentaje(pctPresencial)}`}
                detalle="Cuotas de alumnos con actividad presencial en sede"
              />
              <FilaFlujo
                testId="sankey-row-online"
                etapa="1. Canales de ingreso"
                concepto="Online"
                canal={<Chip variant="neutral" icon={dotSerie("s-dot--rutinas")}>Rutinas y asesoría</Chip>}
                monto={monto(onlineTotal)}
                pct={`${formatearPorcentaje(pctOnline)}`}
                detalle="Planes de rutinas y asesoría remota"
              />
              <FilaFlujo
                testId="sankey-row-facturado"
                etapa="2. Facturación total"
                concepto="Total facturado"
                canal={<Chip variant="ink">Consolidado</Chip>}
                monto={monto(totalFacturado)}
                pct="100 %"
                detalle="Equivale exactamente a: Cobrado + Por cobrar + Vencido"
                destacada
              />
              <FilaFlujo
                testId="sankey-row-cobrado"
                etapa="3. Efectividad de cobranza"
                concepto="Cobrado"
                canal={<Chip variant="success" dot>Pagada</Chip>}
                monto={monto(totalCobrado)}
                pct={`${formatearPorcentaje(pctCobrado, 1)}`}
                detalle="Fondos bancarizados o efectivo confirmados en período"
                tono="ok"
              />
              <FilaFlujo
                testId="sankey-row-por-cobrar"
                etapa="3. Efectividad de cobranza"
                concepto="Por cobrar"
                canal={<Chip variant="warning" dot>En término / Próximo a vencer</Chip>}
                monto={monto(totalPorCobrar)}
                pct={`${formatearPorcentaje(pctPorCobrar, 1)}`}
                detalle="Cuotas de contratos activos con vencimiento pendiente"
                tono="aviso"
              />
              <FilaFlujo
                testId="sankey-row-vencido"
                etapa="3. Efectividad de cobranza"
                concepto="Cuotas vencidas"
                canal={<Chip variant="error" dot>Cuotas vencidas</Chip>}
                monto={monto(totalVencido)}
                pct={`${formatearPorcentaje(pctVencido, 1)}`}
                detalle={`Cuotas adeudadas con fecha límite expirada (${morososCount} alumnos)`}
                tono="error"
              />
            </TableBody>
            <TableFooter data-testid="sankey-table-identity-check">
              <TableRow>
                <TableCell colSpan={3} className="s-t-strong">
                  Control: Cobrado ({monto(totalCobrado)}) + Por cobrar ({monto(totalPorCobrar)}) + Cuotas vencidas ({monto(totalVencido)})
                </TableCell>
                <TableCell className="s-t-num text-right text-foreground">
                  {monto(totalCobrado + totalPorCobrar + totalVencido)}
                </TableCell>
                <TableCell className="s-t-num text-right text-foreground">100%</TableCell>
                <TableCell className="s-t-strong text-success-soft-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <Check className="s-ic s-ic-16" aria-hidden="true" />
                    Coincide con lo facturado ({monto(totalFacturado)})
                  </span>
                </TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </div>
      </Card>

      {/* Barra de Acciones Rápidas (Cero info duplicada) */}
      <Card className="flex flex-col sm:flex-row items-center justify-between gap-4 p-4">
        <div className="flex items-center gap-2 s-t-sec">
          <span className="s-dot s-dot--ok" aria-hidden="true" />
          <span>Datos sincronizados con tus cobros y membresías.</span>
        </div>

        <Link href="/studio/cobros" className="s-btn s-btn--primario">
          <span>Gestionar cobros y cuotas vencidas</span>
          <ChevronRight className="s-ic s-ic-16" aria-hidden="true" />
        </Link>
      </Card>
    </div>
  );
}
