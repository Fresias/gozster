"use client";

import * as React from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { claveDia, horaLocal } from "@/lib/clases";
import { cancelarIntencionPendiente } from "@/lib/intencion-studio";
import { recibirClasesHoyStudio, useClasesStore } from "@/store/use-clases-store";
import { useInicioStudioSync, type BloqueClasesHoy } from "@/store/use-inicio-studio-sync";
import type { Clase } from "@/types/database.types";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { EmptyState } from "@/components/ui/empty-state";
import { Calendar, Plus } from "@/components/ui/icons-iniciales";
import { Progress } from "@/components/ui/progress";
import { despuesDelArranqueStudio } from "@/lib/arranque-studio";
import { pedirCrearClase } from "./agenda/pedido-crear-clase";
import { useReloj } from "./agenda/use-reloj";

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

export interface ClasesHoyAtajosChatProps {
  clases?: Clase[];
  reservas?: Array<{ clase_id: string; estado: string }>;
  fechaReferencia?: Date | string;
  /** En vivo nunca se completa con clases de demo (FIX-08). */
  isLiveMode?: boolean;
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
  FUERZA: "Fuerza y acondicionamiento",
  RUTINAS: "Rutina online",
};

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

  /** Hora fijada por quien la usa (pruebas); null, la del reloj. */
  const horaFijaMs = fechaReferencia || testAhora ? fechaBase.getTime() : null;

  return { clasesHoy, horaFijaMs, cargando: cargando || (clasesProp === undefined && isLiveMode && cargandoClasesHoy && clasesHoy.length === 0), listas };
}

/**
 * GOZS-1403: en modo real, leer las clases de hoy (1 query liviana o caché de Agenda si ya está
 * fresca) para no mostrar el falso vacío inicial. ADR-007 T07: lo dispara el bloque, que ya
 * trae el store de clases en su chunk diferido.
 */
function useCargaClasesHoy(isLiveMode: boolean, clasesProp: Clase[] | undefined) {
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
}

/**
 * GOZS-1742 · Inicio móvil G1: la próxima clase de hoy (la que no terminó) es la primera fila de la
 * lista. Sin clases pendientes hoy no dibuja nada.
 */
export function FilaProximaClase({
  clases: clasesProp,
  reservas: reservasProp,
  fechaReferencia,
  isLiveMode = false,
  onPresente,
}: Pick<ClasesHoyAtajosChatProps, "clases" | "reservas" | "fechaReferencia" | "isLiveMode"> & {
  /** Avisa si hay una próxima clase (la lista deja su lugar a otro pendiente cuando no hay). */
  onPresente?: (hay: boolean) => void;
}) {
  const storeReservas = useClasesStore((s) => s.agendaReservas);
  const { clasesHoy, horaFijaMs } = useClasesDeHoy({ clases: clasesProp, fechaReferencia, isLiveMode });
  useCargaClasesHoy(isLiveMode, clasesProp);
  const proximaId = useReloj(
    (ahoraMs) =>
      clasesHoy.find((c) => new Date(c.inicio).getTime() + (c.duracion_minutos || 60) * 60_000 > ahoraMs)?.id ?? "",
    horaFijaMs,
  );
  const clase = clasesHoy.find((c) => c.id === proximaId);
  React.useEffect(() => {
    onPresente?.(Boolean(clase));
  }, [clase, onPresente]);
  if (!clase) return null;
  const anotados = (reservasProp ?? storeReservas).filter((r) => r.clase_id === clase.id && r.estado === "ANOTADO").length;
  const disciplina = NOMBRES_DISCIPLINA[clase.actividad] || clase.actividad;
  const hora = horaLocal(clase.inicio);
  return (
    <li className="s-inicio-fila" data-testid="inicio-proxima-clase">
      <span className="s-inicio-fila__icono" aria-hidden="true">
        <Calendar className="s-ic s-ic-20" />
      </span>
      <span className="s-inicio-fila__textos">
        <span className="s-t-strong s-inicio-fila__nombre">
          {disciplina} <span className="s-t-num">{hora}</span>
        </span>
        <span className="s-inicio-fila__detalle">
          Hoy · {anotados} {anotados === 1 ? "anotado" : "anotados"}
        </span>
      </span>
      <Link
        href="/studio/agenda"
        prefetch={false}
        onPointerLeave={() => cancelarIntencionPendiente("/studio/agenda")}
        className="s-btn s-btn--secundario s-inicio-fila__accion"
        aria-label={`Ver la clase de ${disciplina} de las ${hora}`}
      >
        Ver clase
      </Link>
    </li>
  );
}

