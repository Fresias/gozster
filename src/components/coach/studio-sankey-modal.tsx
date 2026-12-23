import * as React from "react";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { BarChart3 } from "@/components/ui/icons";
import { StudioButton, StudioKpi } from "@/components/coach/glass";
import { formatearDinero, formatearPorcentaje } from "@/lib/formato";

export interface SankeyDeudor {
  id: string;
  nombre: string;
  actividad: "FUNCIONAL" | "BOXEO" | "RUTINAS";
  monto: number;
  diasAtraso?: number;
}

export interface SankeyFlowData {
  potencialTotal: number;
  efectivoCobrado: {
    total: number;
    presencial: {
      total: number;
      funcional: number;
      boxeo: number;
    };
    online: {
      total: number;
      rutinas: number;
    };
  };
  potencialPendiente: {
    total: number;
    desgloseActividad: {
      funcional: number;
      boxeo: number;
      rutinas: number;
    };
    deudores: SankeyDeudor[];
  };
}

export const CANONICAL_SANKEY_DATA: SankeyFlowData = {
  potencialTotal: 100000,
  efectivoCobrado: {
    total: 80000,
    presencial: {
      total: 65000,
      funcional: 50000,
      boxeo: 15000,
    },
    online: {
      total: 15000,
      rutinas: 15000,
    },
  },
  potencialPendiente: {
    total: 20000,
    desgloseActividad: {
      funcional: 10000,
      boxeo: 5000,
      rutinas: 5000,
    },
    deudores: [
      { id: "deu-1", nombre: "Joaquín Paz", actividad: "FUNCIONAL", monto: 10000, diasAtraso: 14 },
      { id: "deu-2", nombre: "Gonzalo Peralta", actividad: "BOXEO", monto: 5000, diasAtraso: 8 },
      { id: "deu-3", nombre: "Facundo Medina", actividad: "RUTINAS", monto: 5000, diasAtraso: 5 },
    ],
  },
};


function createSankeyRibbon(
  x0: number,
  y0Top: number,
  y0Bottom: number,
  x1: number,
  y1Top: number,
  y1Bottom: number,
): string {
  const dx = (x1 - x0) * 0.5;
  return `M ${x0} ${y0Top} C ${x0 + dx} ${y0Top}, ${x1 - dx} ${y1Top}, ${x1} ${y1Top} L ${x1} ${y1Bottom} C ${x1 - dx} ${y1Bottom}, ${x0 + dx} ${y0Bottom}, ${x0} ${y0Bottom} Z`;
}

export interface StudioSankeyModalProps {
  isOpen: boolean;
  onClose: () => void;
  data?: SankeyFlowData;
}

// Colores del diagrama: salen siempre de los tokens de gráfico y de rol del sistema v3.
const COLOR_POTENCIAL = "var(--s-graf-tinta)";
const COLOR_COBRADO = "var(--s-ok)";
const COLOR_PENDIENTE = "var(--s-aviso)";
const COLOR_FUNCIONAL = "var(--s-act-funcional)";
const COLOR_BOXEO = "var(--s-act-boxeo)";
const COLOR_RUTINAS = "var(--s-act-rutinas)";
const COLOR_MORA = "var(--s-error)";

// Flecha de los títulos de cinta, como código para no dejar un carácter suelto en el fuente.
const FLECHA = String.fromCharCode(0x2192);

type TextoKind = "titulo" | "cifra" | "cifra-sm" | "sec";
const TEXTO_CLASE: Record<TextoKind, string> = {
  titulo: "s-t-strong",
  cifra: "s-t-num-lg",
  "cifra-sm": "s-t-num",
  sec: "s-t-sec",
};

