import * as React from "react";
import { IslaCardShell, type IslaCardShellProps } from "./isla-card-shell";
import { ErrorSeccion } from "@/components/coach/error-seccion";
import { Alert } from "@/components/ui/alert";
import { StudioButton } from "@/components/coach/glass";
import { AlertCircle, AlertTriangle, CheckCircle, RotateCcw, CloudOff } from "@/components/ui/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge, type StatusBadgeVariant } from "@/components/ui/status-badge";
import { TEXTO_ESTADO_PUESTA, type EstadoPuesta, type LineaPuesta, type PanelPuesta, type PuestaAPunto } from "@/lib/puesta-a-punto";

/** Lo que toda isla recibe del lienzo (`canvas.propsIsla`): plegado, arrastre y movimiento. */
type PropsDelLienzo = Omit<
  IslaCardShellProps,
  "id" | "title" | "meta" | "icon" | "badge" | "accion" | "compactSummary" | "children" | "className" | "dataTestId" | "onMenuClick"
>;

export interface IslaPuestaAPuntoProps extends PropsDelLienzo {
  /** `cargando`: los datos de la ficha todavía no llegaron. `error`: no se pudieron leer. */
  estado: "cargando" | "listo" | "error";
  /** Las comprobaciones ya resueltas (`comprobarPuestaAPunto`); `null` mientras no hay datos. */
  puesta: PuestaAPunto | null;
  /** Lleva al panel donde se resuelve la línea. Sin ella, las líneas no tienen botón. */
  onIrAPanel?: (linea: LineaPuesta) => void;
  /** Un panel oculto por quien mira no tiene botón: no hay adónde ir. */
  panelALaVista?: (panel: PanelPuesta) => boolean;
  /** La relectura real de los datos de la ficha. Sin ella, «Volver a comprobar» no existe. */
  onRecargar?: () => void;
  recargando?: boolean;
  /** Sin conexión no hay qué releer: el botón queda deshabilitado, como el resto de Studio. */
  sinConexion?: boolean;
}

const TONO: Readonly<Record<EstadoPuesta, StatusBadgeVariant>> = {
  orden: "success",
  mirar: "warning",
  falta: "destructive",
};

function Marca({ estado }: { estado: EstadoPuesta }) {
  if (estado === "orden") return <CheckCircle className="s-ic" aria-hidden="true" />;
  if (estado === "mirar") return <AlertTriangle className="s-ic" aria-hidden="true" />;
  return <AlertCircle className="s-ic" aria-hidden="true" />;
}

function Esqueleto() {
  return (
    <div className="s-puesta__lista" aria-busy="true" data-testid="puesta-cargando">
      <span className="sr-only">Comprobando la puesta a punto…</span>
      {["w-2/3", "w-1/2", "w-3/4", "w-3/5"].map((ancho) => (
        <div key={ancho} className="s-puesta__linea">
          <Skeleton shape="text" />
          <Skeleton shape="text" className={ancho} />
        </div>
      ))}
    </div>
  );
}

/**
 * Panel «Puesta a punto» de la ficha: hasta cinco comprobaciones del alumno y cuántas están en orden.
 * No pide nada ni cambia nada: muestra lo que la ficha ya tiene cargado y lleva al panel donde se resuelve.
 * El dolor se atiende en Salud, no desde acá.
 */
