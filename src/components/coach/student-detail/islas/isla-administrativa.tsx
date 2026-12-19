import * as React from "react";
import { IslaCardShell } from "./isla-card-shell";
import { Badge } from "@/components/ui/badge";
import { Collapsible } from "@/components/ui/collapsible";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CreditCard, ClipboardList, MessageSquare, Settings } from "@/components/ui/icons";
import { StudioButton } from "@/components/coach/glass";
import type { KpisNegocio } from "@/lib/kpis-negocio";
import { MontoOculto } from "@/components/coach/monto-oculto";

/** GOZS-1586: una fila por actividad contratada (una suscripción por actividad, sin combos). */
export interface ActividadMembresia {
  /** Clave estable (id de la contratación). */
  id: string;
  /** FUNCIONAL | BOXEO | RUTINAS, o el nombre del plan si la contratación no tiene actividad. */
  actividad: string;
  nombre: string;
  /** Fecha ya formateada para mostrar; null si la contratación no tiene vencimiento. */
  vencimiento: string | null;
}

export interface IslaAdministrativaProps {
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  isCanvasMode?: boolean;
  isDragTarget?: boolean;
  onDragStart?: (e: React.DragEvent) => void;
  onDragOver?: (e: React.DragEvent) => void;
  onDragLeave?: (e: React.DragEvent) => void;
  onDrop?: (e: React.DragEvent) => void;
  // Sub-bloques administrativos
  suscripcionNode?: React.ReactNode;
  historialPagosNode?: React.ReactNode;
  contratacionNode?: React.ReactNode;
  clasesFijasNode?: React.ReactNode;
  chatResponsableNode?: React.ReactNode;
  entrenadorApoyoNode?: React.ReactNode;
  nivelVistaNode?: React.ReactNode;
  cuestionarioNode?: React.ReactNode;
  accesoNode?: React.ReactNode;
  /** Cuando es true (entrenador de apoyo sin permiso $), oculta membresía, pagos y cobros. */
  ocultarFinanzas?: boolean;
  // Datos específicos de Membresía (alineados con KpisNegocio y visual del PDF pág. 5)
  planActivo?: string;
  monto?: number | string;
  fechaVencimiento?: string | Date;
  estadoCobro?: "AL_DIA" | "PAGADO" | "PENDIENTE" | "VENCIDO" | string;
  detalleCobro?: string;
  kpisNegocio?: KpisNegocio;
  onRegistrarPago?: () => void;
  onAsignarPlan?: () => void;
  /** GOZS-1586: actividades con su vencimiento (encabezado y resumen). */
  actividadesMembresia?: ActividadMembresia[];
  /** GOZS-1586: abre «Agregar actividad» (mismo selector y plan sugerido del alta). */
  onAgregarActividad?: () => void;
  onVerHistorialPagos?: () => void;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onMoveLeft?: () => void;
  onMoveRight?: () => void;
  onSeparateRow?: () => void;
  onResizeWidth?: (delta: number) => void;
  currentWidth?: number;
  isSharedRow?: boolean;
  onHide?: () => void;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  canMoveLeft?: boolean;
  canMoveRight?: boolean;
}

