"use client";

import * as React from "react";
import { useClasesStore } from "@/store/use-clases-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import {
  ACTIVIDAD_LABEL,
  ETIQUETA_SENSACION,
  agruparAsistenciasPorSemana,
  derivarAsistenciasLocal,
  formatearFechaClaseAsistencia,
  type AsistenciaClaseItem,
} from "@/lib/clases";
import {
  ETIQUETA_SENSACION_SPARRING,
  MAX_ROUNDS_SPARRING,
  MIN_ROUNDS_SPARRING,
  SENSACIONES_SPARRING,
  validarSparring,
  type SensacionSparring,
  type SparringRegistro,
} from "@/lib/sparring";
import { useSparringStore } from "@/store/use-sparring-store";

/** Asistencias a clases del alumno (servidor o derivadas localmente), con la sensación ya aplicada. */
export function useAsistenciasClases(): AsistenciaClaseItem[] {
  const resumenClases = useClasesStore((s) => s.resumenClases);
  const clases = useClasesStore((s) => s.clases);
  const misReservas = useClasesStore((s) => s.misReservas);
  const feedbacksPorReserva = useClasesStore((s) => s.feedbacksPorReserva);
  const cargarClasesAlumno = useClasesStore((s) => s.cargarClasesAlumno);
  const isOnline = useOfflineQueueStore((s) => s.isOnline);

  React.useEffect(() => {
    if (isOnline) void cargarClasesAlumno();
  }, [isOnline, cargarClasesAlumno]);

  return React.useMemo(() => {
    const base = resumenClases?.asistencias ?? derivarAsistenciasLocal(misReservas, clases, feedbacksPorReserva);
    return base.map((item) => ({
      ...item,
      sensacion: feedbacksPorReserva[item.reserva_id] ?? item.sensacion,
    }));
  }, [resumenClases, misReservas, clases, feedbacksPorReserva]);
}

