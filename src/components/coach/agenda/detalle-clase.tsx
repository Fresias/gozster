"use client";

import * as React from "react";
import {
  AlertCircle,
  Check,
  Pencil,
  RotateCcw,
  Trophy,
  UserPlus,
  Users,
  X,
} from "@/components/ui/icons";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { NOMBRE_ACTIVIDAD } from "@/components/ui/days-strip";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { IconButton } from "@/components/ui/icon-button";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { StudioButton } from "@/components/coach/glass";
import {
  ETIQUETA_SENSACION,
  MAX_LARGO_NOTA_CLASE,
  SENSACIONES_CLASE,
  horaLocal,
  ocupaCupo,
  resumirSensacionesClase,
} from "@/lib/clases";
import { fechaLarga } from "@/lib/fechas-ar";
import type { ReservaAgenda } from "@/store/use-clases-store";
import type { Clase, SensacionClase } from "@/types/database.types";
import type { NotaClase } from "./use-nota-clase";
import { useReloj } from "./use-reloj";

/** Lo que comparten el panel de Semana, el de Día y la hoja lateral. */
export interface AccionesDetalleClase {
  anotados: ReservaAgenda[];
  /** Entrenadores de la clase elegida, o «Sin asignar». */
  entrenadorNombre: string;
  /** Hora fija (pruebas); null, la del reloj. */
  ahoraFijoMs: number | null;
  abrirAnotarAlumno: () => void;
  abrirDialogoCancelar: () => void;
  abrirDialogoEditar: (clase: Clase) => void;
  onReactivarClase: (claseId: string) => Promise<void>;
  marcarAusente: (reservaId: string) => Promise<void | boolean>;
  accionEnCurso: string | null;
  quitarAnotadoCoach: (reservaId: string) => Promise<void | boolean>;
  feedbacksPorReserva?: Record<string, SensacionClase>;
  nota: NotaClase;
}

interface DetalleClaseProps extends AccionesDetalleClase {
  seleccionada: Clase;
  /** Dentro de la hoja lateral el detalle va sin marco propio (K4 plana). */
  plano?: boolean;
  /** Con el vidrio prendido, el panel al lado de la grilla se puede cerrar (vuelve a la grilla sola). */
  onCerrar?: () => void;
}

/**
 * Panel de detalle y gestión de la clase seleccionada. Sin `key` propia: en la hoja, pasar a otra clase
 * actualiza este mismo panel; en Semana y Día lo remonta la `key` del `ViewTransition` que lo envuelve.
 */
