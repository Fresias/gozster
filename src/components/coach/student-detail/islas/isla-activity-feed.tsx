import * as React from "react";
import { IslaCardShell } from "./isla-card-shell";
import { EmptyState } from "@/components/ui/empty-state";
import {
  AlertTriangle,
  ArrowRightLeft,
  ChevronRight,
  CreditCard,
  Dumbbell,
  MessageSquare,
} from "@/components/ui/icons";
import { CargarMas } from "@/components/coach/cargar-mas";
import { ErrorSeccion } from "@/components/coach/error-seccion";
import { StudioButton, StudioIconButton } from "@/components/coach/glass";

export interface ActivityFeedItem {
  id: string;
  tipo: "pago" | "sesion" | "molestia" | "sustitucion" | "chat" | "rutina";
  titulo: string;
  detalle: string;
  fechaGrupo: "HOY" | "AYER" | "ESTA SEMANA" | "ANTERIORES";
  horaOFecha: string;
}

export interface IslaActivityFeedProps {
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  isRailCollapsed: boolean;
  onToggleRail: () => void;
  isCanvasMode?: boolean;
  isDragTarget?: boolean;
  onDragStart?: (e: React.DragEvent) => void;
  onDragOver?: (e: React.DragEvent) => void;
  onDragLeave?: (e: React.DragEvent) => void;
  onDrop?: (e: React.DragEvent) => void;
  items?: ActivityFeedItem[];
  /** Hay sesiones más viejas sin traer: la ficha solo carga las últimas. */
  hayMas?: boolean;
  cargandoMas?: boolean;
  errorMas?: boolean;
  onCargarMas?: () => void;
  chatPanelNode?: React.ReactNode;
  historialPagosNode?: React.ReactNode;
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

/** Eventos a la vista antes de «Ver toda la actividad». */
const EVENTOS_VISIBLES = 4;

export function IslaActivityFeed({
  isCollapsed,
  onToggleCollapse,
  isRailCollapsed,
  onToggleRail,
  isCanvasMode = false,
  isDragTarget = false,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  items = [],
  hayMas = false,
  cargandoMas = false,
  errorMas = false,
  onCargarMas,
  chatPanelNode,
  historialPagosNode,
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
}: IslaActivityFeedProps) {
  const [verTodo, setVerTodo] = React.useState(false);
  const visibles = React.useMemo(() => (verTodo ? items : items.slice(0, EVENTOS_VISIBLES)), [items, verTodo]);

  const groups = React.useMemo(() => {
    const ordenGrupos: ("HOY" | "AYER" | "ESTA SEMANA" | "ANTERIORES")[] = [
      "HOY",
      "AYER",
      "ESTA SEMANA",
      "ANTERIORES",
    ];
    return ordenGrupos
      .map((g) => ({
        nombre: g,
        items: visibles.filter((item) => item.fechaGrupo === g),
      }))
      .filter((g) => g.items.length > 0);
  }, [visibles]);

  const getTipoIcon = (tipo: ActivityFeedItem["tipo"]) => {
    switch (tipo) {
      case "pago":
        return (
          <span
            role="img"
            aria-label="Pago confirmado"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-success-soft text-success-soft-foreground"
          >
            <CreditCard className="s-ic s-ic-16" aria-hidden="true" />
          </span>
        );
      case "sesion":
        return (
          <span
            role="img"
            aria-label="Sesión completada"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-neutral-soft text-neutral-soft-foreground"
          >
            <Dumbbell className="s-ic s-ic-16" aria-hidden="true" />
          </span>
        );
      case "molestia":
        return (
          <span
            role="img"
            aria-label="Alerta de dolor"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-warning-soft text-warning-soft-foreground"
          >
            <AlertTriangle className="s-ic s-ic-16" aria-hidden="true" />
          </span>
        );
      case "sustitucion":
      case "rutina":
        return (
          <span
            role="img"
            aria-label="Cambio de rutina"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-neutral-soft text-neutral-soft-foreground"
          >
            <ArrowRightLeft className="s-ic s-ic-16" aria-hidden="true" />
          </span>
        );
      case "chat":
        return (
          <span
            role="img"
            aria-label="Mensaje enviado"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-accent text-accent-foreground"
          >
            <MessageSquare className="s-ic s-ic-16" aria-hidden="true" />
          </span>
        );
    }
  };

  // Si está replegado a riel lateral de 56px:
  if (isRailCollapsed) {
    return (
      <div
        data-testid="activity-feed-rail"
        className="s-card w-14 shrink-0 flex flex-col items-center gap-3 border border-border p-2 py-4"
      >
        <StudioIconButton
          variant="outline"
          size="sm"
          onClick={onToggleRail}
          data-testid="toggle-collapse-feed"
          aria-label="Expandir la actividad"
          title="Expandir la actividad"
        >
          <ChevronRight className="s-ic s-ic-20" aria-hidden="true" />
        </StudioIconButton>

        <div className="my-1 h-px w-8 bg-border" />

        <div className="flex flex-col gap-2.5 items-center">
          {items.slice(0, 5).map((item) => (
            <div
              key={item.id}
              title={`${item.titulo}: ${item.detalle}`}
              className="flex"
            >
              {getTipoIcon(item.tipo)}
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <IslaCardShell
      id="activity_feed"
      dataTestId="isla-activity-feed"
      title="Actividad"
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
        <div className="flex items-center justify-between">
          <span className="tabular-nums">{hayMas ? `Actividad (últimos ${items.length} eventos)` : `Actividad (${items.length} eventos registrados)`}</span>
        </div>
      }
    >
      <div className="s-isla-cuerpo space-y-3">
        {items.length === 0 ? (
          <EmptyState size="compact" bordered={false} title="Todavía no hay actividad registrada." />
        ) : (
          /* Lista cronológica (objetivo Ficha.html): punto de color por tipo, título, detalle y hora */
          <div className="flex flex-col gap-3">
            {groups.map((group) => (
              <ul key={group.nombre} data-testid="activity-feed-date-group" className="m-0 flex list-none flex-col gap-3 p-0">
                {group.items.map((item) => (
                  <li key={item.id} data-testid="activity-feed-event-item" className="flex items-start gap-3">
                    <span
                      aria-hidden="true"
                      className={`mt-2 h-2 w-2 shrink-0 rounded-full ${
                        item.tipo === "molestia"
                          ? "bg-warning"
                          : item.tipo === "pago"
                          ? "bg-success"
                          : item.tipo === "sesion"
                          ? "bg-primary"
                          : "bg-subtle-foreground"
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="s-t-strong m-0 text-foreground">{item.titulo}</p>
                      <p className="s-t-sec m-0 text-muted-foreground">{item.detalle}</p>
                    </div>
                    <span className="s-t-sec shrink-0 tabular-nums text-subtle-foreground">{item.horaOFecha}</span>
                  </li>
                ))}
              </ul>
            ))}
          </div>
        )}

        {verTodo && hayMas && onCargarMas &&
          (errorMas ? (
            <ErrorSeccion
              titulo="No pudimos traer más actividad."
              detalle={null}
              onReintentar={onCargarMas}
              reintentando={cargandoMas}
              data-testid="activity-feed-error-mas"
            />
          ) : (
            <CargarMas
              que="actividad"
              className="px-0 py-0"
              onCargar={onCargarMas}
              cargando={cargandoMas}
              testIdBoton="activity-feed-cargar-mas"
            />
          ))}

        {(items.length > EVENTOS_VISIBLES || isCanvasMode) && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            {items.length > EVENTOS_VISIBLES && (
              <StudioButton
                variant="link"
                size="sm"
                onClick={() => setVerTodo((v) => !v)}
                aria-expanded={verTodo}
                data-testid="activity-feed-ver-todo"
              >
                {verTodo ? "Ver menos" : "Ver toda la actividad"}
              </StudioButton>
            )}
            {/* Repliegue a riel de 56 px: es parte de la disposición, así que vive en Personalizar. */}
            {isCanvasMode && (
              <StudioButton
                variant="link"
                size="sm"
                onClick={onToggleRail}
                data-testid="toggle-collapse-feed"
                aria-label="Colapsar: plegar al costado"
              >
                Plegar al costado
              </StudioButton>
            )}
          </div>
        )}

        {/* Historial de pagos embebido para preservar compatibilidad */}
        {historialPagosNode}

        {/* Atención y Chat GOZS embebido para preservar compatibilidad */}
        {chatPanelNode}
      </div>
    </IslaCardShell>
  );
}