// Texto del diagrama con la escala del sistema (el color viaja en `color`, el SVG lo toma con currentColor).
function Txt({ x, y, kind, children }: { x: number; y: number; kind: TextoKind; children: React.ReactNode }) {
  return (
    <text x={x} y={y} className={TEXTO_CLASE[kind]} fill="currentColor">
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
  children,
}: {
  testId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  children: React.ReactNode;
}) {
  return (
    <g data-testid={testId} className="cursor-pointer">
      <rect className="s-graf-nodo" x={x} y={y} width={width} height={height} />
      <rect className="s-graf-nodo-marca" x={x} y={y} width={4} height={height} style={{ fill: color }} />
      {children}
    </g>
  );
}

// Cinta del diagrama: el degradado sale de dos tokens y la opacidad de la clase del sistema.
function Cinta({ d, gradiente, titulo }: { d: string; gradiente: string; titulo: string }) {
  return (
    <path d={d} fill={`url(#${gradiente})`} className="s-graf-cinta cursor-pointer">
      <title>{titulo}</title>
    </path>
  );
}

function Degradado({ id, desde, hasta }: { id: string; desde: string; hasta: string }) {
  return (
    <linearGradient id={id} x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stopColor={desde} />
      <stop offset="100%" stopColor={hasta} />
    </linearGradient>
  );
}

function FilaDesglose({ etiqueta, monto, serie, principal }: { etiqueta: string; monto: string; serie?: string; principal?: boolean }) {
  return (
    <div
      className={principal ? "flex items-center justify-between" : "flex items-center justify-between pl-2 border-l-2"}
      style={serie ? { borderColor: serie } : undefined}
    >
      <span className={principal ? "s-t-strong" : "s-t-sec"}>{etiqueta}</span>
      <span className={principal ? "s-t-num" : "s-t-num text-foreground"}>{monto}</span>
    </div>
  );
}

