import * as React from "react";
import type { HistoricalLoadEntry } from "@/types/historial";
import { IslaCardShell } from "./isla-card-shell";
import { Badge } from "@/components/ui/badge";
import { Collapsible } from "@/components/ui/collapsible";
import { IconButton } from "@/components/ui/icon-button";
import { ArrowDown, ArrowUp, HelpCircle } from "@/components/ui/icons";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  TooltipProvider,
} from "@/components/ui/tooltip";
import {
  estimar1RM,
  calcularProgresion,
  esSerieEfectiva,
  type ProgresionEjercicio,
} from "@/lib/progresion";

export interface IslaMetricas1RMProps {
  historialCargas?: HistoricalLoadEntry[];
  pesoCorporalActual?: number | null;
  pesoHistorial?: Array<{ fecha: string; peso: number }>;
  cargasRecientes?: Array<{ fecha: string; carga: number; ejercicio?: string }>;
  tooltipOpen?: boolean;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  isCanvasMode?: boolean;
  isDragTarget?: boolean;
  onDragStart?: (e: React.DragEvent) => void;
  onDragOver?: (e: React.DragEvent) => void;
  onDragLeave?: (e: React.DragEvent) => void;
  onDrop?: (e: React.DragEvent) => void;
  adherenciaNode?: React.ReactNode;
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

interface SparklineSvgProps {
  data: number[];
  width?: number;
  height?: number;
  padding?: number;
  unit?: string;
  label: string;
  testId?: string;
}

function SparklineSvg({
  data,
  width = 280,
  height = 44,
  padding = 8,
  unit = "kg",
  label,
  testId,
}: SparklineSvgProps) {
  if (!data || data.length === 0) return null;

  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;
  const n = data.length;

  const points = data.map((val, idx) => {
    const x =
      n > 1 ? padding + (idx / (n - 1)) * (width - 2 * padding) : width / 2;
    const y = height - padding - ((val - min) / range) * (height - 2 * padding);
    return {
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
      val,
    };
  });

  const polylinePoints = points.map((p) => `${p.x},${p.y}`).join(" ");
  const firstPoint = points[0]!;
  const lastPoint = points[points.length - 1]!;
  const areaPoints = `${firstPoint.x},${height - padding} ${polylinePoints} ${lastPoint.x},${height - padding}`;

  return (
    <svg
      role="img"
      aria-label={`${label}: de ${firstPoint.val} ${unit} a ${lastPoint.val} ${unit}`}
      viewBox={`0 0 ${width} ${height}`}
      className="h-11 w-full select-none overflow-visible"
      data-testid={testId}
    >
      <title>{label}</title>
      <desc>{`${label}: valores entre ${min} ${unit} y ${max} ${unit}`}</desc>
      <polygon points={areaPoints} className="fill-primary" fillOpacity={0.12} />
      <polyline
        fill="none"
        points={polylinePoints}
        className="stroke-primary stroke-2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {points.map((p, idx) => (
        <circle
          key={idx}
          cx={p.x}
          cy={p.y}
          r="3"
          className="fill-primary stroke-card stroke-2"
        />
      ))}
    </svg>
  );
}

