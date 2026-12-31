import * as React from "react";
import { StudioIconButton } from "@/components/coach/glass";
import { Badge } from "@/components/ui/badge";
import { Star } from "@/components/ui/icons";
import {
  MINI_ALTO,
  MINI_ANCHO,
  lecturaDePunto,
  lecturaMini,
  puntoMasCercano,
  textoCambio,
  trazoMini,
  type MiniEjercicio,
  type Rango,
} from "@/lib/cargas-por-ejercicio";
import { fechaDiaMes } from "@/lib/fechas-ar";

export interface MiniGraficoEjercicioProps {
  mini: MiniEjercicio;
  /** Rango común a los ejercicios del día (misma escala). Sin él, el gráfico usa el suyo. */
  rango?: Rango | null;
  /** La sesión que se está leyendo en el panel, en este gráfico o en otro; `null` deja la última. */
  sesionLeida: string | null;
  onLeerSesion: (sesionId: string | null) => void;
  /** Sin ella, el ejercicio no se puede destacar (no hay botón). */
  onDestacar?: (ejercicioId: string, destacado: boolean) => void;
  /** El destacado de este ejercicio se está guardando. */
  guardando?: boolean;
  sinConexion?: boolean;
}

/**
 * Un ejercicio del día: su mejor carga por sesión, el cambio escrito y la sesión que se está leyendo.
 *
 * - El dibujo es un `role="img"` con la lectura completa (de cuánto a cuánto, en cuántas sesiones y entre
 *   qué fechas): nada depende del color ni del trazo.
 * - Cada sesión se lee con el mouse, con el dedo y con el teclado: encima del dibujo hay una pista
 *   (`role="slider"`) que sigue al puntero o al toque y se mueve con las flechas, Inicio y Fin.
 * - Con una sesión queda un punto solo; sin sesiones, la línea de referencia y el aviso escrito.
 */