export function DetalleClase({
  seleccionada,
  anotados,
  ahoraFijoMs,
  abrirAnotarAlumno,
  abrirDialogoCancelar,
  abrirDialogoEditar,
  onReactivarClase,
  marcarAusente,
  accionEnCurso,
  quitarAnotadoCoach,
  feedbacksPorReserva,
  nota,
  entrenadorNombre,
  plano,
  onCerrar,
}: DetalleClaseProps) {
  // Sin compilador, como en la pantalla sin partir. La hora llega por `useReloj`.
  "use no memo";
  const ocupadosCount = anotados.filter((r) => ocupaCupo(r)).length;
  const capacidad = seleccionada.capacidad;
  const cupoLleno = capacidad !== null && ocupadosCount >= capacidad;
  const disponibles = capacidad !== null ? Math.max(0, capacidad - ocupadosCount) : null;
  const porcentajeOcupacion =
    capacidad !== null && capacidad > 0
      ? Math.min(100, Math.round((ocupadosCount / capacidad) * 100))
      : 0;

  const finMs = new Date(seleccionada.inicio).getTime() + (seleccionada.duracion_minutos || 60) * 60_000;
  const inicioMs = new Date(seleccionada.inicio).getTime();
  const claseIniciada = useReloj((ahoraMs) => inicioMs <= ahoraMs, ahoraFijoMs);
  const sinTerminar = useReloj((ahoraMs) => ahoraMs < finMs, ahoraFijoMs);
  const enCurso = claseIniciada && sinTerminar && seleccionada.estado === "PROGRAMADA";
  const feedbacksMap = feedbacksPorReserva ?? {};
  const resumenSensaciones = resumirSensacionesClase(anotados, feedbacksMap);
  const notaActual = seleccionada.nota ?? "";
  const { notaDraft, setNotaDraft, guardandoNota, handleGuardarNota } = nota;
  const notaModificada = notaDraft.trim() !== notaActual.trim();

  return (
    <Card
      variant={plano ? "flat" : "default"}
      className="space-y-4 p-4"
      data-testid="class-detail"
    >
      {/* Encabezado (objetivo Agenda.html): "Funcional · 18:00", fecha, duración y cupo */}
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className={onCerrar ? "s-t-bs m-0 flex items-center gap-2 text-foreground" : "s-t-bs m-0 text-foreground"}>
            {onCerrar && (
              <i
                className={seleccionada.actividad === "FUNCIONAL" ? "s-dot s-dot--funcional" : "s-dot s-dot--boxeo"}
                aria-hidden="true"
              />
            )}
            {NOMBRE_ACTIVIDAD[seleccionada.actividad]} · {horaLocal(seleccionada.inicio)}
          </h2>
          {enCurso && <Chip variant="outline">Ahora</Chip>}
          {cupoLleno && (
            <Badge variant="warning" data-testid="class-full-badge">
              Cupo lleno
            </Badge>
          )}
          {onCerrar && (
            <IconButton
              size="sm"
              className="ml-auto"
              onClick={onCerrar}
              aria-label="Cerrar el detalle de la clase"
              data-testid="class-detail-close-btn"
            >
              <X className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
            </IconButton>
          )}
        </div>
        <p className="s-t-body m-0 text-muted-foreground">
          {fechaLarga(seleccionada.inicio)} · {seleccionada.duracion_minutos} min ·{" "}
          {capacidad !== null ? `${ocupadosCount} de ${capacidad} cupos` : "cupo libre"}
        </p>
        <p className="s-t-body m-0 text-muted-foreground" data-testid="class-detail-coach">
          Entrenador a cargo: {entrenadorNombre}
        </p>
      </div>

      {seleccionada.estado === "PROGRAMADA" && (
        <div className="flex flex-wrap items-center gap-2">
          <StudioButton
            variant="default"
            onClick={abrirAnotarAlumno}
            disabled={cupoLleno}
            aria-describedby={cupoLleno ? "class-full-badge-hint" : undefined}
            data-testid="enroll-student-dialog-btn"
          >
            <UserPlus className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
            Anotar alumno
          </StudioButton>
          {cupoLleno && (
            <span id="class-full-badge-hint" className="sr-only">
              Cupo lleno: no se admiten nuevas inscripciones
            </span>
          )}
          <StudioButton
            variant="outline"
            onClick={() => abrirDialogoEditar(seleccionada)}
            data-testid="edit-class-dialog-btn"
          >
            <Pencil className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
            Editar clase
          </StudioButton>
          <Link
            href={`/studio/ranking-funcional?claseId=${seleccionada.id}`}
            prefetch={false}
            data-testid="class-ranking-btn"
            className="s-btn s-btn--contorno inline-flex h-9 items-center justify-center gap-2 rounded-full border border-input px-4 text-sm font-medium text-foreground"
          >
            <Trophy className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
            Cargar récords
          </Link>
        </div>
      )}

      {/* Barra de cupos ocupados vs disponibles (GOZS-399) */}
      <div
        className={capacidad !== null ? "space-y-2" : "sr-only"}
        data-testid="class-capacity-bar"
      >
        <div className="s-t-sec flex items-center justify-between gap-2">
          <span className="text-foreground tabular-nums">
            Ocupación:{" "}
            {capacidad !== null
              ? `${ocupadosCount} / ${capacidad} cupos ocupados`
              : `${ocupadosCount} inscriptos`}
          </span>
          <span className="text-muted-foreground tabular-nums">
            {capacidad !== null
              ? cupoLleno
                ? "0 disponibles · Cupo lleno"
                : `${disponibles} disponibles`
              : "Sin límite de cupo"}
          </span>
        </div>
        {capacidad !== null && (
          <Progress
            value={ocupadosCount}
            max={capacidad}
            tone={cupoLleno ? "warning" : "default"}
            valueText={`${porcentajeOcupacion} %`}
            aria-label="Cupos ocupados de la clase"
          />
        )}
      </div>

      {seleccionada.estado === "CANCELADA" && (
        <div className="space-y-3">
          <Alert
            role="status"
            variant="destructive"
            icon={<AlertCircle className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />}
            data-testid="class-canceled-banner"
          >
            Clase cancelada
            {seleccionada.motivo_cancelacion ? `: ${seleccionada.motivo_cancelacion}` : "."}
          </Alert>
          <StudioButton
            type="button"
            variant="default"
            onClick={() => void onReactivarClase(seleccionada.id)}
            data-testid="reactivate-class-btn"
          >
            <RotateCcw className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
            Des-cancelar clase
          </StudioButton>
        </div>
      )}

      {/* Nota opcional del coach para los alumnos */}
      {seleccionada.estado === "PROGRAMADA" && (
        <div className="s-bloque space-y-3 rounded-lg bg-muted p-3" data-testid="class-detail-note-section">
          <Field
            label="Nota para los alumnos (opcional)"
            counter={`${notaDraft.length}/${MAX_LARGO_NOTA_CLASE}`}
          >
            <Textarea
              id={`clase-nota-${seleccionada.id}`}
              rows={2}
              maxLength={MAX_LARGO_NOTA_CLASE}
              value={notaDraft}
              onChange={(e) => setNotaDraft(e.target.value)}
              placeholder="Ej.: Hoy trabajamos circuito de piernas"
              data-testid="class-note-input"
            />
          </Field>
          <div className="flex justify-end">
            <StudioButton
              type="button"
              variant="outline"
              size="sm"
              disabled={!notaModificada}
              loading={guardandoNota}
              onClick={() => void handleGuardarNota()}
              data-testid="save-class-note-btn"
            >
              {guardandoNota ? "Guardando…" : "Guardar nota"}
            </StudioButton>
          </div>
        </div>
      )}

      {/* Listado de Anotados */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="s-t-strong m-0">
            Anotados ({anotados.length}
            {seleccionada.capacidad ? ` / ${seleccionada.capacidad}` : ""})
          </h3>
          {anotados.length > 0 && (
            <span className="s-t-sec text-subtle-foreground">
              {anotados.filter((r) => r.estado === "ANOTADO").length} presentes
            </span>
          )}
        </div>

        {resumenSensaciones.total > 0 && (
          <div
            className="s-bloque flex flex-wrap items-center gap-2 rounded-lg bg-muted p-3"
            data-testid="class-feedback-summary"
          >
            <span className="s-t-sec text-foreground">
              Sensaciones ({resumenSensaciones.total}):
            </span>
            {SENSACIONES_CLASE.filter((s) => resumenSensaciones.conteo[s.valor] > 0).map((s) => (
              <Chip
                key={s.valor}
                variant="outline"
                data-testid={`class-feedback-count-${s.valor}`}
              >
                {s.etiqueta}: {resumenSensaciones.conteo[s.valor]}
              </Chip>
            ))}
          </div>
        )}

        {anotados.length === 0 ? (
          <EmptyState
            icon={<Users className="s-ic s-ic-24 h-6 w-6" aria-hidden="true" />}
            title="Nadie anotado todavía. Compartí el link de reserva o anotá a alguien."
            size="compact"
          />
        ) : (
          <ul className="divide-y divide-border" aria-label="Anotados">
            {anotados.map((r) => {
              const sensacionAlumno =
                r.estado === "ANOTADO" ? feedbacksMap[r.id] : undefined;
              const ayudaAusenteId = `ausente-ayuda-${r.id}`;
              return (
              <li
                key={r.id}
                className="flex items-center justify-between gap-3 py-3"
                data-testid="student-row"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="s-t-strong">{r.alumno_nombre}</span>
                    {sensacionAlumno && (
                      <Chip data-testid="student-feedback-badge">
                        {ETIQUETA_SENSACION[sensacionAlumno]}
                      </Chip>
                    )}
                  </div>
                  <span className="s-t-label block text-subtle-foreground">{r.estado}</span>
                </div>

                <div className="flex items-center gap-2">
                  {r.estado === "ANOTADO" ? (
                    <div
                      className="s-asist flex items-center gap-2"
                      role="group"
                      aria-label={`Asistencia de ${r.alumno_nombre}`}
                    >
                      <Chip variant="success" icon={<Check className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />}>
                        Presente
                      </Chip>
                      <StudioButton
                        plano
                        variant="destructive-soft"
                        size="sm"
                        disabled={
                          accionEnCurso === r.id ||
                          !claseIniciada
                        }
                        loading={accionEnCurso === r.id}
                        aria-describedby={!claseIniciada ? ayudaAusenteId : undefined}
                        onClick={() => void marcarAusente(r.id)}
                        data-testid="mark-absent-btn"
                      >
                        Ausente
                      </StudioButton>
                      {!claseIniciada && (
                        <span id={ayudaAusenteId} className="sr-only">
                          Disponible solo después del inicio de la clase
                        </span>
                      )}
                    </div>
                  ) : (
                    <Chip
                      variant={r.estado === "AUSENTE" ? "error" : "neutral"}
                      data-testid="reservation-state-badge"
                    >
                      {r.estado === "AUSENTE" ? "Ausente · consume cupo" : "Anulada"}
                    </Chip>
                  )}

                  <IconButton
                    size="sm"
                    aria-label="Quitar de la clase"
                    onClick={() => void quitarAnotadoCoach(r.id)}
                    data-testid="remove-reservation-btn"
                  >
                    <X className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
                  </IconButton>
                </div>
              </li>
              );
            })}
          </ul>
        )}
      </div>

      {seleccionada.estado === "PROGRAMADA" && (
        <StudioButton
          variant="destructive-soft"
          size="sm"
          onClick={abrirDialogoCancelar}
          data-testid="cancel-class-dialog-btn"
        >
          Cancelar clase
        </StudioButton>
      )}
    </Card>
  );
}
