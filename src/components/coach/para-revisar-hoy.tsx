"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ListRow } from "@/components/ui/list-row";
import { StatusBadge, type StatusBadgeVariant } from "@/components/ui/status-badge";
import {
  etiquetaNivelDolor,
  tonoNivelDolor,
  nivelDesdeEva,
  type DolorActivo,
} from "@/lib/dolor";
import { useCobrosStore, type CobroItem } from "@/store/use-cobros-store";
import {
  getDemoCriticalAlerts,
  type CriticalAlert,
} from "@/components/coach/critical-alerts-data";
import { useDemoAlertEstados } from "@/components/coach/critical-alerts-store";
import { ChevronRight } from "@/components/ui/icons-iniciales";
import { StudioButton } from "@/components/coach/glass";
import { diasCalendarioAr, tiempoRelativoAr } from "@/lib/fechas-ar";

export interface ItemRevisarMolestia {
  id: string;
  alumnoId: string;
  alumnoNombre: string;
  zonaArticular: string;
  ejercicioNombre: string;
  eva: number;
  severidad?: string;
  esSintomaAlarma?: boolean;
  fecha?: string;
}

export interface ParaRevisarHoyProps {
  molestias?: DolorActivo[] | ItemRevisarMolestia[];
  cuotasVencidas?: CobroItem[];
  onSelectAlumno?: (alumnoId: string) => void;
  onGestionarCobro?: (alumnoId: string) => void;
  onVerTodasPendientes?: () => void;
  isLiveMode?: boolean;
  /** Informa el total de pendientes (para el subtítulo del saludo). */
  onTotalChange?: (total: number) => void;
  className?: string;
}

/** "Hoy, 10:45" · "Ayer, 18:30" · "Hace 5 días" en hora de Argentina; si no es ISO se devuelve tal cual. */
export function tiempoRelativo(fecha: string | undefined, ahora: Date = new Date()): string {
  return tiempoRelativoAr(fecha, ahora);
}

function diasDesde(fecha: string | undefined, ahora: Date = new Date()): number | null {
  const dias = diasCalendarioAr(fecha, ahora);
  if (dias === null) return null;
  return Math.max(0, dias);
}

interface ItemFilaRevisar {
  id: string;
  tipo: "molestia" | "cuota" | "progreso";
  alumnoId: string;
  alumnoNombre: string;
  badgeTexto: string;
  badgeTono: "danger" | "warning" | "neutral";
  detalle: string;
  tiempo: string;
  prioridad: number;
}

/**
 * Bandeja única 'Para revisar hoy' en Coach Studio (08 §4.1, 07 §8 FIX-05, 09 P07).
 * Reemplaza definitivamente la bandeja roja de alertas críticas.
 * - Header 15 px font-semibold + "Ordenado por prioridad" en 12 px text-muted-foreground.
 * - Filas min-h-14 px-4 py-3 sin card propia, separadas por border-b border-border-subtle.
 * - Estructura: badge semántico suave + nombre 500 + detalle 13 px + tiempo relativo 12 px + chevron.
 * - Sin "Ver ficha →" en azul, sin EVA en mono suelto.
 * - Límite de 5 filas visibles; si hay más de 5, incluir link "Ver las {n} pendientes".
 * - Datos en vivo: consume molestias reales (v_dolor_activo / DolorActivo[]) y cuotas vencidas reales.
 */