export function MiniGraficoEjercicio({
  mini,
  rango,
  sesionLeida,
  onLeerSesion,
  onDestacar,
  guardando = false,
  sinConexion = false,
}: MiniGraficoEjercicioProps) {
  const cantidad = mini.puntos.length;
  const ultimo = cantidad - 1;
  const trazo = trazoMini(mini.puntos, rango);
  const indiceLeido = sesionLeida === null ? -1 : mini.puntos.findIndex((p) => p.sesionId === sesionLeida);
  const leyendo = indiceLeido >= 0;
  const indice = leyendo ? indiceLeido : ultimo;
  const punto = mini.puntos[indice];
  const lugar = trazo?.puntos[indice];
  const mueve = mini.tendencia === "sube" ? "sube" : mini.tendencia === "baja" ? "baja" : "igual";
  const cambio = textoCambio(mini);

  const leer = (i: number) => {
    const p = mini.puntos[Math.min(ultimo, Math.max(0, i))];
    if (p) onLeerSesion(p.sesionId);
  };
  const alApuntar = (e: React.PointerEvent<HTMLDivElement>) => {
    const caja = e.currentTarget.getBoundingClientRect();
    if (caja.width <= 0) return;
    leer(puntoMasCercano((e.clientX - caja.left) / caja.width, cantidad));
  };
  const alTeclear = (e: React.KeyboardEvent<HTMLDivElement>) => {
    let nuevo: number;
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") nuevo = indice - 1;
    else if (e.key === "ArrowRight" || e.key === "ArrowUp") nuevo = indice + 1;
    else if (e.key === "Home") nuevo = 0;
    else if (e.key === "End") nuevo = ultimo;
    else if (e.key === "Escape") {
      onLeerSesion(null);
      return;
    } else return;
    e.preventDefault();
    leer(nuevo);
  };

  const rotuloDestacar = `${mini.destacado ? "Dejar de destacar" : "Destacar"} ${mini.nombre}`;

  return (
    <li className="s-mini" data-mueve={mueve} data-testid={`mini-ejercicio-${mini.ejercicioId}`}>
      <div className="s-mini__cab">
        <span className="s-mini__nombre" title={mini.nombre}>
          {mini.nombre}
        </span>
        {cantidad === 0 ? null : mini.tendencia === "sube" || mini.tendencia === "baja" ? (
          <Badge variant={mini.tendencia === "sube" ? "success" : "warning"} className="shrink-0 tabular-nums" data-testid="mini-cambio">
            <span className="sr-only">{mini.tendencia === "sube" ? "Sube " : "Baja "}</span>
            {cambio}
          </Badge>
        ) : (
          <span className="s-mini__cambio" data-testid="mini-cambio">
            {mini.tendencia === "mantiene" ? <span className="sr-only">Se mantiene </span> : null}
            {cambio}
          </span>
        )}
      </div>

      <div className="s-mini__plano">
        <svg
          className="s-mini__graf"
          viewBox={`0 0 ${MINI_ANCHO} ${MINI_ALTO}`}
          role="img"
          aria-label={lecturaMini(mini)}
          data-testid="mini-grafico"
        >
          {trazo?.area ? <path className="s-mini__area" d={trazo.area} /> : null}
          <line className="s-mini__base" x1={0} x2={MINI_ANCHO} y1={trazo?.base ?? MINI_ALTO / 2} y2={trazo?.base ?? MINI_ALTO / 2} />
          {trazo?.linea ? <path className="s-mini__linea" d={trazo.linea} strokeLinejoin="round" strokeLinecap="round" /> : null}
          {leyendo && lugar ? <line className="s-mini__guia" x1={lugar.x} x2={lugar.x} y1={0} y2={MINI_ALTO} /> : null}
          {lugar ? <circle className="s-mini__punto" cx={lugar.x} cy={lugar.y} r={4} /> : null}
        </svg>
        {cantidad >= 2 && punto ? (
          <div
            className="s-mini__pista"
            role="slider"
            tabIndex={0}
            aria-label={`Recorrer las sesiones de ${mini.nombre}`}
            aria-orientation="horizontal"
            aria-valuemin={1}
            aria-valuemax={cantidad}
            aria-valuenow={indice + 1}
            aria-valuetext={`${fechaDiaMes(punto.fecha)}: ${lecturaDePunto(punto, mini.unidad)}`}
            onPointerDown={alApuntar}
            onPointerMove={alApuntar}
            onPointerLeave={(e) => {
              // El dedo deja la lectura a la vista al levantarse; el mouse la suelta al salir.
              if (e.pointerType !== "touch" && e.pointerType !== "pen") onLeerSesion(null);
            }}
            onFocus={() => {
              if (!leyendo) leer(ultimo);
            }}
            onBlur={() => onLeerSesion(null)}
            onKeyDown={alTeclear}
            data-testid="mini-pista"
          />
        ) : null}
      </div>

      <div className="s-mini__pie">
        {punto ? (
          <>
            <span className="s-t-num" data-testid="mini-valor">
              {lecturaDePunto(punto, mini.unidad)}
            </span>
            <span className="s-t-sec" data-testid="mini-cuando">
              {fechaDiaMes(punto.fecha)}
              {leyendo ? "" : cantidad === 1 ? " · única sesión" : " · última"}
            </span>
          </>
        ) : (
          <span className="s-t-sec" data-testid="mini-cuando">
            Sin sesiones todavía
          </span>
        )}
        {onDestacar ? (
          <StudioIconButton
            type="button"
            size="sm"
            className="s-mini__destacar"
            aria-pressed={mini.destacado}
            aria-label={rotuloDestacar}
            aria-busy={guardando || undefined}
            title={sinConexion ? "Sin conexión" : rotuloDestacar}
            disabled={guardando || sinConexion}
            onClick={() => onDestacar(mini.ejercicioId, !mini.destacado)}
            data-testid="mini-destacar"
          >
            <Star className="s-ic s-ic-16" aria-hidden="true" />
          </StudioIconButton>
        ) : null}
      </div>
    </li>
  );
}
