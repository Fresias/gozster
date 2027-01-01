import * as React from "react";
import { StudioButton } from "@/components/coach/glass";
import { PersonaAvatar } from "@/components/coach/persona-fila";
import { Chip } from "@/components/ui/chip";
import { leerCelda, type FilaSalud } from "@/lib/metricas-salud";
import { zonaCuerpo } from "@/lib/zonas-cuerpo";
import { DatosDeFila, InsigniaSalud, RutinaDeAlumno } from "./detalle-zonas";
import { MarcaZona } from "./marca-zona";
import type { RutinaDeFila } from "./use-matriz-salud";

export interface ListaZonasMovilProps {
  filas: readonly FilaSalud[];
  ahora: Date;
  rutinas: Readonly<Record<string, RutinaDeFila>>;
  onPedirRutina: (alumnoId: string) => void;
  sinConexion: boolean;
  onVerFicha?: (alumnoId: string) => void;
}

/**
 * La matriz en el celular (bajo 768 px): una lista por alumno con sus zonas como fichas. La grilla de once
 * columnas no entra en 390 px; acá cada alumno muestra solo las zonas donde tiene algo, con la misma marca.
 * El detalle se abre en el mismo alumno, y recién ahí se pide su rutina.
 */
export function ListaZonasMovil({ filas, ahora, rutinas, onPedirRutina, sinConexion, onVerFicha }: ListaZonasMovilProps) {
  const [abierta, setAbierta] = React.useState<string | null>(null);
  const base = React.useId();
  return (
    <ul className="s-zonas__lista" data-testid="salud-lista">
      {filas.map((f, i) => {
        const estaAbierta = abierta === f.alumnoId;
        const panelId = `${base}-${i}`;
        return (
          <li key={f.alumnoId} className="s-zonas__item" data-testid="salud-item">
            <div className="s-zonas__item-cab">
              <PersonaAvatar nombre={f.nombre} size="md" />
              <span className="s-zonas__item-nombre">{f.nombre}</span>
              <InsigniaSalud fila={f} />
            </div>
            <ul className="s-zonas__chips" aria-label={`Zonas de ${f.nombre}`}>
              {f.celdas
                .filter((c) => c.declarada || c.dolor)
                .map((c) => (
                  <li key={c.zona}>
                    <Chip className="s-zonas__chip" data-zona={c.zona}>
                      <MarcaZona celda={c} />
                      {zonaCuerpo(c.zona).nombre}
                      <span className="s-sr">: {leerCelda(c)}</span>
                    </Chip>
                  </li>
                ))}
            </ul>
            <div className="s-zonas__acciones">
              <StudioButton
                plano
                type="button"
                variant="outline"
                size="sm"
                aria-expanded={estaAbierta}
                aria-controls={panelId}
                aria-label={`${estaAbierta ? "Ocultar" : "Ver"} el detalle de ${f.nombre}`}
                onClick={() => {
                  setAbierta(estaAbierta ? null : f.alumnoId);
                  if (!estaAbierta) onPedirRutina(f.alumnoId);
                }}
                data-testid="salud-item-detalle"
              >
                {estaAbierta ? "Ocultar detalle" : "Ver detalle"}
              </StudioButton>
              {onVerFicha ? (
                <StudioButton
                  plano
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onVerFicha(f.alumnoId)}
                  aria-label={`Ver ficha de ${f.nombre}`}
                  data-testid="salud-item-ficha"
                >
                  Ver ficha
                </StudioButton>
              ) : null}
            </div>
            <div id={panelId} className="s-zonas__item-detalle" hidden={!estaAbierta}>
              {estaAbierta ? (
                <DatosDeFila
                  fila={f}
                  ahora={ahora}
                  rutina={
                    <RutinaDeAlumno
                      fila={f}
                      rutina={rutinas[f.alumnoId]}
                      sinConexion={sinConexion}
                      onReintentar={() => onPedirRutina(f.alumnoId)}
                    />
                  }
                />
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