/** Bloque "Historial de clases": asistencias agrupadas por semana. No renderiza nada si no hay asistencias. */
export function HistorialClases({ asistencias }: { asistencias: AsistenciaClaseItem[] }) {
  const semanas = React.useMemo(() => agruparAsistenciasPorSemana(asistencias), [asistencias]);
  const tieneBoxeo = asistencias.some((a) => a.actividad === "BOXEO");
  const sparrings = useSparringStore((s) => s.porReserva);
  const cargarMisSparrings = useSparringStore((s) => s.cargarMisSparrings);
  const isOnline = useOfflineQueueStore((s) => s.isOnline);

  // GOZS-1705: solo quien tiene clases de Boxeo pide sus sparrings, y recién al abrir el historial.
  React.useEffect(() => {
    if (tieneBoxeo) void cargarMisSparrings();
  }, [tieneBoxeo, isOnline, cargarMisSparrings]);

  if (asistencias.length === 0) return null;

  return (
    <section className="grid gap-3" aria-labelledby="historial-clases-titulo" data-testid="historial-clases-section">
      <h2 id="historial-clases-titulo" className="a-eb a-t-label">
        Historial de clases
      </h2>
      {semanas.map((sem) => (
        <div key={sem.semanaInicioClave} className="grid gap-2" data-testid="historial-clases-semana">
          <p className="a-t-label a-muted px-1">{sem.etiquetaSemana}</p>
          <div className="a-card a-days">
            {sem.items.map((item) => (
              <React.Fragment key={item.reserva_id}>
                <div className="a-row" data-testid="historial-clase-item">
                  <span className="a-rt">
                    <b className="a-t-bs">{ACTIVIDAD_LABEL[item.actividad] || item.actividad}</b>
                    <small className="a-t-sec">{formatearFechaClaseAsistencia(item.inicio)}</small>
                    {item.nota?.trim() && (
                      <small className="a-t-sec a-muted mt-1" data-testid="historial-clase-nota">
                        {item.nota.trim()}
                      </small>
                    )}
                  </span>
                  {item.sensacion !== null && (
                    <span className="a-chip a-t-label" data-testid="historial-clase-sensacion">
                      {ETIQUETA_SENSACION[item.sensacion]}
                    </span>
                  )}
                </div>
                {item.actividad === "BOXEO" && (
                  <SparringClase item={item} registro={sparrings[item.reserva_id] ?? null} />
                )}
              </React.Fragment>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}

/**
 * GOZS-1705: sparring de una clase de Boxeo. La fecha es la de la clase; el alumno carga rounds y
 * sensación (1 a 5) y puede editarlos después. Sin señal se guarda en la cola offline.
 */
function SparringClase({ item, registro }: { item: AsistenciaClaseItem; registro: SparringRegistro | null }) {
  const registrarSparring = useSparringStore((s) => s.registrarSparring);
  const [editando, setEditando] = React.useState(false);
  const [roundsTexto, setRoundsTexto] = React.useState("");
  const [sensacion, setSensacion] = React.useState<SensacionSparring | null>(null);
  const [guardando, setGuardando] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const guardandoRef = React.useRef(false);
  const idBase = `sparring-${item.reserva_id}`;

  const abrir = () => {
    setRoundsTexto(registro ? String(registro.rounds) : "");
    setSensacion(registro?.sensacion ?? null);
    setError(null);
    setEditando(true);
  };

  const ajustarRounds = (delta: number) => {
    const actual = Number.parseInt(roundsTexto, 10);
    const base = Number.isFinite(actual) ? actual : 0;
    setRoundsTexto(String(Math.min(MAX_ROUNDS_SPARRING, Math.max(MIN_ROUNDS_SPARRING, base + delta))));
  };

  const guardar = async () => {
    if (guardandoRef.current) return;
    const v = validarSparring(roundsTexto, sensacion);
    if (!v.ok) {
      setError(v.error);
      return;
    }
    guardandoRef.current = true;
    setGuardando(true);
    setError(null);
    const res = await registrarSparring({
      reservaId: item.reserva_id,
      fecha: item.inicio,
      rounds: v.rounds,
      sensacion: v.sensacion,
    });
    guardandoRef.current = false;
    setGuardando(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setEditando(false);
  };

  if (!editando) {
    return (
      <div className="a-row" data-testid="sparring-resumen">
        <span className="a-rt">
          <small className="a-t-label a-muted">Sparring</small>
          {registro ? (
            <small className="a-t-sec" data-testid="sparring-valor">
              {registro.rounds} {registro.rounds === 1 ? "round" : "rounds"} ·{" "}
              {ETIQUETA_SENSACION_SPARRING[registro.sensacion]} ({registro.sensacion}/5)
            </small>
          ) : (
            <small className="a-t-sec a-muted">Sin registrar</small>
          )}
        </span>
        <button
          type="button"
          className="a-btn a-ghost min-h-11"
          onClick={abrir}
          data-testid={registro ? "sparring-editar" : "sparring-registrar"}
        >
          {registro ? "Editar" : "Registrar sparring"}
        </button>
      </div>
    );
  }

  return (
    <div className="grid gap-3 p-4" role="group" aria-label="Registrar sparring" data-testid="sparring-form">
      <div className="grid gap-1">
        <label htmlFor={`${idBase}-rounds`} className="a-t-label a-muted">
          Rounds
        </label>
        <div className="a-stepper">
          <button type="button" onClick={() => ajustarRounds(-1)} aria-label="Restar un round">
            −1
          </button>
          <div className="a-val">
            <input
              id={`${idBase}-rounds`}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              className="a-t-mi"
              style={{ ["--n" as string]: String(Math.max(1, roundsTexto.length)) }}
              value={roundsTexto}
              onChange={(e) => setRoundsTexto(e.target.value)}
              data-testid="sparring-rounds"
            />
          </div>
          <button type="button" onClick={() => ajustarRounds(1)} aria-label="Sumar un round">
            +1
          </button>
        </div>
      </div>
      <div className="grid gap-1">
        <span id={`${idBase}-sensacion`} className="a-t-label a-muted">
          ¿Cómo te sentiste?
        </span>
        <div className="grid grid-cols-5 gap-2" role="radiogroup" aria-labelledby={`${idBase}-sensacion`}>
          {SENSACIONES_SPARRING.map((valor) => (
            <button
              key={valor}
              type="button"
              role="radio"
              aria-checked={sensacion === valor}
              aria-label={`${valor}: ${ETIQUETA_SENSACION_SPARRING[valor]}`}
              className={`a-btn ${sensacion === valor ? "a-gym" : "a-ghost"} min-h-11`}
              onClick={() => setSensacion(valor)}
              data-testid={`sparring-sensacion-${valor}`}
            >
              {valor}
            </button>
          ))}
        </div>
        {sensacion !== null && <small className="a-t-sec a-muted">{ETIQUETA_SENSACION_SPARRING[sensacion]}</small>}
      </div>
      {error && (
        <p role="alert" className="a-t-sec" data-testid="sparring-error">
          {error}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className="a-btn a-ghost min-h-11" onClick={() => setEditando(false)} disabled={guardando}>
          Cancelar
        </button>
        <button
          type="button"
          className="a-btn a-gym min-h-11"
          disabled={guardando}
          onClick={() => void guardar()}
          data-testid="sparring-guardar"
        >
          {guardando ? "Guardando…" : "Guardar"}
        </button>
      </div>
    </div>
  );
}
