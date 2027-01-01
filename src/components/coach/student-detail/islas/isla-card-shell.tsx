import * as React from "react";
import { ViewTransition } from "react";
import { CargaFichaContexto } from "@/components/coach/student-detail/carga-ficha-contexto";
import { LienzoFichaContexto } from "@/components/coach/student-detail/lienzo-ficha-contexto";
import { IconButton } from "@/components/ui/icon-button";
import { StudioButton } from "@/components/coach/glass";
import { AlertTriangle, ChevronDown, CloudOff } from "@/components/ui/icons";
import { PanelAncho, PanelAsa, PanelQuitar } from "@/components/ui/panel-controles";
import { Skeleton } from "@/components/ui/skeleton";
import { textoDeFalla, TIPO_REVELA, type FuenteFicha } from "@/lib/ficha-carga";

/** Id de la ayuda de teclado del aviso de Personalizar (la ficha): el asa la usa de descripción. */
export const AYUDA_PANELES_TECLADO_ID = "ayuda-paneles-teclado";

/** Silueta → contenido: solo con la Transition `revela` (el resto de los cambios del panel no se anima). */
const REVELA_CUERPO = { [TIPO_REVELA]: "s-vt-revela", default: "none" };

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
  /** Lo mismo que `onResizeWidth(1)`: el panel pasa a ocupar las dos columnas. El encabezado usa `onResizeWidth`. */
  onSeparateRow?: () => void;
  /** Cambia el ancho: positivo, entero (las dos columnas); negativo, medio (su columna). */
  onResizeWidth?: (delta: number) => void;
  /** Ancho en por ciento de la ficha: 100 es entero; menos, medio. */
  currentWidth?: number;
  /** El panel comparte la fila con la otra columna (es medio). Dato del lienzo; el encabezado lee `currentWidth`. */
  isSharedRow?: boolean;
  /** Quita el panel de la ficha (se vuelve a poner desde «Agregar» o desde «Personalizar paneles»). */
  onHide?: () => void;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  canMoveLeft?: boolean;
  canMoveRight?: boolean;
  /**
   * De qué fuentes de la ficha sale lo que muestra (`src/lib/ficha-carga.ts`). Sin esto valen las de su id
   * (por defecto, `ficha_alumno`): el panel tiene silueta y falla sin escribir nada. Un panel que lee por su
   * cuenta pasa `[]` y muestra siempre su contenido.
   */
  fuentes?: readonly FuenteFicha[];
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
  onSeparateRow: _onSeparateRow,
  onResizeWidth,
  currentWidth,
  isSharedRow: _isSharedRow,
  onHide,
  canMoveUp = true,
  canMoveDown = true,
  canMoveLeft = false,
  canMoveRight = false,
  fuentes,
}: IslaCardShellProps) {
  // Qué panel está levantado y qué hace un toque en el asa: lo da la ficha. Fuera de ella no hay lienzo.
  const lienzo = React.useContext(LienzoFichaContexto);
  const levantado = isCanvasMode && lienzo?.levantadoId === id;
  const esEntero = (currentWidth ?? 0) >= 100;

  // Carga de la ficha por fuente de datos: mientras la fuente de este panel no llegó por primera vez va su
  // silueta, y si falló, la falla con «Reintentar». Lo decide la ficha; fuera de ella siempre va el contenido.
  const carga = React.useContext(CargaFichaContexto);
  const vista = carga?.vistaDe(id, fuentes) ?? null;
  const silueta = vista?.tipo === "silueta";
  const falla = vista?.tipo === "falla" ? vista : null;
  const conContenido = !silueta && !falla;
  const textoFalla = falla ? textoDeFalla(falla.fuente, falla.sinAcceso, title) : null;
  const sinConexion = carga?.sinConexion === true;
  const altoReservado = conContenido ? undefined : carga?.altoDe(id);

  // Con el contenido a la vista se recuerda cuánto mide el cuerpo: es el alto que reserva la próxima silueta.
  const cuerpoRef = React.useRef<HTMLDivElement>(null);
  const alMedir = carga?.alMedir;
  React.useEffect(() => {
    const cuerpo = cuerpoRef.current;
    if (!alMedir || !conContenido || isCollapsed || !cuerpo || typeof ResizeObserver === "undefined") return;
    const observador = new ResizeObserver(() => alMedir(id, cuerpo.offsetHeight));
    observador.observe(cuerpo);
    return () => observador.disconnect();
  }, [alMedir, conContenido, isCollapsed, id]);

  const handleHandleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "Escape" && isCanvasMode && lienzo?.levantadoId) {
      // Esc apoya el panel que esté levantado, también desde el asa de otro (donde se lo estaba por dejar).
      e.preventDefault();
      lienzo.apoyar();
    } else if (e.shiftKey && onResizeWidth && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
      // Mayús con flecha: a lo ancho o de vuelta a su columna. Sin Mayús, las flechas mueven el panel.
      e.preventDefault();
      onResizeWidth(e.key === "ArrowRight" ? 1 : -1);
    } else if (e.key === "ArrowUp" && canMoveUp && onMoveUp) {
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
      data-arrastrando={levantado ? "true" : undefined}
      aria-busy={silueta ? true : undefined}
      data-carga={silueta ? "silueta" : falla ? "falla" : undefined}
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
            <PanelAsa
              id={`isla-${id}-asa`}
              aria-label={`Arrastrar panel ${title}`}
              data-testid={`drag-handle-${id}`}
              title="Arrastrá el panel o usá las flechas del teclado para reordenarlo"
              levantado={lienzo ? levantado : undefined}
              // En la ficha, la ayuda de teclado del aviso de Personalizar dice qué hacen las teclas en el asa.
              aria-describedby={lienzo ? AYUDA_PANELES_TECLADO_ID : undefined}
              onClick={lienzo ? () => lienzo.alTocarAsa(id) : undefined}
              onKeyDown={handleHandleKeyDown}
              className="shrink-0"
            />
          )}

          <div className="s-isla-cab__tit flex min-w-0 flex-wrap items-baseline gap-2">
            {/* Con id y foco por código: adonde llega quien viene de otro panel (`irAPanel`). */}
            <h2 id={`isla-${id}-titulo`} tabIndex={-1} className="s-t-bs truncate text-foreground">{title}</h2>
            {/* El dato, la insignia y las pestañas salen de lo que todavía no llegó: van con el contenido. */}
            {conContenido && meta && <span className="s-t-sec min-w-0 tabular-nums text-subtle-foreground" title={typeof meta === "string" ? meta : undefined}>{meta}</span>}
            {conContenido && badge && accion && <div className="shrink-0 self-center">{badge}</div>}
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

        {/* A la derecha: insignia o pestañas; en Personalizar, el ancho y quitar */}
        <div className="flex min-w-0 max-w-full items-center gap-2 empty:hidden">
          {conContenido && !accion && badge}
          {conContenido && !isCollapsed && accion}
          {isCanvasMode && onResizeWidth && (
            <PanelAncho
              id={`isla-${id}-ancho`}
              entero={esEntero}
              onClick={() => onResizeWidth(esEntero ? -1 : 1)}
              aria-label={`Panel ${title} a lo ancho`}
              title={esEntero ? "Volver a su columna" : "Ocupar las dos columnas"}
              data-testid={`ancho-${id}`}
              className="shrink-0"
            />
          )}
          {isCanvasMode && onHide && (
            <PanelQuitar
              id={`isla-${id}-quitar`}
              onClick={onHide}
              aria-label={`Quitar panel ${title} de la ficha`}
              title="Quitar de la ficha"
              data-testid={`quitar-${id}`}
              className="shrink-0"
            />
          )}
        </div>
      </div>

      {/* Resumen compacto cuando está colapsada (sin desmontar estado) */}
      <div
        className={`s-t-sec px-5 pb-4 text-muted-foreground ${isCollapsed ? "block" : "hidden"}`}
        data-testid={`isla-collapsed-summary-${id}`}
      >
        {silueta ? (
          <>
            <span className="sr-only">Cargando {title}</span>
            <Skeleton shape="text" className="s-esq--w60" />
          </>
        ) : textoFalla ? (
          <span>{textoFalla.titulo}</span>
        ) : (
          compactSummary || <span>Panel colapsado. Hacé clic para ver los detalles.</span>
        )}
      </div>

      {/* Cuerpo principal: queda montado al plegar. En la ficha, la silueta se funde en el contenido cuando
          llega su fuente (`revela`); el contenido no se dibuja debajo de la silueta: todavía no hay dato. */}
      {carga ? (
        <ViewTransition update={REVELA_CUERPO} default="none">
          <div ref={cuerpoRef} className={isCollapsed ? "hidden" : "block"}>
            {silueta ? (
              <div
                className="s-isla-cuerpo flex flex-col gap-3"
                style={{ minHeight: altoReservado }}
                data-testid={`isla-silueta-${id}`}
              >
                <span className="sr-only">Cargando {title}</span>
                <Skeleton shape="title" />
                <Skeleton shape="text" className="s-esq--w90" />
                <Skeleton shape="text" className="s-esq--w70" />
                <Skeleton className="min-h-16 flex-1" />
              </div>
            ) : falla && textoFalla ? (
              // Banda de estado arriba y la silueta del panel debajo (v10, pieza 10): dice qué pasó, que los
              // datos están a salvo y ofrece un único «Reintentar». Sin conexión, la banda va en aviso y el botón
              // espera a la red. Sin `role="alert"`: la ficha anuncia las fallas una sola vez.
              <div
                className="s-isla-cuerpo s-isla-falla"
                style={{ minHeight: altoReservado }}
                data-testid={`isla-falla-${id}`}
              >
                <div
                  className={`s-aviso s-isla-banda ${sinConexion ? "s-aviso--aviso" : "s-aviso--error"}`}
                  data-red={sinConexion ? "sin-conexion" : undefined}
                  data-testid={`isla-banda-${id}`}
                >
                  {sinConexion ? (
                    <CloudOff className="s-ic s-ic-20" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="s-ic s-ic-20" aria-hidden="true" />
                  )}
                  <div className="s-isla-banda__txt">
                    <h3 className="s-aviso__titulo">{textoFalla.titulo}</h3>
                    <p className="s-aviso__desc">
                      {falla.sinAcceso
                        ? textoFalla.detalle
                        : sinConexion
                          ? "Sin conexión: reintentá cuando vuelva. Tus datos están a salvo."
                          : `${textoFalla.detalle} Tus datos están a salvo.`}
                    </p>
                    {/* Sin acceso (42501) reintentar no sirve: no se ofrece. */}
                    {falla.sinAcceso ? null : (
                      <StudioButton
                        type="button"
                        size="sm"
                        variant="outline"
                        // Se repite por panel: botón plano (con el vidrio prendido también), como pide StudioButton.
                        plano
                        onClick={() => carga.reintentar(falla.fuente)}
                        loading={falla.reintentando}
                        disabled={falla.reintentando || sinConexion}
                        title={sinConexion ? "Sin conexión" : undefined}
                        data-testid={`isla-reintentar-${id}`}
                      >
                        {falla.reintentando ? "Reintentando…" : "Reintentar"}
                      </StudioButton>
                    )}
                  </div>
                </div>
                {/* Silueta quieta: qué falta, sin fingir que está cargando. */}
                <div className="s-isla-falla__silueta" aria-hidden="true" data-testid={`isla-falla-silueta-${id}`}>
                  <Skeleton shape="title" />
                  <Skeleton shape="text" className="s-esq--w90" />
                  <Skeleton shape="text" className="s-esq--w60" />
                </div>
              </div>
            ) : (
              children
            )}
          </div>
        </ViewTransition>
      ) : (
        <div className={isCollapsed ? "hidden" : "block"}>{children}</div>
      )}
    </div>
  );
}
