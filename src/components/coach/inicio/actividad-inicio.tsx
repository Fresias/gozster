"use client";

import * as React from "react";
import { ErrorSeccion } from "@/components/coach/error-seccion";
import { StudioButton } from "@/components/coach/glass";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { IconButton } from "@/components/ui/icon-button";
import { X } from "@/components/ui/icons-iniciales";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { tiempoRelativoAr } from "@/lib/fechas-ar";
import {
  AVISOS_VISIBLES,
  esperaRespuesta,
  textoAviso,
  textoCuentaAvisos,
  type AvisoActividad,
} from "@/lib/inicio-en-vivo";
import type { AccesoFinanzas } from "@/lib/permisos-org";

export interface ActividadInicioProps {
  /** Avisos que esta persona ve (ya sin los descartados ni lo que su rol no puede ver); `null` = no llegó. */
  avisos: readonly AvisoActividad[] | null;
  /** Hora del reloj de un minuto de Inicio. El componente no lee ningún reloj. */
  ahoraMs: number;
  finanzas: AccesoFinanzas;
  cargando: boolean;
  error: boolean;
  reintentando?: boolean;
  onReintentar: () => void;
  onDescartar: (aviso: AvisoActividad) => void;
  /** El último descarte no llegó a guardarse: el aviso volvió a la lista. */
  errorDescarte?: boolean;
  onCerrarErrorDescarte?: () => void;
  onVerFicha: (alumnoId: string) => void;
  /** Lleva a Cobros › Por confirmar. Desde un aviso no se confirma ni se rechaza un pago. */
  onIrACobros: () => void;
}

const idTitulo = "actividad-t";
const idDescartar = (avisoId: string) => `actividad-descartar-${avisoId}`;

/**
 * Inicio · «Actividad»: sección de la página (no flota ni se abre sola) con lo que pasó en las últimas 24 horas
 * y no vive en otra parte de Inicio: pagos informados que esperan confirmación y sesiones terminadas. Descartar
 * un aviso lo oculta solo para quien lo descarta. Al descartar, el foco pasa al aviso siguiente (o al título).
 */