export function IslaAdministrativa({
  isCollapsed,
  onToggleCollapse,
  isCanvasMode = false,
  isDragTarget = false,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  suscripcionNode,
  historialPagosNode,
  contratacionNode,
  clasesFijasNode,
  chatResponsableNode,
  entrenadorApoyoNode,
  nivelVistaNode,
  cuestionarioNode,
  accesoNode,
  ocultarFinanzas = false,
  planActivo,
  monto,
  fechaVencimiento,
  estadoCobro,
  detalleCobro,
  kpisNegocio,
  onRegistrarPago,
  onAsignarPlan,
  actividadesMembresia = [],
  onAgregarActividad,
  onVerHistorialPagos,
  onMoveUp,
  onMoveDown,
  onMoveLeft,
  onMoveRight,
  onSeparateRow,
  onResizeWidth,
  currentWidth,
  isSharedRow,
  onHide,
  canMoveUp,
  canMoveDown,
  canMoveLeft,
  canMoveRight,
}: IslaAdministrativaProps) {
  const [activeTab, setActiveTab] = React.useState<"pagos" | "contratacion" | "atencion" | "config">(
    ocultarFinanzas ? "atencion" : "pagos",
  );

  React.useEffect(() => {
    if (ocultarFinanzas && (activeTab === "pagos" || activeTab === "contratacion")) {
      setActiveTab("atencion");
    }
  }, [ocultarFinanzas, activeTab]);

  // OPT-03: el panel de clases fijas pide sus datos al montarse; se monta recién la primera vez que su
  // pestaña queda a la vista (gestión desplegada y pestaña activa) y después queda montado.
  const [gestionAbierta, setGestionAbierta] = React.useState(false);
  const [clasesFijasVistas, setClasesFijasVistas] = React.useState(false);
  const pestanaClasesFijas = ocultarFinanzas ? "config" : "contratacion";
  React.useEffect(() => {
    if (gestionAbierta && activeTab === pestanaClasesFijas) setClasesFijasVistas(true);
  }, [gestionAbierta, activeTab, pestanaClasesFijas]);
  const clasesFijas = clasesFijasVistas ? clasesFijasNode : null;

  const tienePlan = Boolean(planActivo && planActivo.trim().length > 0 && planActivo !== "Sin plan asignado");
  const displayPlanActivo = tienePlan ? planActivo! : "Sin plan asignado";

  const displayMonto = React.useMemo(() => {
    if (typeof monto === "number") {
      return `$${monto.toLocaleString("es-AR")}`;
    }
    if (monto && monto.trim().length > 0) {
      return monto;
    }
    return tienePlan ? "" : "—";
  }, [monto, tienePlan]);

  // Alineación con KpisNegocio: verificar si es mora, al día, pendiente o sin plan
  const estadoNormalizado = (estadoCobro || (tienePlan ? "PENDIENTE" : "SIN_PLAN")).toUpperCase();
  const esSinPlan = !tienePlan && estadoNormalizado === "SIN_PLAN";
  const esVencido = estadoNormalizado === "VENCIDO" || estadoNormalizado === "MOROSO";
  const esPendiente = estadoNormalizado === "PENDIENTE" || estadoNormalizado === "POR_VENCER";

  const displayDetalleCobro = React.useMemo(() => {
    if (detalleCobro) return detalleCobro;
    if (esSinPlan) {
      return "Sin cobros ni suscripción activa";
    }
    const vencStr = typeof fechaVencimiento === "string" && fechaVencimiento.trim().length > 0 ? fechaVencimiento : "";
    if (esVencido) {
      return vencStr ? `Cuota vencida · venció ${vencStr}` : "Cuota vencida";
    }
    if (esPendiente) {
      return vencStr ? `Pendiente de cobro · vence ${vencStr}` : "Pendiente de cobro";
    }
    return vencStr ? `Pagado · vence ${vencStr}` : "Cuota al día";
  }, [detalleCobro, fechaVencimiento, esSinPlan, esVencido, esPendiente]);

  const estadoBadge = React.useMemo(() => {
    if (esSinPlan) {
      return {
        texto: "Sin plan",
        variant: "neutral" as const,
      };
    }
    if (esVencido) {
      return {
        texto: "Vencido",
        variant: "destructive" as const,
      };
    }
    if (esPendiente) {
      return {
        texto: "Pendiente",
        variant: "warning" as const,
      };
    }
    return {
      texto: "Al día",
      variant: "success" as const,
    };
  }, [esSinPlan, esVencido, esPendiente]);

  return (
    <IslaCardShell
      id="administracion"
      dataTestId="isla-administrativa"
      title={ocultarFinanzas ? "Gestión y Staff" : "Membresía"}
      badge={
        ocultarFinanzas ? (
          <Badge
            variant="outline"
            data-testid="badge-solo-entrenamiento"
          >
            Solo entrenamiento
          </Badge>
        ) : (
          /* GOZS-1586: los badges de cada actividad van a la derecha de la píldora de estado. */
          <div className="flex flex-wrap items-center justify-end gap-1.5" data-testid="membresia-encabezado-badges">
            <Badge
              variant={estadoBadge.variant}
              data-testid="badge-estado-cobro"
            >
              {estadoBadge.texto}
            </Badge>
            {actividadesMembresia.map((a) => (
              <Badge key={a.id} variant="outline" data-testid={`badge-actividad-${a.actividad}`}>
                {a.nombre}
              </Badge>
            ))}
          </div>
        )
      }
      isCollapsed={isCollapsed}
      onToggleCollapse={onToggleCollapse}
      isCanvasMode={isCanvasMode}
      isDragTarget={isDragTarget}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onMoveUp={onMoveUp}
      onMoveDown={onMoveDown}
      onMoveLeft={onMoveLeft}
      onMoveRight={onMoveRight}
      onSeparateRow={onSeparateRow}
      onResizeWidth={onResizeWidth}
      currentWidth={currentWidth}
      isSharedRow={isSharedRow}
      onHide={onHide}
      canMoveUp={canMoveUp}
      canMoveDown={canMoveDown}
      canMoveLeft={canMoveLeft}
      canMoveRight={canMoveRight}
      compactSummary={
        ocultarFinanzas ? (
          <div className="flex items-center justify-between">
            <span className="truncate">Membresía · sin permiso para ver montos</span>
            <MontoOculto className="shrink-0" testId="membresia-monto-oculto-resumen" />
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <span className="truncate">{displayPlanActivo} · {estadoBadge.texto}</span>
            <span className="s-t-num shrink-0 text-foreground">{displayMonto}</span>
          </div>
        )
      }
    >
      <div className="p-4 space-y-4">
        {ocultarFinanzas && (
          /* GOZS-1412: sin permiso financiero la base no devuelve cuotas, pagos ni membresías. */
          <div data-testid="isla-membresia-oculta" className="flex items-start justify-between gap-2">
            <div className="space-y-1">
              <p className="s-t-strong m-0 text-foreground">Cuota y pagos</p>
              <p className="s-t-sec m-0 text-muted-foreground">
                Sin permiso para ver montos. Lo habilita el administrador.
              </p>
            </div>
            <MontoOculto className="s-t-num shrink-0" testId="membresia-monto-oculto" />
          </div>
        )}
        {!ocultarFinanzas && (
        /* Resumen de membresía (objetivo Ficha.html): plan y monto, detalle del último pago, acciones */
        <div data-testid="isla-membresia-resumen" className="space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1">
              <p
                className="s-t-strong m-0 text-foreground"
                data-testid="membresia-plan-activo"
              >
                {displayPlanActivo}
              </p>
              <p
                className="s-t-sec m-0 text-muted-foreground"
                data-testid="membresia-vencimiento-estado"
              >
                {displayDetalleCobro}
              </p>
            </div>
            {displayMonto && (
              <span
                className="s-t-num shrink-0 text-foreground"
                data-testid="membresia-monto"
              >
                {displayMonto}
              </span>
            )}
          </div>

          {actividadesMembresia.length > 0 && (
            <ul className="m-0 grid list-none gap-1.5 p-0" data-testid="membresia-actividades">
              {actividadesMembresia.map((a) => (
                <li
                  key={a.id}
                  className="flex items-center justify-between gap-2"
                  data-testid={`membresia-actividad-${a.actividad}`}
                >
                  <span className="s-t-strong truncate text-foreground">{a.nombre}</span>
                  <span className="s-t-sec shrink-0 text-muted-foreground" data-testid={`membresia-actividad-vence-${a.actividad}`}>
                    {a.vencimiento ? `Vence ${a.vencimiento}` : "Sin vencimiento"}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {onAgregarActividad && (
            <StudioButton
              type="button"
              variant="outline"
              size="sm"
              className="w-full"
              onClick={onAgregarActividad}
              data-testid="btn-agregar-actividad"
            >
              Agregar actividad
            </StudioButton>
          )}

          <div className="grid grid-cols-2 items-center gap-2">
            {esSinPlan && onAsignarPlan ? (
              <StudioButton
                type="button"
                variant="default"
                size="sm"
                onClick={onAsignarPlan}
                data-testid="btn-asignar-plan-desde-membresia"
              >
                Asignar plan
              </StudioButton>
            ) : (
              <StudioButton
                type="button"
                variant="outline"
                size="sm"
                onClick={onRegistrarPago}
                data-testid="btn-registrar-pago"
              >
                Registrar pago
              </StudioButton>
            )}
            <StudioButton
              variant="link"
              onClick={() => {
                if (onVerHistorialPagos) onVerHistorialPagos();
                setActiveTab("pagos");
              }}
              data-testid="btn-historial-pagos"
            >
              Historial
            </StudioButton>
          </div>
        </div>
        )}

        {entrenadorApoyoNode}

        {/* Gestión ampliada (contratación, staff y nivel de vista) fuera de la vista principal */}
        <Collapsible
          title={ocultarFinanzas ? "Más gestión de staff y seguimiento" : "Más gestión de la membresía"}
          className="border-t border-border pt-3"
          onOpenChange={setGestionAbierta}
        >
        <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as typeof activeTab)} className="mt-3">
          <TabsList className="flex-wrap border-b border-border pb-2">
            {!ocultarFinanzas && (
              <>
                <TabsTrigger value="pagos">
                  <CreditCard className="s-ic s-ic-16" aria-hidden="true" /> Cuota &amp; Historial
                </TabsTrigger>
                <TabsTrigger value="contratacion">
                  <ClipboardList className="s-ic s-ic-16" aria-hidden="true" /> Contratación &amp; Renovación
                </TabsTrigger>
              </>
            )}
            <TabsTrigger value="atencion">
              <MessageSquare className="s-ic s-ic-16" aria-hidden="true" /> Staff &amp; Chat
            </TabsTrigger>
            <TabsTrigger value="config">
              <Settings className="s-ic s-ic-16" aria-hidden="true" /> Nivel de Vista &amp; Anamnesis
            </TabsTrigger>
          </TabsList>
        </Tabs>

        {/* Tab 1: Pagos y Suscripción */}
        {!ocultarFinanzas && (
          <div className={activeTab === "pagos" ? "space-y-4" : "hidden"}>
            {suscripcionNode}
            {historialPagosNode}
          </div>
        )}

        {/* Tab 2: Contratación */}
        {!ocultarFinanzas && (
          <div className={activeTab === "contratacion" ? "space-y-4" : "hidden"}>
            {contratacionNode}
            {clasesFijas}
          </div>
        )}

        {/* Tab 3: Staff y Chat */}
        <div className={activeTab === "atencion" ? "space-y-4" : "hidden"}>
          {chatResponsableNode}
        </div>

        {/* Tab 4: Configuración y Cuestionario */}
        <div className={activeTab === "config" ? "space-y-4" : "hidden"}>
          {ocultarFinanzas && clasesFijas}
          {nivelVistaNode}
          {cuestionarioNode}
          {accesoNode}
        </div>
        </Collapsible>
      </div>
    </IslaCardShell>
  );
}
