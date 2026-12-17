"use client";

import * as React from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { claveDia, horaLocal } from "@/lib/clases";
import { cancelarIntencionPendiente } from "@/lib/intencion-studio";
import { recibirClasesHoyStudio, useClasesStore } from "@/store/use-clases-store";
import { useInicioStudioSync, type BloqueClasesHoy } from "@/store/use-inicio-studio-sync";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { Clase } from "@/types/database.types";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Calendar } from "@/components/ui/icons";
import { StudioButton } from "@/components/coach/glass";
import { despuesDelArranqueStudio } from "@/lib/arranque-studio";

/**
 * GOZS-1560 (OPT-02): el bloque `clases_hoy` de `sync_studio` (y del snapshot local) entra al store
 * de clases apenas este módulo se evalúa y cada vez que llega uno nuevo, antes de cualquier render:
 * «Clases de hoy» se pinta con datos en el primer cuadro y no hay consulta aparte a `clases`.
 */
let bloqueClasesAplicado: BloqueClasesHoy | null = null;
let clasesHoyDesdeSync = false;
function aplicarBloqueClasesHoy(): void {
  const { userId, clasesHoy } = useInicioStudioSync.getState();
  if (!userId || !clasesHoy) {
    clasesHoyDesdeSync = false;
    bloqueClasesAplicado = null;
    return;
  }
  if (clasesHoy === bloqueClasesAplicado) return;
  bloqueClasesAplicado = clasesHoy;
  clasesHoyDesdeSync = recibirClasesHoyStudio(
    userId,
    clasesHoy as Parameters<typeof recibirClasesHoyStudio>[1],
  );
}
aplicarBloqueClasesHoy();
useInicioStudioSync.subscribe(aplicarBloqueClasesHoy);

export interface AlumnoRiesgoAbandono {
  id: string;
  nombreCompleto: string;
  diasSinEntrenar?: number;
}

export interface ClasesHoyAtajosChatProps {
  clases?: Clase[];
  reservas?: Array<{ clase_id: string; estado: string }>;
  fechaReferencia?: Date | string;
  alumnosSinEntrenar?: AlumnoRiesgoAbandono[];
  totalSinEntrenar?: number;
  /** En vivo nunca se completa con clases de demo (FIX-08). */
  isLiveMode?: boolean;
  onOpenChat?: (alumnoId: string, alumnoNombre: string) => void;
  /**
   * ADR-007 T07 (GOZS-1545): el bloque se carga diferido (con su store de clases) y le informa a
   * Inicio cuántas clases hay hoy para el saludo; null mientras todavía no se sabe («—»).
   */
  onConteoHoy?: (conteo: number | null) => void;
  className?: string;
}

const NOMBRES_DISCIPLINA: Record<string, string> = {
  FUNCIONAL: "Funcional",
  BOXEO: "Boxeo",
  FUERZA: "Fuerza y Acondicionamiento",
  RUTINAS: "Rutinas",
};

const getInitials = (nombre: string) =>
  nombre
    .split(" ")
    .filter(Boolean)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

/**
 * Clases del día (no canceladas) ordenadas por hora. Fuente única para el bloque
 * "Clases de hoy" y para el subtítulo del saludo ("{n} clases hoy").
 */
export function useClasesDeHoy({
  clases: clasesProp,
  fechaReferencia,
  isLiveMode = false,
}: Pick<ClasesHoyAtajosChatProps, "clases" | "fechaReferencia" | "isLiveMode"> = {}) {
  const storeClases = useClasesStore((s) => s.clases);
  const testAhora = useClasesStore((s) => s.testAhora);
  const clasesHoyCargadas = useClasesStore((s) => s.clasesHoyCargadas);
  const cargandoClasesHoy = useClasesStore((s) => s.cargandoClasesHoy);

  const fechaBase = React.useMemo(() => {
    if (fechaReferencia) return new Date(fechaReferencia);
    if (testAhora) return new Date(testAhora);
    return new Date();
  }, [fechaReferencia, testAhora]);

  const hoyClave = claveDia(fechaBase);

  const clasesHoy = React.useMemo(() => {
    const lista: Clase[] = clasesProp ?? storeClases;
    return lista
      .filter((c) => claveDia(c.inicio) === hoyClave && c.estado !== "CANCELADA")
      .sort((a, b) => a.inicio.localeCompare(b.inicio));
  }, [clasesProp, storeClases, hoyClave]);

  const cargando =
    clasesProp === undefined && isLiveMode && !clasesHoyCargadas && clasesHoy.length === 0;
  const listas = clasesProp !== undefined || !isLiveMode || clasesHoyCargadas || clasesHoy.length > 0;

  return { clasesHoy, fechaBase, cargando: cargando || (clasesProp === undefined && isLiveMode && cargandoClasesHoy && clasesHoy.length === 0), listas };
}

