import * as React from "react";
import type { HistoricalLoadEntry } from "@/types/historial";
import { IslaCardShell } from "./isla-card-shell";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { StudioButton } from "@/components/coach/glass";

export interface IslaTimelineRibbonProps {
  historialCargas?: HistoricalLoadEntry[];
  /** OPT-03: total real de sesiones (`ficha_alumno.total_sesiones`); sin él se cuentan las cargadas. */
  totalSesiones?: number;
  /** OPT-03: fecha de la primera sesión del alumno, para la frecuencia sobre todo el historial. */
  primeraSesionFecha?: string | null;
  /** OPT-03: PR de todo el historial (`ficha_alumno.marcas.prs`), para que una sesión vieja no cargada compita. */
  prsServidor?: { sesion_id: string; ejercicio_id: string; peso_kg: number }[];
  /** OPT-03: mejor peso de cualquier ejercicio en todo el historial. */
  mejorPesoGlobal?: number;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  isCanvasMode?: boolean;
  isDragTarget?: boolean;
  onDragStart?: (e: React.DragEvent) => void;
  onDragOver?: (e: React.DragEvent) => void;
  onDragLeave?: (e: React.DragEvent) => void;
  onDrop?: (e: React.DragEvent) => void;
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

export function IslaTimelineRibbon({
  historialCargas = [],
  totalSesiones,
  primeraSesionFecha,
  prsServidor,
  mejorPesoGlobal,
  isCollapsed,
  onToggleCollapse,
  isCanvasMode = false,
  isDragTarget = false,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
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
}: IslaTimelineRibbonProps) {
  const sortedSessions = React.useMemo(() => {
    return [...historialCargas].sort(
      (a, b) => new Date(a.sesion.fecha).getTime() - new Date(b.sesion.fecha).getTime()
    );
  }, [historialCargas]);

  // OPT-03: con el total del servidor, "N en total" y la frecuencia salen de todo el historial.
  const totalReal = totalSesiones ?? sortedSessions.length;
  const frecuenciaSemanal = React.useMemo(() => {
    if (totalReal < 2) return null;
    const first = sortedSessions[0];
    const last = sortedSessions[sortedSessions.length - 1];
    if (!first || !last) return null;
    const desde = totalSesiones !== undefined && primeraSesionFecha ? primeraSesionFecha : first.sesion.fecha;
    const primera = new Date(desde).getTime();
    const ultima = new Date(last.sesion.fecha).getTime();
    const semanas = Math.max(1, (ultima - primera) / (1000 * 60 * 60 * 24 * 7));
    return (totalReal / semanas).toFixed(1).replace(".", ",");
  }, [sortedSessions, totalReal, totalSesiones, primeraSesionFecha]);

  // Detección biomecánica de récord personal (PR) por ejercicio en orden cronológico
  const prSessionMap = React.useMemo(() => {
    const historicalBest = new Map<string, number>();
    const map = new Map<string, { esPR: boolean; ejercicio: string; peso: number }>();

    let globalMaxAll = mejorPesoGlobal ?? 0;
    sortedSessions.forEach((s) => {
      s.series?.forEach((ser) => {
        if (ser.peso_kg > globalMaxAll) globalMaxAll = ser.peso_kg;
      });
    });
    const prsPorClave = prsServidor
      ? new Map(prsServidor.map((p) => [`${p.sesion_id}|${p.ejercicio_id}`, p.peso_kg]))
      : null;

    sortedSessions.forEach((s, idx) => {
      let isPr = false;
      let prExName = "";
      let prWeight = 0;

      const seriePico = s.series?.length
        ? [...s.series].sort((a, b) => b.peso_kg - a.peso_kg)[0]
        : null;

      s.series?.forEach((ser) => {
        if (prsPorClave) {
          // Contra todo el historial: el servidor ya comparó con las sesiones anteriores, cargadas o no.
          const pr = prsPorClave.get(`${s.sesion.id}|${ser.ejercicio_id}`);
          if (pr !== undefined && ser.peso_kg >= pr && ser.peso_kg > prWeight) {
            isPr = true;
            prExName = ser.ejercicioNombre;
            prWeight = ser.peso_kg;
          }
          return;
        }
        const prev = historicalBest.get(ser.ejercicioNombre) ?? 0;
        if (prev > 0 && ser.peso_kg > prev) {
          isPr = true;
          prExName = ser.ejercicioNombre;
          prWeight = ser.peso_kg;
        }
        if (ser.peso_kg > prev) {
          historicalBest.set(ser.ejercicioNombre, ser.peso_kg);
        }
      });

      // Compatibilidad con registros estáticos y picos globales
      if (!isPr && seriePico) {
        if (globalMaxAll > 0 && seriePico.peso_kg >= globalMaxAll && (totalReal > 1 || idx > 0)) {
          isPr = true;
          prExName = seriePico.ejercicioNombre;
          prWeight = seriePico.peso_kg;
        }
      }

      map.set(s.sesion.id || `ses-${idx}`, {
        esPR: isPr,
        ejercicio: prExName || seriePico?.ejercicioNombre || "",
        peso: prWeight || seriePico?.peso_kg || 0,
      });
    });

    return map;
  }, [sortedSessions, prsServidor, mejorPesoGlobal, totalReal]);

  const ultimaSesion = sortedSessions[sortedSessions.length - 1];
  const ultimaSeriePico = ultimaSesion?.series?.length
    ? [...ultimaSesion.series].sort((a, b) => b.peso_kg - a.peso_kg)[0]
    : null;

  return (
    <IslaCardShell
      id="timeline"
      dataTestId="isla-timeline-ribbon"
      title="Últimas sesiones"
      meta={
        <>
          {totalReal} en total
          {frecuenciaSemanal ? ` · ${frecuenciaSemanal} por semana` : ""}
        </>
      }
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
        <div className="flex items-center justify-between gap-2">
          <span>
            {sortedSessions.length > 0 && ultimaSesion
              ? `Última sesión: ${new Date(ultimaSesion.sesion.fecha).toLocaleDateString("es-AR", {
                  day: "2-digit",
                  month: "short",
                })}${
                  ultimaSeriePico
                    ? ` · ${ultimaSeriePico.ejercicioNombre} ${ultimaSeriePico.peso_kg} kg × ${ultimaSeriePico.reps_hechas} (${ultimaSesion.series.length} series)`
                    : ` · ${ultimaSesion.series.length} series registradas`
                }`
              : "Sin sesiones previas registradas"}
          </span>
          <StudioButton
            variant="link"
            size="sm"
            onClick={onToggleCollapse}
            data-testid="ribbon-collapse-btn"
          >
            Expandir sesiones
          </StudioButton>
        </div>
      }
    >
      <div className="p-4">
        {/* Franja horizontal, la sesión más reciente primero (objetivo Ficha.html) */}
        <div className="flex items-stretch gap-3 overflow-x-auto pb-1">
          {sortedSessions.length === 0 ? (
            <EmptyState size="compact" bordered={false} title="Todavía no registró sesiones." className="w-full" />
          ) : (
            sortedSessions
              .map((entry, index) => ({ entry, index }))
              .reverse()
              .map(({ entry, index }) => {
                const fecha = new Date(entry.sesion.fecha);
                const fechaCorta = `${String(fecha.getDate()).padStart(2, "0")} ${fecha
                  .toLocaleDateString("es-AR", { month: "short" })
                  .replace(".", "")}`;
                const seriePico = entry.series?.length
                  ? [...entry.series].sort((a, b) => b.peso_kg - a.peso_kg)[0]
                  : null;

                const prInfo = prSessionMap.get(entry.sesion.id || `ses-${index}`);
                const esPR = !!prInfo?.esPR;
                const ejercicioPR = prInfo?.ejercicio || seriePico?.ejercicioNombre || "";
                const duracion = entry.sesion.duracion_minutos ? `${entry.sesion.duracion_minutos} min` : null;

                return (
                  <div
                    key={entry.sesion.id || `ribbon-node-${index}`}
                    data-testid="ribbon-node"
                    title={`${entry.series.length} series${duracion ? ` · ${duracion}` : ""}`}
                    className="s-bloque flex min-w-[168px] shrink-0 flex-col gap-1"
                  >
                    <div className="s-t-sec flex items-center justify-between gap-2">
                      <span className="tabular-nums text-subtle-foreground">{fechaCorta}</span>
                      {esPR && (
                        <Badge
                          variant="success"
                          data-testid="ribbon-node-pr"
                          aria-label={`Nuevo PR: ${ejercicioPR}`}
                          title={`Nuevo PR: ${ejercicioPR} (${prInfo?.peso || seriePico?.peso_kg} kg)`}
                        >
                          PR
                        </Badge>
                      )}
                    </div>
                    <p className="s-t-strong m-0 truncate text-foreground">
                      {seriePico ? seriePico.ejercicioNombre : `${entry.series.length} series`}
                    </p>
                    {seriePico && (
                      <p className="s-t-num m-0 text-muted-foreground">
                        {`${String(seriePico.peso_kg).replace(".", ",")} kg × ${seriePico.reps_hechas}`}
                      </p>
                    )}
                  </div>
                );
              })
          )}
        </div>
      </div>
    </IslaCardShell>
  );
}

