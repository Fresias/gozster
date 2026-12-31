import * as React from "react";
import { IconButton } from "@/components/ui/icon-button";
import { ChevronDown, GripVertical, Maximize2, Minus, Plus } from "@/components/ui/icons";
import { formatearPorcentaje } from "@/lib/formato";

export interface IslaCardShellProps {
  id: string;
  title: string;
  meta?: React.ReactNode;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  /** Control a la derecha del título (pestañas). Con él, la insignia queda junto al título. */
  accion?: React.ReactNode;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  isCanvasMode?: boolean;
  isDragTarget?: boolean;
  onDragStart?: (e: React.DragEvent) => void;
  onDragOver?: (e: React.DragEvent) => void;
  onDragLeave?: (e: React.DragEvent) => void;
  onDrop?: (e: React.DragEvent) => void;
  compactSummary?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  onMenuClick?: () => void;
  dataTestId?: string;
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

export function IslaCardShell({
  id,
  title,
  meta,
  icon: _icon,
  badge,
  accion,
  isCollapsed,
  onToggleCollapse,
  isCanvasMode = false,
  isDragTarget = false,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  compactSummary,
  children,
  className = "",
  dataTestId,
  onMoveUp,
  onMoveDown,
  onMoveLeft,
  onMoveRight,
  onSeparateRow,
  onResizeWidth,
  currentWidth,
  isSharedRow = false,
  onHide: _onHide,
  canMoveUp = true,
  canMoveDown = true,
  canMoveLeft = false,
  canMoveRight = false,
}: IslaCardShellProps) {
  const handleHandleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowUp" && canMoveUp && onMoveUp) {
      e.preventDefault();
      onMoveUp();
    } else if (e.key === "ArrowDown" && canMoveDown && onMoveDown) {
      e.preventDefault();
      onMoveDown();
    } else if (e.key === "ArrowLeft" && canMoveLeft && onMoveLeft) {
      e.preventDefault();
      onMoveLeft();
    } else if (e.key === "ArrowRight" && canMoveRight && onMoveRight) {
      e.preventDefault();
      onMoveRight();
    }
  };

  return (
    <div
      data-testid={dataTestId || `isla-${id}`}
      id={`isla-${id}`}
      draggable={isCanvasMode}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className={`s-card group relative text-card-foreground ${
        isDragTarget
          ? "border-2 border-primary bg-accent"
          : isCanvasMode
          ? "border-dashed border-input cursor-grab active:cursor-grabbing"
          : "border-border"
      } ${className}`}
    >
      {/* Barra de inserción del destino de arrastre (M15, sin pulso) */}
      {isDragTarget && (
        <div
          data-testid={`isla-drop-zone-${id}`}
          className="absolute inset-x-0 -top-2 h-0.5 rounded-full bg-primary"
        />
      )}

      {/* Cabezal de la isla */}
      <div className={`s-isla-cab ${accion ? "s-isla-cab--accion" : ""}`}>
        <div className="flex min-w-0 items-center gap-2">
          {isCanvasMode && (
            <IconButton
              variant="ghost"
              size="sm"
              aria-label={`Arrastrar panel ${title}`}
              data-testid={`drag-handle-${id}`}
              title="Arrastrá el panel o usá las flechas del teclado para reordenarlo"
              onKeyDown={handleHandleKeyDown}
              className="shrink-0"
            >
              <GripVertical className="s-ic s-ic-20" aria-hidden="true" />
            </IconButton>
          )}

          <div className="s-isla-cab__tit flex min-w-0 flex-wrap items-baseline gap-2">
            {/* Con id y foco por código: adonde llega quien viene de otro panel (`irAPanel`). */}
            <h2 id={`isla-${id}-titulo`} tabIndex={-1} className="s-t-bs truncate text-foreground">{title}</h2>
            {meta && <span className="s-t-sec min-w-0 tabular-nums text-subtle-foreground" title={typeof meta === "string" ? meta : undefined}>{meta}</span>}
            {badge && accion && <div className="shrink-0 self-center">{badge}</div>}
          </div>

          <IconButton
            variant="ghost"
            size="sm"
            onClick={onToggleCollapse}
            aria-label={isCollapsed ? `Expandir panel ${title}` : `Colapsar panel ${title}`}
            aria-expanded={!isCollapsed}
            data-testid={`collapse-btn-${id}`}
            data-discreto={!isCollapsed && !isCanvasMode}
            title={isCollapsed ? "Expandir panel" : "Colapsar panel"}
            className="s-isla-plegar shrink-0"
          >
            <ChevronDown
              className={`s-ic s-ic-16 ${isCollapsed ? "" : "rotate-180"}`}
              aria-hidden="true"
            />
          </IconButton>
        </div>

        {/* A la derecha: insignia o pestañas, y el ancho en Personalizar */}
        <div className="flex min-w-0 max-w-full items-center gap-2 empty:hidden">
          {!accion && badge}
          {!isCollapsed && accion}
          {isCanvasMode && isSharedRow && onResizeWidth && (
            <div className="s-grupo-btn items-center gap-1 border border-input px-1">
              <IconButton
                variant="ghost"
                size="sm"
                onClick={() => onResizeWidth(-5)}
                disabled={(currentWidth ?? 50) <= 25}
                data-testid={`resize-dec-${id}`}
                aria-label="Reducir ancho en la fila (-5%)"
                title="Reducir ancho en la fila (-5%)"
              >
                <Minus className="s-ic s-ic-16" aria-hidden="true" />
              </IconButton>
              <span className="s-t-num select-none px-1 text-foreground">{formatearPorcentaje(currentWidth ?? 50, 0)}</span>
              <IconButton
                variant="ghost"
                size="sm"
                onClick={() => onResizeWidth(+5)}
                disabled={(currentWidth ?? 50) >= 75}
                data-testid={`resize-inc-${id}`}
                aria-label="Aumentar ancho en la fila (+5%)"
                title="Aumentar ancho en la fila (+5%)"
              >
                <Plus className="s-ic s-ic-16" aria-hidden="true" />
              </IconButton>
              {onSeparateRow && (
                <IconButton
                  variant="ghost"
                  size="sm"
                  onClick={onSeparateRow}
                  data-testid={`separate-row-${id}`}
                  aria-label="Expandir a todo el ancho"
                  title="Expandir a todo el ancho"
                >
                  <Maximize2 className="s-ic s-ic-16" aria-hidden="true" />
                </IconButton>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Resumen compacto cuando está colapsada (sin desmontar estado) */}
      <div
        className={`s-t-sec px-5 pb-4 text-muted-foreground ${isCollapsed ? "block" : "hidden"}`}
        data-testid={`isla-collapsed-summary-${id}`}
      >
        {compactSummary || <span>Panel colapsado. Hacé clic para ver los detalles.</span>}
      </div>

      {/* Cuerpo principal: queda montado al plegar */}
      <div className={isCollapsed ? "hidden" : "block"}>{children}</div>
    </div>
  );
}