/**
 * Bloque 'Clases de hoy' en Coach Studio (08 §4.1, objetivo Inicio.html).
 * - Cabecera con título `s-t-bs` y enlace "Ver agenda" (Studio v3 · L02-P07).
 * - Filas compactas de 40 px: hora `s-t-num`, clase, cupos "ocupados / capacidad"; la clase en curso
 *   lleva fondo `bg-accent` y ficha "Ahora".
 * - Pie con avatares apilados, "{n} sin entrenar hace +7 días" y "Escribirles" (solo si hay alumnos reales).
 */
export function ClasesHoyAtajosChat({
  clases: clasesProp,
  reservas: reservasProp,
  fechaReferencia,
  alumnosSinEntrenar: alumnosProp,
  totalSinEntrenar: totalSinEntrenarProp,
  isLiveMode = false,
  onOpenChat,
  onConteoHoy,
  className,
}: ClasesHoyAtajosChatProps) {
  const storeReservas = useClasesStore((s) => s.agendaReservas);
  const { clasesHoy, fechaBase, cargando: cargandoClasesHoy, listas } = useClasesDeHoy({
    clases: clasesProp,
    fechaReferencia,
    isLiveMode,
  });

  // GOZS-1403: en modo real, leer las clases de hoy (1 query liviana o caché de Agenda si ya está
  // fresca) para no mostrar el falso vacío inicial. ADR-007 T07: lo dispara el bloque, que ya
  // trae el store de clases en su chunk diferido.
  React.useEffect(() => {
    if (!isLiveMode || clasesProp !== undefined) return;
    // ADR-007 T07: en el arranque espera a `sync_studio` (un solo viaje); después corre en el acto.
    return despuesDelArranqueStudio(() => {
      // GOZS-1560: el bloque de `sync_studio` ya es la lectura del día; revalida el próximo sync.
      aplicarBloqueClasesHoy();
      if (clasesHoyDesdeSync) return;
      void useClasesStore.getState().cargarClasesHoyStudio();
    });
  }, [isLiveMode, clasesProp]);

  const conteoHoy = listas ? clasesHoy.length : null;
  React.useEffect(() => {
    onConteoHoy?.(conteoHoy);
  }, [conteoHoy, onConteoHoy]);

  const contarOcupados = React.useCallback(
    (claseId: string) => {
      const lista = reservasProp ?? storeReservas;
      return lista.filter((r) => r.clase_id === claseId && r.estado === "ANOTADO").length;
    },
    [reservasProp, storeReservas]
  );

  const listaAlumnosSinEntrenar = alumnosProp ?? [];
  const sinEntrenarCount = totalSinEntrenarProp ?? listaAlumnosSinEntrenar.length;

  const abrirChat = (a: AlumnoRiesgoAbandono) => {
    if (onOpenChat) onOpenChat(a.id, a.nombreCompleto);
    else useCoachStudioStore.getState().openChatForAlumno(a.id);
  };

  return (
    <Card
      role="region"
      aria-labelledby="clases-t"
      data-testid="clases-hoy-container"
      className={cn("s-card--destacada flex flex-col h-full", className)}
    >
      <div className="s-card__cab flex items-center justify-between px-4 py-3 border-b border-border">
        <h2 id="clases-t" className="s-t-bs text-base font-semibold text-foreground m-0">
          Clases de hoy
        </h2>
        <Link
          href="/studio/agenda"
          prefetch={false}
          onPointerLeave={() => cancelarIntencionPendiente("/studio/agenda")}
          className="s-btn s-btn--enlace s-btn--sm text-sm text-foreground underline underline-offset-2 hover:text-muted-foreground"
        >
          Ver agenda
        </Link>
      </div>

      {cargandoClasesHoy ? (
        <div
          role="status"
          aria-live="polite"
          data-testid="clases-hoy-cargando"
          className="flex flex-1 flex-col justify-center gap-2 p-4"
        >
          <div className="h-8 w-full animate-pulse rounded-lg bg-muted" aria-hidden="true" />
          <div className="h-8 w-4/5 animate-pulse rounded-lg bg-muted" aria-hidden="true" />
          <span className="sr-only">Cargando clases de hoy…</span>
        </div>
      ) : clasesHoy.length === 0 ? (
        <EmptyState
          data-testid="clases-hoy-empty"
          title="Sin clases programadas para hoy."
          description="No hay actividades pautadas en la agenda de la jornada."
          bordered={false}
          size="compact"
          icon={<Calendar className="s-ic s-ic-24" aria-hidden="true" />}
          className="flex-1"
        />
      ) : (
        <div data-testid="clases-hoy-list" className="p-2 flex flex-col gap-1">
          {clasesHoy.map((c) => {
            const ocupados = contarOcupados(c.id);
            const disciplina = NOMBRES_DISCIPLINA[c.actividad] || c.actividad;
            const hora = horaLocal(c.inicio);
            const nowMs = fechaBase.getTime();
            const inicioMs = new Date(c.inicio).getTime();
            const finMs = inicioMs + (c.duracion_minutos || 60) * 60 * 1000;
            const esAhora = nowMs >= inicioMs && nowMs < finMs;

            return (
              <div
                key={c.id}
                data-testid="clase-hoy-card"
                className={cn(
                  "s-fila s-fila--compacta flex items-center gap-3 px-2 py-2 rounded-lg text-sm text-foreground",
                  esAhora && "bg-accent text-accent-foreground"
                )}
              >
                <span className="s-t-num font-mono text-sm w-12 tabular-nums">{hora}</span>
                <span className={cn("flex-1 min-w-0 truncate", esAhora ? "s-t-strong font-semibold" : "s-t-body")}>{disciplina}</span>
                {esAhora ? (
                  <span className="s-chip s-chip--contorno s-t-sec text-xs font-medium px-2 py-0.5 rounded-full bg-card border border-border text-foreground whitespace-nowrap">
                    Ahora
                  </span>
                ) : (
                  <span className="s-t-num text-sm text-muted-foreground tabular-nums whitespace-nowrap">
                    {c.capacidad == null
                      ? `${ocupados} ${ocupados === 1 ? "inscripto" : "inscriptos"}`
                      : `${ocupados} / ${c.capacidad}`}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}

      {sinEntrenarCount > 0 && listaAlumnosSinEntrenar.length > 0 && (
        <div
          data-testid="seccion-sin-entrenar"
          className="s-card__pie mt-auto px-4 py-3 border-t border-border flex items-center gap-2"
        >
          <div className="s-avatares flex">
            {listaAlumnosSinEntrenar.slice(0, 3).map((a) => (
              <span
                key={a.id}
                title={a.nombreCompleto}
                className="s-avatar s-avatar--sm inline-flex items-center justify-center rounded-full bg-muted text-xs font-semibold text-foreground"
              >
                {getInitials(a.nombreCompleto)}
              </span>
            ))}
          </div>
          <span className="s-t-body min-w-0 text-sm text-muted-foreground truncate">
            {sinEntrenarCount} sin entrenar hace +7 días
          </span>
          <StudioButton
            type="button"
            variant="link"
            size="sm"
            onClick={() => {
              const primero = listaAlumnosSinEntrenar[0];
              if (primero) abrirChat(primero);
            }}
            data-testid="quick-contact-btn"
            aria-label={`Escribirles a los ${sinEntrenarCount} alumnos sin entrenar`}
            className="ml-auto shrink-0"
          >
            Escribirles
          </StudioButton>
        </div>
      )}
    </Card>
  );
}