export function IslaMetricas1RM({
  historialCargas = [],
  pesoCorporalActual = 78.5,
  pesoHistorial,
  cargasRecientes,
  tooltipOpen,
  isCollapsed,
  onToggleCollapse,
  isCanvasMode = false,
  isDragTarget = false,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  adherenciaNode,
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
}: IslaMetricas1RMProps) {
  // 1. Cálculo de 1RM Epley y Brzycki derivado de BE-03 (src/lib/progresion.ts)
  const { maxEpley, maxBrzycki, ejercicioLider } = React.useMemo(() => {
    let bestEpley = 0;
    let bestBrzycki = 0;
    let bestEj = "Sentadilla";

    if (Array.isArray(historialCargas)) {
      for (const entry of historialCargas) {
        if (!entry) continue;
        if (Array.isArray(entry.series)) {
          for (const s of entry.series) {
            const peso = s.peso_kg ?? (s as any).peso ?? 0;
            const reps = s.reps_hechas ?? (s as any).reps ?? 0;
            if (peso > 0 && reps > 0) {
              const epley = estimar1RM(peso, reps, "epley");
              const brzycki = estimar1RM(peso, reps, "brzycki");
              if (epley > bestEpley) {
                bestEpley = epley;
                bestEj = s.ejercicioNombre || (s as any).ejercicio_nombre || bestEj;
              }
              if (brzycki > bestBrzycki) {
                bestBrzycki = brzycki;
              }
            }
          }
        } else {
          const peso = (entry as any).peso_kg ?? (entry as any).peso ?? 0;
          const reps = (entry as any).reps_hechas ?? (entry as any).reps ?? 0;
          if (peso > 0 && reps > 0) {
            const epley = estimar1RM(peso, reps, "epley");
            const brzycki = estimar1RM(peso, reps, "brzycki");
            if (epley > bestEpley) {
              bestEpley = epley;
              bestEj = (entry as any).ejercicioNombre || (entry as any).nombre || bestEj;
            }
            if (brzycki > bestBrzycki) {
              bestBrzycki = brzycki;
            }
          }
        }
      }
    }


    return {
      maxEpley: Math.round(bestEpley * 10) / 10,
      maxBrzycki: Math.round(bestBrzycki * 10) / 10,
      ejercicioLider: bestEj,
    };
  }, [historialCargas]);

  // 2. Progresión real de cargas clave consumiendo BE-03 (calcularProgresion)
  const { ejerciciosClave, enProgresion, total } = React.useMemo(() => {
    if (Array.isArray(historialCargas) && historialCargas.length > 0) {
      const resProg = calcularProgresion(historialCargas, 60);
      if (resProg.total > 0) {
        return {
          ejerciciosClave: resProg.ejercicios,
          enProgresion: resProg.enProgresion,
          total: resProg.total,
        };
      }
    }

    // Fallback si no hay microciclos dispersos suficientes (> 7 días):
    // agrupar únicamente ejercicios efectivamente presentes en historialCargas (nunca inventar ejercicios ausentes).
    const ascEntries = Array.isArray(historialCargas)
      ? [...historialCargas].sort(
          (a, b) =>
            new Date(a.sesion?.fecha || (a as any).fecha || 0).getTime() -
            new Date(b.sesion?.fecha || (b as any).fecha || 0).getTime()
        )
      : [];

    type GrupoReal = {
      ejercicioId?: string;
      nombre: string;
      series: Array<{ fecha: string; peso_kg: number; reps_hechas: number }>;
    };
    const gruposPorEjercicio = new Map<string, GrupoReal>();

    const agregarSerie = (
      fecha: string,
      s: {
        ejercicio_id?: string;
        ejercicioId?: string;
        ejercicioNombre?: string;
        ejercicio_nombre?: string;
        nombre?: string;
        peso_kg?: number;
        peso?: number;
        reps_hechas?: number;
        reps?: number;
        completada?: boolean;
        atipica?: boolean;
        tipo_serie?: string | null;
        set_type?: string | null;
        tipo?: string | null;
        es_calentamiento?: boolean;
      }
    ) => {
      if (!esSerieEfectiva(s)) return;
      const peso = s.peso_kg ?? s.peso ?? 0;
      const reps = s.reps_hechas ?? s.reps ?? 1;
      const nombreSerie = (
        s.ejercicioNombre ||
        s.ejercicio_nombre ||
        s.nombre ||
        ""
      ).trim();
      const ejId = (s.ejercicio_id || s.ejercicioId || "").trim();
      if (!nombreSerie && !ejId) return;
      const key = ejId ? `id:${ejId}` : `name:${nombreSerie.toLowerCase()}`;
      const existente = gruposPorEjercicio.get(key);
      const item = { fecha, peso_kg: peso, reps_hechas: reps };
      if (existente) {
        if (!existente.nombre && nombreSerie) existente.nombre = nombreSerie;
        existente.series.push(item);
      } else {
        gruposPorEjercicio.set(key, {
          ejercicioId: ejId || undefined,
          nombre: nombreSerie || ejId,
          series: [item],
        });
      }
    };

    for (const entry of ascEntries) {
      if (!entry) continue;
      const fecha = entry.sesion?.fecha || (entry as any).fecha || "";
      if (Array.isArray(entry.series)) {
        for (const s of entry.series) {
          if (s) agregarSerie(fecha, s as any);
        }
      } else {
        agregarSerie(fecha, entry as any);
      }
    }

    const MAX_EJERCICIOS_FALLBACK = 6;
    const conDatos: ProgresionEjercicio[] = Array.from(gruposPorEjercicio.values())
      .slice(0, MAX_EJERCICIOS_FALLBACK)
      .map((grupo) => {
        const primera = grupo.series[0]!;
        const ultima = grupo.series[grupo.series.length - 1]!;
        const ganancia = Math.round((ultima.peso_kg - primera.peso_kg) * 10) / 10;
        const progreso =
          primera.peso_kg > 0
            ? Math.round(((ultima.peso_kg - primera.peso_kg) / primera.peso_kg) * 100)
            : 0;

        return {
          nombre: grupo.nombre,
          ejercicioNombre: grupo.nombre,
          ejercicioId: grupo.ejercicioId,
          inicioKg: primera.peso_kg,
          inicioReps: primera.reps_hechas,
          inicio1RM: estimar1RM(primera.peso_kg, primera.reps_hechas, "epley"),
          actualKg: ultima.peso_kg,
          actualReps: ultima.reps_hechas,
          actual1RM: estimar1RM(ultima.peso_kg, ultima.reps_hechas, "epley"),
          gananciaKg: ganancia,
          cambioPct: progreso,
          tendencia: ganancia > 0 ? "sube" : ganancia < 0 ? "baja" : "mantiene",
          enProgresion: ganancia > 0,
        };
      });

    const enProg = conDatos.filter((e) => e.enProgresion).length;
    return {
      ejerciciosClave: conDatos,
      enProgresion: enProg,
      total: conDatos.length,
    };
  }, [historialCargas]);

  const [formulasOpen, setFormulasOpen] = React.useState(false);
  const esAdvertenciaProgresion = total > 0 && enProgresion < total;
  const hay1RM = maxEpley > 0;
  const fmtKg = (n: number) => `${String(Math.round(n * 10) / 10).replace(".", ",")} kg`;

  // 1RM Epley por sesión del ejercicio mostrado (últimas 8 sesiones, P04)
  const serie1RM = React.useMemo(() => {
    if (!Array.isArray(historialCargas) || !hay1RM) return [] as number[];
    const asc = [...historialCargas].sort(
      (a, b) =>
        new Date(a.sesion?.fecha || (a as any).fecha || 0).getTime() -
        new Date(b.sesion?.fecha || (b as any).fecha || 0).getTime()
    );
    const out: number[] = [];
    for (const entry of asc) {
      if (!Array.isArray(entry.series)) continue;
      let best = 0;
      for (const s of entry.series) {
        const nombre = s.ejercicioNombre || (s as any).ejercicio_nombre || "";
        const reps = s.reps_hechas ?? 0;
        if (nombre === ejercicioLider && s.peso_kg > 0 && reps >= 1 && reps <= 12) {
          best = Math.max(best, estimar1RM(s.peso_kg, reps, "epley"));
        }
      }
      if (best > 0) out.push(Math.round(best * 10) / 10);
    }
    return out.slice(-8);
  }, [historialCargas, ejercicioLider, hay1RM]);

  return (
    <TooltipProvider>
      <IslaCardShell
        id="metricas_1rm"
        dataTestId="isla-metricas-1rm"
        title="Fuerza y progreso"
        badge={
          total > 0 ? (
            <Badge
              variant={esAdvertenciaProgresion ? "warning" : "success"}
              data-testid="badge-progresion"
              data-variant={esAdvertenciaProgresion ? "warning" : "success"}
            >
              {enProgresion} de {total} en progresión
            </Badge>
          ) : null
        }
        // OPT-03 (opción A, pendiente de Gabriel): el historial de la ficha llega paginado; se aclara sobre
        // cuántas sesiones se calcula para que un número menor no se lea como una caída de rendimiento.
        meta={
          historialCargas.length > 0
            ? `últimos 2 meses · ${historialCargas.length === 1 ? "sobre la última sesión cargada" : `sobre las últimas ${historialCargas.length} sesiones cargadas`}`
            : "últimos 2 meses"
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
          <div className="flex items-center justify-between">
            <span>
              {hay1RM ? `1RM estimado: ${fmtKg(maxEpley)} (${ejercicioLider})` : "Sin series registradas"} ·{" "}
              {enProgresion} de {total} en progresión
            </span>
          </div>
        }
      >
        <div className="grid gap-6 p-4 sm:grid-cols-2">
          {/* Columna izquierda: 1RM estimado del ejercicio líder (Epley) + sparkline por sesión */}
          <div className="flex min-w-0 flex-col gap-2">
            <p className="s-t-label m-0 text-subtle-foreground">
              1RM estimado{hay1RM ? ` · ${ejercicioLider}` : ""}
            </p>
            <div
              data-testid="metricas-1rm-epley"
              className="s-t-metric text-foreground"
            >
              {hay1RM ? fmtKg(maxEpley) : "—"}
            </div>

            {/* "Fórmula Epley · ver detalle": detalle de ambas fórmulas (P06) */}
            <Collapsible
              open={formulasOpen}
              onOpenChange={setFormulasOpen}
              title={<span className="s-t-sec text-muted-foreground">Fórmula Epley · ver detalle</span>}
            >
              <div className="s-bloque w-full max-w-[340px] space-y-2 text-foreground">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="s-t-strong m-0">Fórmula de Epley · {hay1RM ? fmtKg(maxEpley) : "—"}</p>
                    <p className="s-t-code m-0 whitespace-nowrap text-muted-foreground">1RM = Peso × (1 + Reps / 30)</p>
                  </div>
                  <Tooltip open={tooltipOpen}>
                    <TooltipTrigger asChild>
                      <IconButton
                        variant="ghost"
                        size="sm"
                        aria-label="Ayuda fórmula Epley"
                        data-testid="help-icon-epley"
                      >
                        <HelpCircle className="s-ic s-ic-16" aria-hidden="true" />
                      </IconButton>
                    </TooltipTrigger>
                    <TooltipContent side="top" className="max-w-[240px]">
                      Variables aplicadas: Peso levantado (kg) y repeticiones realizadas (Reps).
                    </TooltipContent>
                  </Tooltip>
                </div>
                <div data-testid="metricas-1rm-brzycki" className="flex items-start justify-between gap-2">
                  <div>
                    <p className="s-t-strong m-0">Fórmula de Brzycki · {maxBrzycki > 0 ? fmtKg(maxBrzycki) : "—"}</p>
                    <p className="s-t-code m-0 text-muted-foreground">1RM = Peso × (36 / (37 - Reps))</p>
                  </div>
                  <Tooltip open={tooltipOpen}>
                    <TooltipTrigger asChild>
                      <IconButton
                        variant="ghost"
                        size="sm"
                        aria-label="Ayuda fórmula Brzycki"
                        data-testid="help-icon-brzycki"
                      >
                        <HelpCircle className="s-ic s-ic-16" aria-hidden="true" />
                      </IconButton>
                    </TooltipTrigger>
                    <TooltipContent side="top" className="max-w-[240px]">
                      Variables aplicadas: Peso levantado (kg) y repeticiones realizadas (Reps &lt; 37).
                    </TooltipContent>
                  </Tooltip>
                </div>
                <p className="s-t-sec m-0 text-subtle-foreground">Se muestra Epley.</p>
              </div>
            </Collapsible>

            {serie1RM.length >= 2 && (
              <div className="mt-2 max-w-[280px] text-foreground" data-testid="grafico-1rm-sesiones">
                <div className="flex items-stretch gap-2">
                  <div
                    className="s-t-sec flex flex-col justify-between tabular-nums text-subtle-foreground"
                    aria-hidden="true"
                    data-testid="eje-y-1rm"
                  >
                    <span>{fmtKg(Math.max(...serie1RM))}</span>
                    <span>{fmtKg(Math.min(...serie1RM))}</span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <SparklineSvg
                      data={serie1RM}
                      label={`1RM Epley por sesión · ${ejercicioLider}`}
                      testId="sparkline-1rm-sesiones"
                    />
                  </div>
                </div>
                <p className="s-t-sec m-0 mt-1 text-right text-subtle-foreground" data-testid="eje-x-1rm">
                  Sesiones (últimas {serie1RM.length})
                </p>
              </div>
            )}

            {pesoCorporalActual ? (
              <p data-testid="evolucion-peso-corporal" className="s-t-sec m-0 mt-3 tabular-nums text-muted-foreground">
                Peso corporal · {fmtKg(pesoCorporalActual)}
              </p>
            ) : null}
          </div>

          {/* Columna derecha: progresión por ejercicio clave (inicio → actual y % de cambio) */}
          <ul className="m-0 flex list-none flex-col divide-y divide-border p-0" aria-label="Progresión de cargas por ejercicio">
            {ejerciciosClave.length === 0 ? (
              <li className="s-t-body py-3 text-muted-foreground">Sin cargas registradas en los últimos 2 meses.</li>
            ) : (
              ejerciciosClave.map((ej, idx) => {
                const sube = ej.cambioPct > 0;
                const baja = ej.cambioPct < 0;
                return (
                  <li
                    key={ej.ejercicioNombre || idx}
                    data-testid={`ejercicio-prog-${idx}`}
                    className="flex items-center gap-3 py-3"
                    title={`${ej.gananciaKg > 0 ? "+" : ""}${ej.gananciaKg} kg en 2 meses`}
                  >
                    <span className="s-t-body min-w-0 flex-1 truncate text-foreground">{ej.nombre}</span>
                    <span className="s-t-num whitespace-nowrap text-muted-foreground">
                      {String(ej.inicioKg).replace(".", ",")} {"\u2192"} {String(ej.actualKg).replace(".", ",")} kg
                    </span>
                    <Badge
                      variant={sube ? "success" : baja ? "destructive" : "secondary"}
                      className="min-w-[60px] justify-center tabular-nums"
                    >
                      {sube ? <ArrowUp className="s-ic s-ic-16" aria-hidden="true" /> : null}
                      {baja ? <ArrowDown className="s-ic s-ic-16" aria-hidden="true" /> : null}
                      <span className="s-sr">{sube ? "Sube " : baja ? "Baja " : ""}</span>
                      {Math.abs(Math.round(ej.cambioPct))}%
                    </Badge>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      </IslaCardShell>
    </TooltipProvider>
  );
}
