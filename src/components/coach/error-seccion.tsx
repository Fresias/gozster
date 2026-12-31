import * as React from "react";
import { Alert } from "@/components/ui/alert";
import { AlertCircle, AlertTriangle, X } from "@/components/ui/icons-iniciales";
import { IconButton } from "@/components/ui/icon-button";
import { StudioButton } from "@/components/coach/glass";

export interface ErrorSeccionProps {
  /** Qué no pudimos cargar: «No pudimos cargar las rutinas.» */
  titulo: React.ReactNode;
  /** Qué puede hacer la persona. Con `null` no se muestra. */
  detalle?: React.ReactNode;
  /** `bloque`: ocupa el lugar del contenido que falta. `aviso`: va arriba de lo que sí cargó. */
  forma?: "bloque" | "aviso";
  onReintentar?: () => void;
  reintentando?: boolean;
  /**
   * Solo `bloque`. Con `false` no lleva `role="alert"`: lo anuncia quien lo contiene, una sola vez (la ficha,
   * donde la misma falla aparece en varios paneles a la vez).
   */
  anunciar?: boolean;
  onCerrar?: () => void;
  className?: string;
  "data-testid"?: string;
  /** `data-testid` del botón «Reintentar». */
  testIdReintentar?: string;
}

/** Error de carga de una sección de Studio: una sola presentación, con «Reintentar». */
export function ErrorSeccion({
  titulo,
  detalle = "Revisá tu conexión e intentá de nuevo.",
  forma = "aviso",
  onReintentar,
  reintentando = false,
  anunciar = true,
  onCerrar,
  className,
  "data-testid": testId,
  testIdReintentar,
}: ErrorSeccionProps) {
  const reintentar = onReintentar ? (
    <StudioButton
      type="button"
      size="sm"
      variant="outline"
      onClick={onReintentar}
      loading={reintentando}
      disabled={reintentando}
      data-testid={testIdReintentar}
    >
      {reintentando ? "Reintentando…" : "Reintentar"}
    </StudioButton>
  ) : null;

  if (forma === "bloque") {
    return (
      <div
        role={anunciar ? "alert" : undefined}
        className={className ? `s-vacio ${className}` : "s-vacio"}
        data-testid={testId}
      >
        <span className="s-vacio__ic s-c-error">
          <AlertTriangle className="s-ic s-ic-24" aria-hidden="true" />
        </span>
        <h3 className="s-vacio__titulo">{titulo}</h3>
        {detalle ? <p className="s-vacio__texto">{detalle}</p> : null}
        {reintentar ? <div className="s-vacio__accion">{reintentar}</div> : null}
      </div>
    );
  }

  return (
    <Alert
      variant="destructive"
      className={className}
      icon={<AlertCircle className="s-ic s-ic-20" aria-hidden="true" />}
      data-testid={testId}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="s-t-body min-w-0 flex-1 basis-56">
          <strong className="s-t-strong">{titulo}</strong>
          {detalle ? <> {detalle}</> : null}
        </span>
        {reintentar || onCerrar ? (
          <div className="flex shrink-0 items-center gap-2">
            {reintentar}
            {onCerrar ? (
              <IconButton size="sm" onClick={onCerrar} aria-label="Cerrar aviso">
                <X className="s-ic s-ic-16" aria-hidden="true" />
              </IconButton>
            ) : null}
          </div>
        ) : null}
      </div>
    </Alert>
  );
}
