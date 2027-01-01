import * as React from "react";
import { StudioButton } from "@/components/coach/glass";
import { DescriptionItem, DescriptionList } from "@/components/ui/description-list";
import { AlertTriangle } from "@/components/ui/icons-iniciales";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  anuncioDeFila,
  cruzarRutina,
  detalleCuestionario,
  detalleDolor,
  insigniaDeFila,
  type FilaSalud,
} from "@/lib/metricas-salud";
import type { RutinaDeFila } from "./use-matriz-salud";

/** La ficha que resume a un alumno: dolor sin atender (con su grado), atendido o solo declarado. */
export function InsigniaSalud({ fila }: { fila: FilaSalud }) {
  const insignia = insigniaDeFila(fila);
  return (
    <StatusBadge
      variant={insignia.tono}
      size="sm"
      icon={insignia.alerta ? <AlertTriangle className="s-ic" aria-hidden="true" /> : undefined}
      data-testid="salud-insignia"
    >
      {insignia.texto}
    </StatusBadge>
  );
}

export interface RutinaDeAlumnoProps {
  fila: FilaSalud;
  /** `undefined`: todavía no se pidió. */
  rutina: RutinaDeFila | undefined;
  sinConexion: boolean;
  onReintentar: () => void;
}

/** Qué ejercicios de su rutina tocan las zonas de la fila. Se pide solo para la fila elegida. */
export function RutinaDeAlumno({ fila, rutina, sinConexion, onReintentar }: RutinaDeAlumnoProps) {
  if (!rutina) {
    if (sinConexion) return <p className="m-0" data-testid="salud-rutina-sin-conexion">Sin conexión: se carga cuando vuelva.</p>;
    return <RutinaCargando />;
  }
  if (rutina.fase === "cargando") return <RutinaCargando />;
  if (rutina.fase === "error") {
    return (
      <p className="m-0 flex flex-wrap items-center gap-x-2" data-testid="salud-rutina-error">
        No pudimos cargar su rutina.
        <StudioButton plano type="button" variant="link" size="sm" onClick={onReintentar} disabled={sinConexion}>
          Reintentar
        </StudioButton>
      </p>
    );
  }
  if (!rutina.rutina.conDatosSalud) return <p className="m-0" data-testid="salud-rutina-sin-datos">Sin datos de salud.</p>;
  if (!rutina.rutina.conRutina) return <p className="m-0" data-testid="salud-rutina-sin-rutina">Sin rutina activa.</p>;
  const dias = cruzarRutina(fila, rutina.rutina);
  if (dias.length === 0) {
    return <p className="m-0" data-testid="salud-rutina-nada">Ningún ejercicio de su rutina está marcado para cuidar estas zonas.</p>;
  }
  return (
    <ul className="m-0 grid list-none gap-1 p-0" data-testid="salud-rutina-dias">
      {dias.map((d) => (
        <li key={d.dia}>{d.texto}</li>
      ))}
    </ul>
  );
}

function RutinaCargando() {
  return (
    <div data-testid="salud-rutina-cargando">
      <Skeleton shape="text" />
      <span className="s-sr">Cargando su rutina…</span>
    </div>
  );
}

/** Cuestionario, dolor activo y rutina de un alumno: lo mismo en el detalle de la matriz y en la lista del celular. */
export function DatosDeFila({
  fila,
  ahora,
  rutina,
}: {
  fila: FilaSalud;
  ahora: Date;
  /** El bloque «Su rutina», ya resuelto por quien lo usa. */
  rutina: React.ReactNode;
}) {
  const cuestionario = detalleCuestionario(fila);
  const dolor = detalleDolor(fila, ahora);
  return (
    <DescriptionList className="s-zonas__pares">
      <DescriptionItem label="Cuestionario" data-testid="salud-detalle-cuestionario">
        {cuestionario.zonas}
        {cuestionario.respondido ? <span className="s-zonas__nota">{cuestionario.respondido}</span> : null}
      </DescriptionItem>
      <DescriptionItem label="Dolor activo" data-testid="salud-detalle-dolor">
        {dolor.length === 0 ? (
          "Sin dolor activo"
        ) : (
          <ul className="m-0 grid list-none gap-1 p-0">
            {dolor.map((l) => (
              <li key={l.zona}>
                {l.nombre}
                <span className="s-zonas__nota">{l.texto}</span>
              </li>
            ))}
          </ul>
        )}
      </DescriptionItem>
      <DescriptionItem label="Su rutina" data-testid="salud-detalle-rutina">
        {rutina}
      </DescriptionItem>
    </DescriptionList>
  );
}

export interface DetalleZonasProps {
  fila: FilaSalud;
  ahora: Date;
  rutina: RutinaDeFila | undefined;
  sinConexion: boolean;
  onReintentarRutina: () => void;
  onVerFicha?: (alumnoId: string) => void;
}

/**
 * Detalle de la fila elegida en la matriz. Lleva el ÚNICO anuncio de la tarjeta (`aria-live`): una oración
 * corta cuando cambia el alumno elegido. Desde acá no se marca nada como atendido: eso se hace en la ficha.
 */
export function DetalleZonas({ fila, ahora, rutina, sinConexion, onReintentarRutina, onVerFicha }: DetalleZonasProps) {
  const tituloId = React.useId();
  return (
    <section className="s-zonas__detalle" aria-labelledby={tituloId} data-testid="salud-detalle">
      <div className="s-zonas__detalle-cab">
        <h3 id={tituloId} className="s-t-strong m-0">
          {fila.nombre}
        </h3>
        <InsigniaSalud fila={fila} />
        {onVerFicha ? (
          <span className="s-zonas__detalle-accion">
            <StudioButton
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onVerFicha(fila.alumnoId)}
              aria-label={`Ver ficha de ${fila.nombre}`}
              data-testid="salud-ver-ficha"
            >
              Ver ficha
            </StudioButton>
          </span>
        ) : null}
      </div>
      <DatosDeFila
        fila={fila}
        ahora={ahora}
        rutina={<RutinaDeAlumno fila={fila} rutina={rutina} sinConexion={sinConexion} onReintentar={onReintentarRutina} />}
      />
      <p className="s-sr" aria-live="polite" data-testid="salud-anuncio">
        {anuncioDeFila(fila)}
      </p>
    </section>
  );
}