export function ActividadInicio({
  avisos,
  ahoraMs,
  finanzas,
  cargando,
  error,
  reintentando = false,
  onReintentar,
  onDescartar,
  errorDescarte = false,
  onCerrarErrorDescarte,
  onVerFicha,
  onIrACobros,
}: ActividadInicioProps) {
  const [todos, setTodos] = React.useState(false);
  const tituloRef = React.useRef<HTMLHeadingElement>(null);
  // A dónde va el foco cuando el aviso descartado sale de la lista: el siguiente, el anterior o el título.
  const focoPendiente = React.useRef<string | null>(null);

  const lista = avisos ?? [];
  const visibles = todos ? lista : lista.slice(0, AVISOS_VISIBLES);
  const esperan = lista.filter((a) => esperaRespuesta(a, finanzas)).length;
  const ahora = new Date(ahoraMs);
  const clave = lista.map((a) => a.id).join("|");

  React.useLayoutEffect(() => {
    const destino = focoPendiente.current;
    if (destino === null) return;
    focoPendiente.current = null;
    (document.getElementById(destino) ?? tituloRef.current)?.focus();
  }, [clave]);

  const descartar = (aviso: AvisoActividad) => {
    const i = visibles.findIndex((a) => a.id === aviso.id);
    const vecino = visibles[i + 1] ?? visibles[i - 1];
    focoPendiente.current = vecino ? idDescartar(vecino.id) : idTitulo;
    onDescartar(aviso);
  };

  return (
    <Card role="region" aria-labelledby={idTitulo} data-testid="actividad-inicio" className="flex flex-col">
      <div className="s-card__cab s-card__cab--pila border-b border-border">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h2 id={idTitulo} ref={tituloRef} tabIndex={-1} className="s-t-bs text-base font-semibold text-foreground m-0">
            Actividad
          </h2>
          {lista.length > 0 && (
            <span className="s-t-sec text-xs text-subtle-foreground tabular-nums" data-testid="actividad-cuenta">
              {textoCuentaAvisos(lista.length)}
              {esperan > 0 ? ` · ${esperan === 1 ? "1 espera tu confirmación" : `${esperan} esperan tu confirmación`}` : ""}
            </span>
          )}
        </div>
        <p className="s-t-sec s-actividad__nota" data-testid="actividad-nota-descartar">
          Descartar un aviso lo oculta solo para vos. No borra nada: el pago sigue en Cobros y la sesión, en la ficha.
        </p>
      </div>

      {avisos !== null && error && (
        <ErrorSeccion
          className="s-vivo__aviso"
          titulo="No pudimos actualizar la actividad."
          detalle="Mostramos lo último que llegó."
          onReintentar={onReintentar}
          reintentando={reintentando}
          data-testid="actividad-desactualizada"
        />
      )}

      {errorDescarte && (
        <ErrorSeccion
          className="s-vivo__aviso"
          titulo="No pudimos descartar el aviso."
          detalle="Sigue en la lista. Probá de nuevo."
          onCerrar={onCerrarErrorDescarte}
          data-testid="actividad-error-descarte"
        />
      )}

      {avisos === null ? (
        cargando ? (
          <div className="s-vivo__esq" role="status" aria-label="Cargando la actividad" data-testid="actividad-cargando">
            <Skeleton shape="text" />
            <Skeleton shape="text" />
            <Skeleton shape="text" />
          </div>
        ) : (
          <ErrorSeccion
            forma="bloque"
            titulo="No pudimos cargar la actividad."
            onReintentar={onReintentar}
            reintentando={reintentando}
            data-testid="actividad-error"
            testIdReintentar="actividad-reintentar"
          />
        )
      ) : lista.length === 0 ? (
        <EmptyState
          data-testid="actividad-vacia"
          title="No hay actividad nueva."
          description="Acá aparecen los pagos informados y las sesiones terminadas de las últimas 24 horas."
          bordered={false}
          size="compact"
          className="flex-1 justify-center"
        />
      ) : (
        <ul id="actividad-lista" className="s-actividad__lista" data-todos={todos ? "true" : "false"} data-testid="actividad-lista">
          {visibles.map((a) => {
            const espera = esperaRespuesta(a, finanzas);
            return (
              <li key={a.id} className="s-actividad__aviso" data-tipo={a.tipo} data-testid={`actividad-aviso-${a.id}`}>
                <div className="s-actividad__txt">
                  <p className="s-t-sec">
                    <span className="s-t-strong">{a.alumnoNombre}</span> · {tiempoRelativoAr(a.cuando, ahora)}
                  </p>
                  <p data-testid="actividad-aviso-texto">{textoAviso(a)}</p>
                  {a.tipo === "pago_informado" && (
                    <p>
                      <StatusBadge size="sm" data-testid="actividad-aviso-estado">
                        {espera ? "Espera tu confirmación" : "Lo confirma el head coach"}
                      </StatusBadge>
                    </p>
                  )}
                </div>
                <div className="s-actividad__acciones">
                  {a.tipo === "pago_informado" ? (
                    espera && (
                      <StudioButton
                        plano
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={onIrACobros}
                        aria-label={`Revisar en Cobros el pago de ${a.alumnoNombre}`}
                        data-testid="actividad-ir-a-cobros"
                      >
                        Revisar en Cobros
                      </StudioButton>
                    )
                  ) : (
                    <StudioButton
                      plano
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => onVerFicha(a.alumnoId)}
                      aria-label={`Ver ficha de ${a.alumnoNombre}`}
                      data-testid="actividad-ver-ficha"
                    >
                      Ver ficha
                    </StudioButton>
                  )}
                  {/* Se repite por fila: botón de ícono plano, sin vidrio. */}
                  <IconButton
                    variant="ghost"
                    id={idDescartar(a.id)}
                    onClick={() => descartar(a)}
                    aria-label={`Descartar el aviso de ${a.alumnoNombre}`}
                    title="Descartar: lo oculta solo para vos"
                    data-testid={`actividad-descartar-${a.id}`}
                  >
                    <X className="s-ic s-ic-16" aria-hidden="true" />
                  </IconButton>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {lista.length > AVISOS_VISIBLES && (
        <div className="s-card__pie border-t border-border">
          <StudioButton
            type="button"
            variant="link"
            size="sm"
            onClick={() => setTodos((v) => !v)}
            aria-expanded={todos}
            aria-controls="actividad-lista"
            data-testid="actividad-ver-mas"
          >
            {todos ? "Ver menos" : `Ver los ${lista.length} avisos`}
          </StudioButton>
        </div>
      )}
    </Card>
  );
}
