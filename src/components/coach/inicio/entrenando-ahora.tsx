"use client";

import * as React from "react";
import { ErrorSeccion } from "@/components/coach/error-seccion";
import { StudioButton } from "@/components/coach/glass";
import { Card } from "@/components/ui/card";
import { Collapsible } from "@/components/ui/collapsible";
import { EmptyState } from "@/components/ui/empty-state";
import { AlertTriangle } from "@/components/ui/icons-iniciales";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { despuesDelArranqueStudio } from "@/lib/arranque-studio";
import { etiquetaNivelDolor, tonoNivelDolor } from "@/lib/dolor";
import { tiempoRelativoAr } from "@/lib/fechas-ar";
import {
  estadoEjercicio,
  frescuraSesion,
  ROTULO_ESTADO_EJERCICIO,
  rotuloDia,
  sesionesVigentes,
  textoAvance,
  textoCuentaEntrenando,
  textoSerie,
  textoSeriesEjercicio,
  type SeriesSesionEnVivo,
  type SesionEnVivo,
} from "@/lib/inicio-en-vivo";

export interface EntrenandoAhoraProps {
  /** Sesiones en curso que mandó la base; `null` = el bloque todavía no llegó. */
  sesiones: readonly SesionEnVivo[] | null;
  /** Cuántas hay en curso según la base (puede haber más que las listadas). */
  total: number;
  /** Hora del reloj de un minuto de Inicio. El componente no lee ningún reloj. */
  ahoraMs: number;
  /** Primera carga en curso (todavía sin copia local). */
  cargando: boolean;
  /** La última sincronización falló. */
  error: boolean;
  reintentando?: boolean;
  onReintentar: () => void;
  onVerFicha: (alumnoId: string) => void;
  onEscribirle?: (alumnoId: string) => void;
  /** Series de una sesión, al desplegarla (`sesion_en_vivo_series`). */
  leerSeries: (sesionId: string) => Promise<SeriesSesionEnVivo>;
}

/**
 * Inicio · «Entrenando ahora»: una fila por alumno con su sesión en curso (ejercicios hechos, ejercicio actual
 * y último dato). Las series se piden recién al desplegar la fila. Con más de una sesión, todas arrancan plegadas.
 * El dolor va como en «Para revisar hoy» (mismo texto y mismo tono), sin zona ni escala: el detalle vive allá.
 */
export function EntrenandoAhora({
  sesiones,
  total,
  ahoraMs,
  cargando,
  error,
  reintentando = false,
  onReintentar,
  onVerFicha,
  onEscribirle,
  leerSeries,
}: EntrenandoAhoraProps) {
  const vigentes = sesiones ? sesionesVigentes(sesiones, ahoraMs) : [];
  const sinListar = sesiones ? Math.max(0, total - sesiones.length) : 0;

  return (
    <Card role="region" aria-labelledby="vivo-t" data-testid="entrenando-ahora" className="flex flex-col">
      <div className="s-card__cab border-b border-border">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h2 id="vivo-t" className="s-t-bs text-base font-semibold text-foreground m-0">
            Entrenando ahora
          </h2>
          {vigentes.length > 0 && (
            <span className="s-t-sec text-xs text-subtle-foreground tabular-nums" data-testid="entrenando-cuenta">
              {textoCuentaEntrenando(vigentes.length)}
            </span>
          )}
        </div>
      </div>

      {sesiones !== null && error && (
        <ErrorSeccion
          className="s-vivo__aviso"
          titulo="No pudimos actualizar quién está entrenando."
          detalle="Mostramos lo último que llegó."
          onReintentar={onReintentar}
          reintentando={reintentando}
          data-testid="entrenando-desactualizado"
        />
      )}

      {sesiones === null ? (
        cargando ? (
          <div className="s-vivo__esq" role="status" aria-label="Cargando quién está entrenando" data-testid="entrenando-cargando">
            <Skeleton shape="text" />
            <Skeleton shape="text" />
            <Skeleton shape="text" />
          </div>
        ) : (
          <ErrorSeccion
            forma="bloque"
            titulo="No pudimos cargar quién está entrenando."
            onReintentar={onReintentar}
            reintentando={reintentando}
            data-testid="entrenando-error"
            testIdReintentar="entrenando-reintentar"
          />
        )
      ) : vigentes.length === 0 ? (
        <EmptyState
          data-testid="entrenando-vacio"
          title="Nadie está entrenando ahora."
          description="Cuando un alumno empiece una sesión, aparece acá."
          bordered={false}
          size="compact"
          className="flex-1 justify-center"
        />
      ) : (
        <ul className="s-vivo__lista" data-testid="entrenando-lista">
          {vigentes.map((s) => (
            <FilaSesion
              key={s.sesionId}
              sesion={s}
              ahoraMs={ahoraMs}
              abiertaAlMontar={vigentes.length === 1}
              leerSeries={leerSeries}
              onVerFicha={onVerFicha}
              onEscribirle={onEscribirle}
            />
          ))}
        </ul>
      )}

      {sinListar > 0 && (
        <div className="s-card__pie border-t border-border" data-testid="entrenando-tope">
          <span className="s-t-sec text-xs text-muted-foreground">
            Hay {total} en curso: se listan las {sesiones!.length} con datos más recientes.
          </span>
        </div>
      )}
    </Card>
  );
}

interface CargaSeries {
  series: SeriesSesionEnVivo | null;
  error: boolean;
}

