import * as React from "react";
import type { HistoricalLoadEntry } from "@/types/historial";
import { filasDesdeHistorial, mejor1RM, type FilaMarca } from "@/lib/ficha-marcas";
import { GraficoUnRM } from "@/components/coach/student-detail/grafico-1rm";
import { IslaCardShell } from "./isla-card-shell";
import { Badge } from "@/components/ui/badge";
import { Collapsible } from "@/components/ui/collapsible";
import { IconButton } from "@/components/ui/icon-button";
import { HelpCircle } from "@/components/ui/icons";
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
import { formatearNumero, formatearPorcentaje } from "@/lib/formato";

export interface IslaMetricas1RMProps {
  historialCargas?: HistoricalLoadEntry[];
  /** OPT-03: mejor peso por (ejercicio, reps) de todo el historial (`ficha_alumno.marcas.mejores`). */
  mejoresServidor?: FilaMarca[];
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

export function IslaMetricas1RM({
  historialCargas = [],
  mejoresServidor,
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
  // OPT-03: con la ficha en vivo, el 1RM sale de las marcas del servidor (todo el historial, no solo la
  // página cargada); sin ellas, de las series cargadas. Misma fórmula en los dos casos (`mejor1RM`).
  const { maxEpley, maxBrzycki, ejercicioLider } = React.useMemo(
    () => mejor1RM(mejoresServidor ?? filasDesdeHistorial(historialCargas)),
    [historialCargas, mejoresServidor],
  );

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
    if (!Array.isArray(historialCargas) || !hay1RM) return [] as { fecha: string; kg: number }[];
    const asc = [...historialCargas].sort(
      (a, b) =>
        new Date(a.sesion?.fecha || (a as any).fecha || 0).getTime() -
        new Date(b.sesion?.fecha || (b as any).fecha || 0).getTime()
    );
    const out: { fecha: string; kg: number }[] = [];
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
      if (best > 0) out.push({ fecha: entry.sesion?.fecha ?? "", kg: Math.round(best * 10) / 10 });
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
        // OPT-03: el 1RM es de todo el historial (marcas del servidor, decisión de Gabriel); la progresión y
        // los gráficos siguen sobre las sesiones cargadas y se aclara sobre cuántas.
        meta={
          historialCargas.length === 0 ? (
            "últimos 2 meses"
          ) : (
            // A la vista va lo corto; el lector de pantalla recibe la aclaración completa.
            <>
              <span className="sr-only">
                {`últimos 2 meses · progresión sobre ${historialCargas.length === 1 ? "la " : "las "}`}
              </span>
              {historialCargas.length === 1 ? "última sesión" : `últimas ${historialCargas.length} sesiones`}
              <span className="sr-only">{historialCargas.length === 1 ? " cargada" : " cargadas"}</span>
            </>
          )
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
        <div className="s-isla-cuerpo grid gap-x-8 gap-y-4 sm:grid-cols-2">
          {/* Columna izquierda: 1RM estimado del ejercicio líder (Epley) + sparkline por sesión */}
          <div className="flex min-w-0 flex-col gap-1">
            <p className="s-t-label m-0 text-subtle-foreground">
              1RM estimado{hay1RM ? ` · ${ejercicioLider}` : ""}
            </p>
            <div
              data-testid="metricas-1rm-epley"
              className="s-t-metric text-foreground"
            >
              {hay1RM ? fmtKg(maxEpley) : "—"}
            </div>

            {serie1RM.length >= 2 && (
              <GraficoUnRM puntos={serie1RM} ejercicio={ejercicioLider} />
            )}

            {/* "Fórmula Epley · ver detalle": detalle de ambas fórmulas (P06) */}
            <Collapsible
              className="s-colapsa--texto"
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

            {pesoCorporalActual ? (
              <p data-testid="evolucion-peso-corporal" className="s-t-sec m-0 tabular-nums text-muted-foreground">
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
                    className="flex items-center gap-3 py-2.5"
                    title={`${ej.gananciaKg > 0 ? "+" : ""}${formatearNumero(ej.gananciaKg)} kg en 2 meses`}
                  >
                    <span className="s-t-body min-w-0 flex-1 leading-tight text-foreground">{ej.nombre}</span>
                    <span className="s-t-num whitespace-nowrap text-muted-foreground">
                      {String(ej.inicioKg).replace(".", ",")} {"\u2192"} {String(ej.actualKg).replace(".", ",")} kg
                    </span>
                    <Badge
                      variant={sube ? "success" : baja ? "destructive" : "secondary"}
                      className="min-w-[60px] shrink-0 justify-center tabular-nums"
                    >
                      <span className="s-sr">{sube ? "Sube " : baja ? "Baja " : ""}</span>
                      {/* El signo va por CSS: el lector de pantalla ya dice «Sube» o «Baja». */}
                      <span className={sube ? "before:content-['+']" : baja ? "before:content-['−']" : undefined}>
                        {formatearPorcentaje(Math.abs(ej.cambioPct), 0)}
                      </span>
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