/**
 * Bloque 'Clases de hoy' en Coach Studio (08 §4.1, objetivo Inicio.html).
 * - Cabecera con título `s-t-bs` y enlace "Ver agenda" (Studio v3 · L02-P07).
 * - Filas: hora `s-t-num`, clase, barra fina de ocupación y cupos "ocupados/capacidad"; la clase en curso
 *   lleva fondo `bg-accent` y ficha "Ahora".
 * - Pie con «Nueva clase» (lleva a Agenda y abre «Crear clase»). Los alumnos sin entrenar pasaron a «Para revisar hoy».
 */
export function ClasesHoyAtajosChat({
  clases: clasesProp,
  reservas: reservasProp,
  fechaReferencia,
  isLiveMode = false,
  onConteoHoy,
  className,
}: ClasesHoyAtajosChatProps) {
  const storeReservas = useClasesStore((s) => s.agendaReservas);
  const { clasesHoy, horaFijaMs, cargando: cargandoClasesHoy, listas } = useClasesDeHoy({
    clases: clasesProp,
    fechaReferencia,
    isLiveMode,
  });

  useCargaClasesHoy(isLiveMode, clasesProp);

  // Las que están en curso, como texto: el bloque se vuelve a dibujar solo cuando una empieza o termina.
  const enCurso = useReloj(
    (ahoraMs) =>
      clasesHoy
        .filter((c) => {
          const inicioMs = new Date(c.inicio).getTime();
          return ahoraMs >= inicioMs && ahoraMs < inicioMs + (c.duracion_minutos || 60) * 60_000;
        })
        .map((c) => c.id)
        .join(" "),
    horaFijaMs,
  ).split(" ");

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

  return (
    <Card
      role="region"
      aria-labelledby="clases-t"
      data-testid="clases-hoy-container"
      className={cn("flex flex-col", className)}
    >
      <div className="s-card__cab flex items-center justify-between px-4 py-3 border-b border-border">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h2 id="clases-t" className="s-t-bs text-base font-semibold text-foreground m-0">
            Clases de hoy
          </h2>
          {conteoHoy ? (
            <span className="s-t-sec text-xs text-subtle-foreground tabular-nums">
              {conteoHoy} {conteoHoy === 1 ? "clase" : "clases"}
            </span>
          ) : null}
        </div>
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
        <div data-testid="clases-hoy-list" className="flex flex-col divide-y divide-border">
          {clasesHoy.map((c) => {
            const ocupados = contarOcupados(c.id);
            const disciplina = NOMBRES_DISCIPLINA[c.actividad] || c.actividad;
            const hora = horaLocal(c.inicio);
            const esAhora = enCurso.includes(c.id);

            return (
              <div
                key={c.id}
                data-testid="clase-hoy-card"
                className={cn(
                  "s-clase-hoy flex items-center gap-3 text-sm text-foreground",
                  esAhora && "bg-accent text-accent-foreground"
                )}
              >
                <span className="s-t-num font-mono text-sm w-12 tabular-nums">{hora}</span>
                <span className={cn("flex-1 min-w-0 truncate", esAhora ? "s-t-strong font-semibold" : "s-t-body")}>{disciplina}</span>
                {esAhora ? <Chip variant="outline">Ahora</Chip> : null}
                {c.capacidad ? (
                  <Progress
                    className="s-clase-hoy__barra"
                    value={ocupados}
                    max={c.capacidad}
                    valueText={`${ocupados} de ${c.capacidad} lugares ocupados`}
                    aria-label={`Ocupación de ${disciplina} de las ${hora}`}
                  />
                ) : null}
                <span className="s-t-num text-sm text-muted-foreground tabular-nums whitespace-nowrap">
                  {c.capacidad == null
                    ? `${ocupados} ${ocupados === 1 ? "inscripto" : "inscriptos"}`
                    : `${ocupados}/${c.capacidad}`}
                </span>
              </div>
            );
          })}
        </div>
      )}

      <div className="s-card__pie border-t border-border">
        <Link
          href="/studio/agenda"
          prefetch={false}
          onPointerLeave={() => cancelarIntencionPendiente("/studio/agenda")}
          // En captura: el armazón navega en captura y la Agenda se monta antes de que llegue un `onClick`.
          onClickCapture={pedirCrearClase}
          className="s-btn s-btn--secundario s-btn--sm"
          data-testid="clases-hoy-nueva"
        >
          <Plus className="s-ic s-ic-16" aria-hidden="true" />
          Nueva clase
        </Link>
      </div>
    </Card>
  );
}