export function IslaPuestaAPunto({
  estado,
  puesta,
  onIrAPanel,
  panelALaVista,
  onRecargar,
  recargando = false,
  sinConexion = false,
  ...lienzo
}: IslaPuestaAPuntoProps) {
  // El lector de pantalla oye el resultado una sola vez, y solo si quien mira pidió volver a comprobar.
  const [pedido, setPedido] = React.useState(false);
  const lista = estado === "listo" ? puesta : null;
  const resultado = lista ? `${lista.contador}. ${lista.resumen}` : "";

  return (
    <IslaCardShell
      {...lienzo}
      id="puesta_a_punto"
      dataTestId="isla-puesta-a-punto"
      title="Puesta a punto"
      badge={
        lista ? (
          <StatusBadge variant={TONO[lista.peor]} data-testid="puesta-contador">
            {lista.contador}
          </StatusBadge>
        ) : null
      }
      compactSummary={
        <span>{lista ? resultado : estado === "error" ? "No pudimos comprobar la puesta a punto." : "Comprobando…"}</span>
      }
    >
      <div className="s-isla-cuerpo">
        <p className="sr-only" role="status" data-testid="puesta-anuncio">
          {pedido && !recargando ? resultado : ""}
        </p>

        {estado === "error" ? (
          <ErrorSeccion
            titulo="No pudimos comprobar la puesta a punto."
            onReintentar={onRecargar}
            reintentando={recargando}
            data-testid="puesta-error"
            testIdReintentar="puesta-reintentar"
          />
        ) : !lista ? (
          <Esqueleto />
        ) : (
          <>
            {sinConexion ? (
              <Alert variant="warning" role="note" icon={<CloudOff className="s-ic" aria-hidden="true" />} data-testid="puesta-sin-conexion">
                <p className="s-aviso__titulo">Sin conexión</p>
                <p className="s-aviso__desc">Mostramos los últimos datos guardados.</p>
              </Alert>
            ) : null}
            <progress
              className="s-puesta__medidor"
              value={lista.enOrden}
              max={Math.max(lista.total, 1)}
              aria-label={lista.contador}
              data-testid="puesta-medidor"
            />
            {lista.peor === "orden" ? (
              <Alert variant="success" role="note" icon={<CheckCircle className="s-ic" aria-hidden="true" />} data-testid="puesta-todo-listo">
                <p className="s-aviso__titulo">Todo en orden</p>
                <p className="s-aviso__desc">No hay nada para revisar.</p>
              </Alert>
            ) : null}
            {/* `role="list"`: sin viñetas, Safari deja de anunciarla como lista. */}
            <ul role="list" className="s-puesta__lista" aria-busy={recargando || undefined} data-testid="puesta-lista">
              {lista.lineas.map((linea) => (
                <li
                  key={linea.id}
                  className="s-puesta__linea"
                  data-estado={linea.estado} data-testid={`puesta-linea-${linea.id}`}>
                  <span className="s-puesta__marca">
                    <Marca estado={linea.estado} />
                  </span>
                  <span className="s-puesta__txt">
                    <span className="s-puesta__rotulo">
                      {linea.rotulo}
                      <span className="sr-only">: {TEXTO_ESTADO_PUESTA[linea.estado]}</span>
                    </span>
                    {linea.evidencia ? <span className="s-puesta__dato">{linea.evidencia}</span> : null}
                  </span>
                  {linea.estado === "orden" ? (
                    <span className="s-puesta__ok" data-testid={`puesta-ok-${linea.id}`} aria-hidden="true">
                      <CheckCircle className="s-ic s-ic-16" aria-hidden="true" />
                      En orden
                    </span>
                  ) : onIrAPanel && (panelALaVista?.(linea.panel) ?? true) ? (
                    <span className="s-puesta__ir">
                      <StudioButton
                        plano
                        type="button"
                        variant="default"
                        size="sm"
                        onClick={() => onIrAPanel(linea)}
                        data-testid={`puesta-ir-${linea.id}`}
                      >
                        {linea.accion}
                        <span className="sr-only">: {linea.rotulo}</span>
                      </StudioButton>
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>

            <div className="s-puesta__pie">
              <p className="s-t-sec">{lista.resumen}</p>
              {onRecargar ? (
                <StudioButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  loading={recargando}
                  disabled={recargando || sinConexion}
                  title={sinConexion ? "Sin conexión" : undefined}
                  onClick={() => {
                    setPedido(true);
                    onRecargar();
                  }}
                  data-testid="puesta-recargar"
                >
                  {recargando ? null : <RotateCcw className="s-ic s-ic-16" aria-hidden="true" />}
                  {recargando ? "Comprobando…" : "Volver a comprobar"}
                </StudioButton>
              ) : null}
            </div>
          </>
        )}
      </div>
    </IslaCardShell>
  );
}