function FilaSesion({
  sesion,
  ahoraMs,
  abiertaAlMontar,
  leerSeries,
  onVerFicha,
  onEscribirle,
}: {
  sesion: SesionEnVivo;
  ahoraMs: number;
  abiertaAlMontar: boolean;
  leerSeries: (sesionId: string) => Promise<SeriesSesionEnVivo>;
  onVerFicha: (alumnoId: string) => void;
  onEscribirle?: (alumnoId: string) => void;
}) {
  const [abierta, setAbierta] = React.useState(abiertaAlMontar);
  const [carga, setCarga] = React.useState<CargaSeries>({ series: null, error: false });
  const [intento, setIntento] = React.useState(0);
  const ahora = new Date(ahoraMs);
  const sinDatos = frescuraSesion(sesion.ultimoDatoAt, ahoraMs) === "sin_datos";
  const ultimoDato = tiempoRelativoAr(sesion.ultimoDatoAt, ahora);

  // Las series se piden al desplegar y de nuevo cuando llega un dato a esa sesión. Nunca en el arranque:
  // si Studio todavía está en su primer viaje, el pedido espera a que termine (ADR-007).
  React.useEffect(() => {
    if (!abierta) return;
    let vigente = true;
    const cancelar = despuesDelArranqueStudio(() => {
      leerSeries(sesion.sesionId).then(
        (series) => {
          if (vigente) setCarga({ series, error: false });
        },
        () => {
          if (vigente) setCarga((previa) => ({ series: previa.series, error: true }));
        },
      );
    });
    return () => {
      vigente = false;
      cancelar();
    };
  }, [abierta, sesion.sesionId, sesion.ultimoDatoAt, intento, leerSeries]);

  return (
    <li className="s-vivo__item" data-testid={`sesion-viva-${sesion.alumnoId}`} data-sin-datos={sinDatos || undefined}>
      <Collapsible
        open={abierta}
        onOpenChange={setAbierta}
        data-testid={`sesion-viva-${sesion.alumnoId}-plegable`}
        title={
          <span className="s-vivo__resumen">
            <span className="s-vivo__quien">
              <span className="s-t-strong">{sesion.alumnoNombre}</span>
              <span className="s-t-sec" data-testid="sesion-viva-avance">
                {rotuloDia(sesion)} · {textoAvance(sesion)}
                {sesion.ejercicioActual ? ` · Ahora: ${sesion.ejercicioActual}` : ""}
              </span>
            </span>
            <span className="s-vivo__datos">
              {sesion.dolor && (
                <StatusBadge
                  variant={tonoNivelDolor(sesion.dolor)}
                  size="sm"
                  className="whitespace-nowrap"
                  icon={sesion.dolor !== "bajo" ? <AlertTriangle className="s-ic" aria-hidden="true" /> : undefined}
                  data-testid="sesion-viva-dolor"
                >
                  Dolor {etiquetaNivelDolor(sesion.dolor)}
                </StatusBadge>
              )}
              {sinDatos && (
                <StatusBadge size="sm" className="whitespace-nowrap" data-testid="sesion-viva-sin-datos">
                  Sin datos recientes
                </StatusBadge>
              )}
              <span className="s-t-sec tabular-nums" data-testid="sesion-viva-ultimo-dato">
                Último dato: {ultimoDato}
              </span>
            </span>
          </span>
        }
      >
        <div className="s-vivo__detalle">
          {sinDatos && (
            <p className="s-t-sec s-vivo__nota" data-testid="sesion-viva-nota-senal">
              No llegan datos nuevos desde entonces. Puede estar sin señal: el teléfono los manda cuando la recupera.
            </p>
          )}
          {carga.series ? (
            <ol className="s-vivo__ejercicios" data-testid="sesion-viva-ejercicios">
              {carga.series.ejercicios.map((e) => {
                const estado = estadoEjercicio(e);
                return (
                  <li key={e.ejercicioId} className="s-vivo__ejercicio" data-estado={estado}>
                    <div className="s-vivo__ejercicio-cab">
                      <span className="s-t-strong">{e.nombre}</span>
                      <span className="s-t-sec tabular-nums">
                        {ROTULO_ESTADO_EJERCICIO[estado]} · {textoSeriesEjercicio(e)}
                      </span>
                    </div>
                    {e.series.length > 0 && (
                      <ul className="s-vivo__series s-t-sec">
                        {e.series.map((q) => (
                          <li key={q.numero}>{textoSerie(q)}</li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
              {carga.series.ejercicios.length === 0 && <li className="s-t-sec">Todavía no cargó ninguna serie.</li>}
            </ol>
          ) : carga.error ? (
            <ErrorSeccion
              titulo="No pudimos cargar las series."
              detalle="Si la sesión ya terminó, la vas a ver en Actividad."
              onReintentar={() => {
                setCarga({ series: null, error: false });
                setIntento((n) => n + 1);
              }}
              data-testid="sesion-viva-series-error"
              testIdReintentar="sesion-viva-series-reintentar"
            />
          ) : (
            abierta && (
              <div className="s-vivo__esq" role="status" aria-label="Cargando las series" data-testid="sesion-viva-series-cargando">
                <Skeleton shape="text" />
                <Skeleton shape="text" />
              </div>
            )
          )}
          <div className="s-vivo__acciones">
            <span className="s-t-sec tabular-nums">Empezó: {tiempoRelativoAr(sesion.empezoAt, ahora)}</span>
            {onEscribirle && (
              <StudioButton
                plano
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onEscribirle(sesion.alumnoId)}
                aria-label={`Escribirle a ${sesion.alumnoNombre}`}
                data-testid="sesion-viva-escribirle"
              >
                Escribirle
              </StudioButton>
            )}
            <StudioButton
              plano
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onVerFicha(sesion.alumnoId)}
              aria-label={`Ver ficha de ${sesion.alumnoNombre}`}
              data-testid="sesion-viva-ficha"
            >
              Ver ficha
            </StudioButton>
          </div>
        </div>
      </Collapsible>
    </li>
  );
}