export function ParaRevisarHoy({
  molestias: molestiasProp,
  cuotasVencidas: cuotasProp,
  onSelectAlumno,
  onGestionarCobro,
  onVerTodasPendientes,
  isLiveMode = false,
  onTotalChange,
  className,
}: ParaRevisarHoyProps) {
  const cobrosStore = useCobrosStore((s) => s.cobros);
  const demoEstados = useDemoAlertEstados((s) => s.estados);

  // 1. Molestias activas: normalización desde props reales o fallback demo solo en modo no-live
  const listaMolestias = React.useMemo<ItemRevisarMolestia[]>(() => {
    if (molestiasProp !== undefined) {
      return (molestiasProp as any[])
        .filter((m) => !m.estado || String(m.estado).toUpperCase() === "PENDIENTE")
        .map((m) => {
          const eva = typeof m.eva === "number" ? m.eva : m.setNumber || 5;
          const esAlarma = Boolean(m.esSintomaAlarma || m.es_sintoma_alarma || m.severidad === "CRITICA");
          return {
            id: m.id || `molestia-${m.alumnoId || m.alumno_id}`,
            alumnoId: m.alumnoId || m.alumno_id || "demo-alumno",
            alumnoNombre: m.alumnoNombre || m.alumno_nombre || "Alumno",
            zonaArticular: m.zonaArticular || m.zona_articular || m.zona || "Articular",
            ejercicioNombre: m.ejercicioNombre || m.ejercicio_nombre || "Ejercicio general",
            eva,
            severidad: m.severidad,
            esSintomaAlarma: esAlarma,
            fecha: m.fecha || m.fecha_reporte || "Hoy",
          };
        })
        .sort((a, b) => b.eva - a.eva);
    }

    if (isLiveMode) {
      return [];
    }

    // Datos por defecto derivados del modelo demo para tests unitarios / offline
    const alerts = getDemoCriticalAlerts();
    return alerts
      .filter((a) => {
        const estado = demoEstados[a.id] || a.estado || "PENDIENTE";
        return estado === "PENDIENTE" && a.type === "DOLOR";
      })
      .map((a, idx) => {
        const evaCalculado = a.severidad === "CRITICA" || a.esSintomaAlarma ? 8 : (idx === 1 ? 7 : 5);
        return {
          id: a.id,
          alumnoId: a.alumnoId,
          alumnoNombre: a.alumnoNombre,
          zonaArticular: a.zona || "Articular",
          ejercicioNombre: a.ejercicioNombre,
          eva: evaCalculado,
          severidad: a.severidad,
          esSintomaAlarma: Boolean(a.esSintomaAlarma),
          fecha: a.fecha,
        };
      })
      .sort((a, b) => b.eva - a.eva);
  }, [molestiasProp, demoEstados, isLiveMode]);

  // 2. Cuotas vencidas: desde props o cobrosStore
  const listaCuotasVencidas = React.useMemo<CobroItem[]>(() => {
    if (cuotasProp !== undefined) return cuotasProp;
    if (isLiveMode) return [];
    return cobrosStore.filter((c) => c.estado === "VENCIDO");
  }, [cuotasProp, cobrosStore, isLiveMode]);

  // 3. Fusión unificada y priorización estricta (Molestias primero por EVA, luego Cuotas por vencimiento)
  const { totalPendientes, filasVisibles } = React.useMemo(() => {
    const filasMolestias: ItemFilaRevisar[] = [];
    const filasCuotas: ItemFilaRevisar[] = [];

    // Molestias primero (prioridad 100 + eva)
    for (const m of listaMolestias) {
      const nivel = nivelDesdeEva(m.eva, m.esSintomaAlarma || m.severidad === "CRITICA");
      const etiqueta = etiquetaNivelDolor(nivel);
      const tono = tonoNivelDolor(nivel);
      const badgeTexto = etiqueta === "alto" ? "Alto" : etiqueta === "moderado" ? "Moderado" : "Leve";
      const zonaCap = m.zonaArticular
        ? m.zonaArticular.charAt(0).toUpperCase() + m.zonaArticular.slice(1).toLowerCase()
        : "Articular";

      filasMolestias.push({
        id: `m-${m.id}`,
        tipo: "molestia",
        alumnoId: m.alumnoId,
        alumnoNombre: m.alumnoNombre,
        badgeTexto,
        badgeTono: tono,
        detalle: `Dolor ${etiqueta} · ${zonaCap} · EVA ${m.eva}`,
        tiempo: tiempoRelativo(m.fecha),
        prioridad: 100 + m.eva,
      });
    }

    // Cuotas después
    for (const c of listaCuotasVencidas) {
      const dias = diasDesde(c.fechaVencimiento);
      filasCuotas.push({
        id: `c-${c.contratacionId || c.id}`,
        tipo: "cuota",
        alumnoId: c.alumnoId,
        alumnoNombre: c.alumnoNombre,
        badgeTexto: "Cuota",
        badgeTono: "neutral",
        detalle:
          dias === null ? "Cuota vencida" : dias === 0 ? "Cuota vencida hoy" : `Cuota vencida hace ${dias} ${dias === 1 ? "día" : "días"}`,
        tiempo: dias === null ? "Vencida" : dias === 0 ? "Hoy" : dias === 1 ? "Ayer" : `Hace ${dias} días`,
        prioridad: 50,
      });
    }

    const total = filasMolestias.length + filasCuotas.length;

    // En las 5 filas visibles: prioriza molestias primero, y si hay cuotas vencidas
    // asegura que las cuotas tengan visibilidad inmediata (ej. hasta 3-4 molestias + cuotas)
    let visibles: ItemFilaRevisar[] = [];
    if (filasCuotas.length > 0 && filasMolestias.length >= 4) {
      visibles = [...filasMolestias.slice(0, 3), ...filasCuotas.slice(0, 2)];
    } else {
      visibles = [...filasMolestias, ...filasCuotas].slice(0, 5);
    }

    return { totalPendientes: total, filasVisibles: visibles };
  }, [listaMolestias, listaCuotasVencidas]);

  const tieneMasDeCinco = totalPendientes > 5;

  React.useEffect(() => {
    onTotalChange?.(totalPendientes);
  }, [onTotalChange, totalPendientes]);

  if (totalPendientes === 0) {
    return (
      <Card
        role="region"
        aria-labelledby="hoy-t"
        data-testid="para-revisar-hoy-container"
        className={cn("s-card--destacada flex flex-col h-full", className)}
      >
        <div className="s-card__cab flex items-center justify-between px-4 py-3 border-b border-border">
          <h2 id="hoy-t" className="s-t-bs text-base font-semibold text-foreground m-0">
            Para revisar hoy
          </h2>
          <span className="s-t-sec hidden sm:inline text-xs text-subtle-foreground">Ordenado por prioridad</span>
        </div>
        <EmptyState
          data-testid="para-revisar-hoy-empty"
          title="Nada urgente por hoy."
          description="No hay molestias activas ni cobros vencidos que requieran tu atención inmediata."
          bordered={false}
          className="flex-1 justify-center"
        />
      </Card>
    );
  }

  return (
    <Card
      role="region"
      aria-labelledby="hoy-t"
      data-testid="para-revisar-hoy-container"
      className={cn("s-card--destacada flex flex-col h-full", className)}
    >
      <div className="s-card__cab flex items-center justify-between px-4 py-3 border-b border-border">
        <h2 id="hoy-t" className="s-t-bs text-base font-semibold text-foreground m-0">
          Para revisar hoy
        </h2>
        <span className="s-t-sec hidden sm:inline text-xs text-subtle-foreground">Ordenado por prioridad</span>
      </div>

      <div data-testid="para-revisar-hoy-list" className="flex flex-col divide-y divide-border">
        {filasVisibles.map((item, idxFila) => {
          // Studio v3 (C3, K7): peligro suave / advertencia suave / neutro.
          const badgeVariant: StatusBadgeVariant =
            item.badgeTono === "danger" ? "danger" : item.badgeTono === "warning" ? "warning" : "neutral";

          const testId =
            item.tipo === "molestia"
              ? "revisar-item-molestia"
              : "revisar-item-cuota";

          const handleClick = () => {
            if (item.tipo === "cuota" && onGestionarCobro) {
              onGestionarCobro(item.alumnoId);
            } else if (onSelectAlumno) {
              onSelectAlumno(item.alumnoId);
            }
          };

          return (
            // En 390 px se muestran las 3 más prioritarias (objetivo Movil.html)
            <div key={item.id} className={idxFila >= 3 ? "hidden sm:block" : undefined}>
              <ListRow
                data-testid={testId}
                onClick={handleClick}
                size="double"
                className="flex items-center gap-3 w-full px-4 py-3 text-left"
                leading={
                  <StatusBadge variant={badgeVariant} className="whitespace-nowrap">
                    {item.badgeTexto}
                  </StatusBadge>
                }
                title={
                  <span className="s-t-strong block text-sm font-semibold text-foreground truncate">
                    {item.alumnoNombre}
                  </span>
                }
                detail={
                  <span className="s-t-body block text-sm text-muted-foreground truncate">{item.detalle}</span>
                }
                meta={
                  <span className="s-t-sec text-xs text-subtle-foreground whitespace-nowrap hidden sm:inline">
                    {item.tiempo}
                  </span>
                }
                trailing={
                  <ChevronRight
                    className="s-ic s-ic-16 hidden sm:block text-subtle-foreground shrink-0"
                    aria-hidden="true"
                  />
                }
              />
            </div>
          );
        })}
      </div>

      {tieneMasDeCinco && (
        <div className="s-card__pie p-3 px-4 justify-center text-center border-t border-border">
          <StudioButton type="button" variant="link" size="sm" onClick={onVerTodasPendientes}>
            Ver las {totalPendientes} pendientes
          </StudioButton>
        </div>
      )}
    </Card>
  );
}