export function StudioSankeyModal({
  isOpen,
  onClose,
  data = CANONICAL_SANKEY_DATA,
}: StudioSankeyModalProps) {
  const { potencialTotal, efectivoCobrado, potencialPendiente } = data;

  return (
    <Dialog open={isOpen} onOpenChange={(abierto) => !abierto && onClose()}>
      <DialogContent
        layout="sections"
        size="xl"
        aria-labelledby="sankey-modal-title"
        data-testid="sankey-modal"
      >
        <DialogHeader>
          <DialogTitle id="sankey-modal-title" className="flex items-center gap-2">
            <BarChart3 className="s-ic s-ic-20" aria-hidden="true" />
            <span>Flujo de ingresos</span>
          </DialogTitle>
          <DialogDescription>
            Facturación potencial, cobrado y cuotas sin pagar por actividad
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-6">
          {/* Tarjetas de Resumen Rápido Superior */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <StudioKpi
              compact
              label="Facturación potencial total"
              value={formatearDinero(potencialTotal)}
              valueTestId="sankey-stat-potencial"
              subtitle="100 % de la cartera proyectada"
            />
            <StudioKpi
              compact
              label="Cobrado"
              value={formatearDinero(efectivoCobrado.total)}
              valueTestId="sankey-stat-cobrado"
              subtitle={`${formatearPorcentaje((efectivoCobrado.total / potencialTotal) * 100, 0)} cobrado`}
            />
            <StudioKpi
              compact
              label="Por cobrar"
              value={formatearDinero(potencialPendiente.total)}
              valueTestId="sankey-stat-pendiente"
              subtitle={`${formatearPorcentaje((potencialPendiente.total / potencialTotal) * 100, 0)} por cobrar en cartera`}
            />
          </div>

          {/* Diagrama de Sankey en SVG Nativo Liviano */}
          <Card className="p-4 overflow-x-auto" data-testid="sankey-diagram">
            <div className="min-w-[760px]">
              <div className="flex items-center justify-between pb-2 mb-2 border-b border-border s-t-label">
                <span>1. Origen</span>
                <span className="text-center">2. Estado</span>
                <span className="text-right">3. Desglose por actividad</span>
              </div>

              <svg
                viewBox="0 0 760 350"
                className="w-full h-auto max-h-[360px] select-none"
                role="img"
                aria-label="Diagrama de flujo de ingresos"
              >
                <defs>
                  <Degradado id="flow-potencial-cobrado" desde={COLOR_POTENCIAL} hasta={COLOR_COBRADO} />
                  <Degradado id="flow-potencial-pendiente" desde={COLOR_POTENCIAL} hasta={COLOR_PENDIENTE} />
                  <Degradado id="flow-cobrado-funcional" desde={COLOR_COBRADO} hasta={COLOR_FUNCIONAL} />
                  <Degradado id="flow-cobrado-boxeo" desde={COLOR_COBRADO} hasta={COLOR_BOXEO} />
                  <Degradado id="flow-cobrado-rutinas" desde={COLOR_COBRADO} hasta={COLOR_RUTINAS} />
                  <Degradado id="flow-pendiente-funcional" desde={COLOR_PENDIENTE} hasta={COLOR_FUNCIONAL} />
                  <Degradado id="flow-pendiente-boxeo" desde={COLOR_PENDIENTE} hasta={COLOR_BOXEO} />
                  <Degradado id="flow-pendiente-rutinas" desde={COLOR_PENDIENTE} hasta={COLOR_MORA} />
                </defs>

                {/* Cintas de Flujo (Ribbons) */}
                {/* Nivel 1 -> Nivel 2 */}
                <Cinta
                  d={createSankeyRibbon(175, 40, 252, 285, 40, 252)}
                  gradiente="flow-potencial-cobrado"
                  titulo={`Flujo: Potencial total ${FLECHA} Cobrado (${formatearDinero(efectivoCobrado.total)})`}
                />
                <Cinta
                  d={createSankeyRibbon(175, 252, 310, 285, 266, 320)}
                  gradiente="flow-potencial-pendiente"
                  titulo={`Flujo: Potencial total ${FLECHA} Por cobrar (${formatearDinero(potencialPendiente.total)})`}
                />

                {/* Nivel 2 -> Nivel 3 (Desde Cobrado) */}
                <Cinta
                  d={createSankeyRibbon(445, 40, 168, 555, 40, 168)}
                  gradiente="flow-cobrado-funcional"
                  titulo={`Cobrado ${FLECHA} Presencial Funcional (${formatearDinero(efectivoCobrado.presencial.funcional)})`}
                />
                <Cinta
                  d={createSankeyRibbon(445, 168, 210, 555, 174, 216)}
                  gradiente="flow-cobrado-boxeo"
                  titulo={`Cobrado ${FLECHA} Presencial Boxeo (${formatearDinero(efectivoCobrado.presencial.boxeo)})`}
                />
                <Cinta
                  d={createSankeyRibbon(445, 210, 252, 555, 222, 260)}
                  gradiente="flow-cobrado-rutinas"
                  titulo={`Cobrado ${FLECHA} Online Rutinas (${formatearDinero(efectivoCobrado.online.rutinas)})`}
                />

                {/* Nivel 2 -> Nivel 3 (Desde Pendiente) */}
                <Cinta
                  d={createSankeyRibbon(445, 266, 294, 555, 268, 290)}
                  gradiente="flow-pendiente-funcional"
                  titulo={`Pendiente ${FLECHA} Sin pagar, Funcional (${formatearDinero(potencialPendiente.desgloseActividad.funcional)})`}
                />
                <Cinta
                  d={createSankeyRibbon(445, 294, 307, 555, 294, 305)}
                  gradiente="flow-pendiente-boxeo"
                  titulo={`Pendiente ${FLECHA} Sin pagar, Boxeo (${formatearDinero(potencialPendiente.desgloseActividad.boxeo)})`}
                />
                <Cinta
                  d={createSankeyRibbon(445, 307, 320, 555, 309, 320)}
                  gradiente="flow-pendiente-rutinas"
                  titulo={`Pendiente ${FLECHA} Sin pagar, Rutina online (${formatearDinero(potencialPendiente.desgloseActividad.rutinas)})`}
                />

                {/* NODOS (Columnas de Bloques) */}

                {/* Columna 1: Potencial total */}
                <Nodo testId="sankey-node-potencial" x={20} y={40} width={155} height={270} color={COLOR_POTENCIAL}>
                  <Txt x={34} y={70} kind="titulo">Potencial total</Txt>
                  <Txt x={34} y={98} kind="cifra">{formatearDinero(potencialTotal)}</Txt>
                  <Txt x={34} y={122} kind="sec">100 % de la facturación</Txt>
                  <Txt x={34} y={140} kind="sec">Cartera activa completa</Txt>
                </Nodo>

                {/* Columna 2: Cobrado */}
                <Nodo testId="sankey-node-cobrado" x={285} y={40} width={160} height={212} color={COLOR_COBRADO}>
                  <Txt x={299} y={70} kind="titulo">Cobrado</Txt>
                  <Txt x={299} y={98} kind="cifra">{formatearDinero(efectivoCobrado.total)}</Txt>
                  <Txt x={299} y={122} kind="sec">80 % del potencial</Txt>
                  <Txt x={299} y={142} kind="sec">Presencial + Online</Txt>
                </Nodo>

                {/* Columna 2: Por cobrar */}
                <Nodo testId="sankey-node-pendiente" x={285} y={266} width={160} height={54} color={COLOR_PENDIENTE}>
                  <Txt x={299} y={286} kind="titulo">Por cobrar</Txt>
                  <Txt x={299} y={306} kind="cifra-sm">{formatearDinero(potencialPendiente.total)}</Txt>
                </Nodo>

                {/* Columna 3: Desglose Cobrado */}
                <Nodo testId="sankey-node-presencial-funcional" x={555} y={40} width={185} height={128} color={COLOR_FUNCIONAL}>
                  <Txt x={569} y={65} kind="titulo">Presencial · Funcional</Txt>
                  <Txt x={569} y={90} kind="cifra">{formatearDinero(efectivoCobrado.presencial.funcional)}</Txt>
                  <Txt x={569} y={110} kind="sec">Cuotas pagadas presenciales</Txt>
                </Nodo>

                <Nodo testId="sankey-node-presencial-boxeo" x={555} y={174} width={185} height={42} color={COLOR_BOXEO}>
                  <Txt x={569} y={192} kind="sec">Presencial · Boxeo</Txt>
                  <Txt x={569} y={208} kind="cifra-sm">{formatearDinero(efectivoCobrado.presencial.boxeo)}</Txt>
                </Nodo>

                <Nodo testId="sankey-node-online-rutinas" x={555} y={222} width={185} height={38} color={COLOR_RUTINAS}>
                  <Txt x={569} y={238} kind="sec">Online · Rutinas</Txt>
                  <Txt x={569} y={253} kind="cifra-sm">{formatearDinero(efectivoCobrado.online.rutinas)}</Txt>
                </Nodo>

                {/* Columna 3: Desglose Deudores Pendientes por Actividad */}
                <Nodo testId="sankey-node-pendiente-funcional" x={555} y={268} width={185} height={22} color={COLOR_FUNCIONAL}>
                  <Txt x={569} y={283} kind="sec">Sin pagar, Funcional: {formatearDinero(potencialPendiente.desgloseActividad.funcional)}</Txt>
                </Nodo>

                <Nodo testId="sankey-node-pendiente-boxeo" x={555} y={294} width={185} height={11} color={COLOR_BOXEO}>
                  <Txt x={569} y={303} kind="sec">Sin pagar, Boxeo: {formatearDinero(potencialPendiente.desgloseActividad.boxeo)}</Txt>
                </Nodo>

                <Nodo testId="sankey-node-pendiente-rutinas" x={555} y={309} width={185} height={11} color={COLOR_RUTINAS}>
                  <Txt x={569} y={318} kind="sec">Sin pagar, Rutina online: {formatearDinero(potencialPendiente.desgloseActividad.rutinas)}</Txt>
                </Nodo>
              </svg>
            </div>
          </Card>

          {/* Bloque Detallado Inferior: Cobrado Desagregado & Deudores por Actividad */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4" data-testid="sankey-summary">
            {/* Bloque Cobrado Desagregado */}
            <Card className="p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
                <span className="s-t-strong flex items-center gap-2">
                  <span className="s-dot s-dot--ok" aria-hidden="true" />
                  Cobrado: {formatearDinero(efectivoCobrado.total)}
                </span>
                <span className="s-t-sec text-success-soft-foreground">Cobranza</span>
              </div>

              <div className="space-y-2">
                {/* Presencial */}
                <div className="rounded-lg bg-muted p-2.5 space-y-1.5">
                  <FilaDesglose principal etiqueta="Presencial" monto={formatearDinero(efectivoCobrado.presencial.total)} />
                  <FilaDesglose etiqueta="Funcional" monto={formatearDinero(efectivoCobrado.presencial.funcional)} serie={COLOR_FUNCIONAL} />
                  <FilaDesglose etiqueta="Boxeo" monto={formatearDinero(efectivoCobrado.presencial.boxeo)} serie={COLOR_BOXEO} />
                </div>

                {/* Online */}
                <div className="rounded-lg bg-muted p-2.5 space-y-1.5">
                  <FilaDesglose principal etiqueta="Online" monto={formatearDinero(efectivoCobrado.online.total)} />
                  <FilaDesglose etiqueta="Rutinas" monto={formatearDinero(efectivoCobrado.online.rutinas)} serie={COLOR_RUTINAS} />
                </div>
              </div>
            </Card>

            {/* Bloque Pendiente: Desglose de cuotas sin pagar por Actividad */}
            <Card className="p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
                <span className="s-t-strong flex items-center gap-2">
                  <span className="s-dot s-dot--aviso" aria-hidden="true" />
                  Por cobrar: {formatearDinero(potencialPendiente.total)}
                </span>
                <span className="s-t-sec text-warning-soft-foreground">Desglose de cuotas sin pagar</span>
              </div>

              <div className="space-y-2">
                {/* Desglose de deudores por actividad */}
                <div className="grid grid-cols-3 gap-1.5 text-center">
                  <div className="rounded-lg bg-muted p-1.5">
                    <span className="s-t-sec block">Funcional</span>
                    <span className="s-t-num block">{formatearDinero(potencialPendiente.desgloseActividad.funcional)}</span>
                  </div>
                  <div className="rounded-lg bg-muted p-1.5">
                    <span className="s-t-sec block">Boxeo</span>
                    <span className="s-t-num block">{formatearDinero(potencialPendiente.desgloseActividad.boxeo)}</span>
                  </div>
                  <div className="rounded-lg bg-muted p-1.5">
                    <span className="s-t-sec block">Rutinas</span>
                    <span className="s-t-num block">{formatearDinero(potencialPendiente.desgloseActividad.rutinas)}</span>
                  </div>
                </div>

                {/* Lista de deudores */}
                <div className="rounded-lg bg-muted p-2 space-y-1">
                  <span className="s-t-sec block mb-1">Alumnos con la cuota vencida:</span>
                  {potencialPendiente.deudores.map((deudor) => (
                    <div key={deudor.id} className="flex items-center justify-between gap-2 py-1 px-1.5">
                      <div className="flex items-center gap-2">
                        <span className="s-t-strong">{deudor.nombre}</span>
                        <Chip variant="neutral">
                          {deudor.actividad === "RUTINAS" ? "Rutina online" : deudor.actividad}
                        </Chip>
                      </div>
                      <div className="text-right">
                        <span className="s-t-num text-foreground">{formatearDinero(deudor.monto)}</span>
                        {deudor.diasAtraso && (
                          <span className="s-t-sec text-warning-soft-foreground ml-1">({deudor.diasAtraso}d)</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </Card>
          </div>
        </DialogBody>

        <DialogFooter>
          <StudioButton type="button" variant="outline" onClick={onClose} data-testid="close-sankey-modal">
            Cerrar
          </StudioButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
