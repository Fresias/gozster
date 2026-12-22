"use client";

import * as React from "react";
import Link from "next/link";
import { DEFAULT_ATHLETE_ID, useAthleteStore } from "@/store/use-athlete-store";
import { getStorageUser } from "@/lib/user-storage";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import {
  normalizarSesionesDetalladas,
  generarContratoMiniDashboard,
} from "@/lib/historial-sesiones";
import type {
  SesionHistoricaDetalle,
  SerieHistoricaDetalle,
} from "@/lib/historial-sesiones";
import { ChevronDown, CloudOff, History, Info, Pencil, Trophy } from "@/components/athlete/icons";
import { Tooltip1RM } from "@/components/athlete/tooltip-1rm";
import { evaluarPlausibilidadSerie } from "@/lib/plausibilidad-series";
import { CorregirSerieSheet, type ValidacionCorreccion } from "@/components/athlete/corregir-serie-sheet";
import { HistorialClases, useAsistenciasClases } from "@/components/athlete/historial-clases";

export interface HistorialSesionesProps {
  offline?: boolean;
  initialTab?: "sesiones" | "dashboard";
}

const ZONA = "America/Argentina/Buenos_Aires";
const numero = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 });

export function pluralizarConteo(cantidad: number, singular: string, plural: string): string {
  return `${cantidad} ${cantidad === 1 ? singular : plural}`;
}

export function formatearResumenSesion(totalEjercicios: number, totalSeries: number): string {
  return `${pluralizarConteo(totalEjercicios, "ejercicio", "ejercicios")} · ${pluralizarConteo(totalSeries, "serie", "series")}`;
}

const esAproximacion = (t: string) => t === "WARMUP" || t === "W";
function tipoDeSerie(setType: string): string | null {
  if (esAproximacion(setType)) return "Aproximación";
  if (setType === "FAILURE" || setType === "F") return "Fallo";
  if (setType === "DROPSET" || setType === "D") return "Drop";
  return null;
}

function diaYMes(fecha: string): { dia: string; mes: string } {
  const d = new Date(fecha);
  if (Number.isNaN(d.getTime())) return { dia: "–", mes: "" };
  return {
    dia: d.toLocaleDateString("es-AR", { timeZone: ZONA, day: "numeric" }),
    mes: d.toLocaleDateString("es-AR", { timeZone: ZONA, month: "short" }).replace(".", "").toUpperCase(),
  };
}

/** Récords por sesión: ejercicios cuyo peso máximo (sin aproximaciones) supera a todo lo anterior. */
function contarRecordsPorSesion(sesiones: SesionHistoricaDetalle[]): Record<string, number> {
  const cronologicas = [...sesiones].sort((a, b) => new Date(a.fecha).getTime() - new Date(b.fecha).getTime());
  const maxPrevio = new Map<string, number>();
  const resultado: Record<string, number> = {};
  for (const sesion of cronologicas) {
    let n = 0;
    for (const ej of sesion.ejercicios) {
      const pesos = ej.series.filter((s) => !esAproximacion(s.setType)).map((s) => s.pesoKg);
      if (pesos.length === 0) continue;
      const mejor = Math.max(...pesos);
      const previo = maxPrevio.get(ej.ejercicioId);
      if (previo !== undefined && mejor > previo) n += 1;
      maxPrevio.set(ej.ejercicioId, Math.max(previo ?? 0, mejor));
    }
    resultado[sesion.id] = n;
  }
  return resultado;
}

interface SerieEnEdicion {
  sesionId: string;
  serieId: string;
  ejercicioNombre: string;
  numeroSerie: number;
  fechaLegible: string;
  peso: number;
  reps: number;
}

// GOZS-964: acordeón con despliegue/pliegue fluido (CSS grid 0fr↔1fr). Cerrado no monta el
// detalle (GOZS-848); al abrir monta en el acto y activa `data-open` un frame después; al cerrar
// anima y desmonta al terminar la transición (fallback por timer donde no hay transiciones).
const PLIEGUE_MS = 360;

function DetalleSesionAcordeon({ id, open, children }: { id: string; open: boolean; children: React.ReactNode }) {
  const [montado, setMontado] = React.useState(open);
  const [visible, setVisible] = React.useState(open);
  const estuvoAbiertoRef = React.useRef(open);

  React.useEffect(() => {
    const reducir = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    if (open) {
      estuvoAbiertoRef.current = true;
      setMontado(true);
      if (reducir) {
        setVisible(true);
        return;
      }
      let cancelado = false;
      const raf = globalThis.requestAnimationFrame ?? ((cb: () => void) => setTimeout(cb, 16));
      // Doble frame: garantiza que el estado inicial (0fr) se pinte antes de transicionar.
      raf(() => raf(() => !cancelado && setVisible(true)));
      return () => {
        cancelado = true;
      };
    }
    setVisible(false);
    if (!estuvoAbiertoRef.current) return;
    estuvoAbiertoRef.current = false;
    if (reducir) {
      setMontado(false);
      return;
    }
    const t = setTimeout(() => setMontado(false), PLIEGUE_MS);
    return () => clearTimeout(t);
  }, [open]);

  if (!open && !montado) return null;
  return (
    <div
      className="a-hdet-wrap"
      id={id}
      data-open={open && visible ? "true" : "false"}
      onTransitionEnd={(e) => {
        if (!open && e.target === e.currentTarget && e.propertyName === "grid-template-rows") setMontado(false);
      }}
    >
      <div className="a-hdet-inner">{children}</div>
    </div>
  );
}

export function HistorialSesiones({ offline, initialTab = "sesiones" }: HistorialSesionesProps = {}) {
  const historialSesiones = useAthleteStore((s) => s.historialSesiones);
  const cargarHistorialSesiones = useAthleteStore((s) => s.cargarHistorialSesiones);
  const historialError = useAthleteStore((s) => s.historialError);
  const cargandoHistorial = useAthleteStore((s) => s.cargandoHistorial);
  const actualizarSerieHistorial = useAthleteStore((s) => s.actualizarSerieHistorial);
  const currentSession = useAthleteStore((s) => s.currentSession);
  const planAlumnoId = useAthleteStore((s) => s.planAlumno?.alumnos[0]?.id);
  const planDias = useAthleteStore((s) => s.planAlumno?.dias);
  const planEjercicios = useAthleteStore((s) => s.planAlumno?.ejerciciosEnRutina);
  const catalogoPlan = useAthleteStore((s) => s.planAlumno?.ejercicios);
  const vista = useAthleteStore((s) => s.nivelVistaAlumno);
  const storeIsOnline = useOfflineQueueStore((s) => s.isOnline);
  const isOnline = offline !== undefined ? !offline : storeIsOnline;
  const esTecnica = vista === "TECNICA";

  // OPT-13: al montar (y tras rehidratar el storage del usuario) el store decide si hace falta pedir la
  // primera página. Al volver la señal solo se revalida si la cola envió escrituras propias.
  const historialDesactualizado = useAthleteStore((s) => s.historialDesactualizado);
  const historialHayMas = useAthleteStore((s) => s.historialHayMas);
  const cargarMasHistorial = useAthleteStore((s) => s.cargarMasHistorial);
  const colaVacia = useOfflineQueueStore((s) => s.pendingEvents.length === 0);
  const historialPedidoRef = React.useRef(false);
  React.useEffect(() => {
    if (!isOnline) return;
    if (!historialPedidoRef.current) {
      historialPedidoRef.current = true;
      void cargarHistorialSesiones();
    } else if (historialDesactualizado && colaVacia) {
      void cargarHistorialSesiones();
    }
  }, [isOnline, colaVacia, historialDesactualizado, cargarHistorialSesiones]);
  React.useEffect(() => {
    const unsub = useAthleteStore.persist?.onFinishHydration?.(() => {
      if (useOfflineQueueStore.getState().isOnline) {
        void useAthleteStore.getState().cargarHistorialSesiones();
      }
    });
    return () => {
      unsub?.();
    };
  }, []);

  // Sesiones normalizadas y ordenadas (más reciente a más antigua)
  const sesiones = React.useMemo(() => {
    return normalizarSesionesDetalladas(historialSesiones, planDias ?? [], planEjercicios ?? []);
  }, [historialSesiones, planDias, planEjercicios]);

  // OPT-13: los récords vienen del servidor (contra todo el historial). Solo las sesiones que todavía no
  // bajaron del servidor (recién terminadas o sin señal) se cuentan contra lo cargado.
  const recordsPorSesion = React.useMemo(() => {
    const locales = contarRecordsPorSesion(sesiones);
    const servidor = new Map(historialSesiones.map((h) => [h.sesion.id, h.records]));
    return Object.fromEntries(
      sesiones.map((s) => [s.id, servidor.get(s.id) ?? locales[s.id] ?? 0]),
    ) as Record<string, number>;
  }, [sesiones, historialSesiones]);

  const alumnoIdContrato =
    (currentSession.studentId && currentSession.studentId !== DEFAULT_ATHLETE_ID
      ? currentSession.studentId
      : undefined) ??
    planAlumnoId ??
    getStorageUser() ??
    "";

  // Contrato estructurado para el análisis por ejercicio
  const contratoDashboard = React.useMemo(() => {
    return generarContratoMiniDashboard(historialSesiones, alumnoIdContrato, planDias ?? []);
  }, [historialSesiones, alumnoIdContrato, planDias]);

  const [tabActiva, setTabActiva] = React.useState<"sesiones" | "dashboard">(initialTab);

  const asistenciasClases = useAsistenciasClases();

  // Acordeón: todas las sesiones arrancan colapsadas.
  const [expandedIds, setExpandedIds] = React.useState<Record<string, boolean>>({});

  const toggleExpand = (sesionId: string) => {
    setExpandedIds((prev) => ({ ...prev, [sesionId]: !prev[sesionId] }));
  };

  // Hoja "Corregir serie" (componente compartido, GOZS-957)
  const [editingSerie, setEditingSerie] = React.useState<SerieEnEdicion | null>(null);
  // Series corregidas en esta sesión de la app. Deuda (02 §5): no hay columna para el valor original en registro_series.
  const [corregidas, setCorregidas] = React.useState<Set<string>>(() => new Set());
  const [guardadoExitoso, setGuardadoExitoso] = React.useState<string | null>(null);

  const handleStartEdit = (sesion: SesionHistoricaDetalle, ejercicioNombre: string, s: SerieHistoricaDetalle) => {
    setEditingSerie({
      sesionId: sesion.id,
      serieId: s.id,
      ejercicioNombre,
      numeroSerie: s.numeroSerie,
      fechaLegible: sesion.fechaLegible,
      peso: s.pesoKg,
      reps: s.repsHechas,
    });
  };

  const cerrarHoja = React.useCallback(() => setEditingSerie(null), []);

  const validarEdicion = (peso: number, reps: number): ValidacionCorreccion => {
    if (!editingSerie) return { estado: "valido" };
    const { sesionId, serieId } = editingSerie;
    const entradaActual = historialSesiones.find((h) => h.sesion.id === sesionId);
    const serieActual = entradaActual?.series.find((s) => s.id === serieId);
    const ejId = serieActual?.ejercicio_id;

    const historialPesos: number[] = [];
    if (ejId) {
      for (const entry of historialSesiones) {
        for (const s of entry.series) {
          if (s.ejercicio_id === ejId && s.id !== serieId) {
            historialPesos.push(s.peso_kg);
          }
        }
      }
    }

    // El historial no trae músculos: salen del plan vigente; si el ejercicio ya no está ahí, decide el nombre.
    const evalRes = evaluarPlausibilidadSerie({
      peso,
      reps,
      historialPesos,
      musculos: catalogoPlan?.find((e) => e.id === ejId)?.musculos_principales,
      nombreEjercicio: editingSerie.ejercicioNombre,
    });
    if (evalRes.estado === "valido") return { estado: "valido" };
    return evalRes;
  };

  const handleSaveEdit = async (peso: number, reps: number, confirmarAtipica: boolean) => {
    if (!editingSerie) return;
    const { sesionId, serieId } = editingSerie;
    await actualizarSerieHistorial(sesionId, serieId, peso, reps, confirmarAtipica);
    setCorregidas((prev) => new Set(prev).add(serieId));
    setGuardadoExitoso(`Serie guardada (${peso} kg × ${reps} reps)`);
    setTimeout(() => setGuardadoExitoso(null), 3000);
  };

  // Filtro de ejercicio para la vista por ejercicio
  const primerEjercicioId = contratoDashboard.listaEjercicios[0]?.ejercicioId || "";
  const [selectedEjercicioId, setSelectedEjercicioId] = React.useState<string>(primerEjercicioId);

  React.useEffect(() => {
    if (!selectedEjercicioId && primerEjercicioId) {
      setSelectedEjercicioId(primerEjercicioId);
    }
  }, [primerEjercicioId, selectedEjercicioId]);

  const resumenEjercicioActual = selectedEjercicioId
    ? contratoDashboard.ejercicios[selectedEjercicioId]
    : null;

  const totalSeries = sesiones.reduce((acc, s) => acc + s.totalSeries, 0);
  const fechaDatos = sesiones[0] ? new Date(sesiones[0].fecha) : null;
  const fechaDatosTexto =
    fechaDatos && !Number.isNaN(fechaDatos.getTime())
      ? fechaDatos.toLocaleDateString("es-AR", { timeZone: ZONA, day: "2-digit", month: "2-digit" })
      : null;

  return (
    <div className="a-stagger grid gap-4 pb-20" data-testid="historial-sesiones-container">
      {/* Cabecera invertida de noche */}
      <section className="a-hhero">
        <h1 className="a-t-d">Historial</h1>
        {sesiones.length > 0 && (
          <small className="a-t-sec">Tus sesiones y series. Si cargaste algo mal, lo podés corregir.</small>
        )}
        <div className="a-stats">
          <div>
            <div className="a-t-mm">{sesiones.length}</div>
            <small className="a-t-label">Sesiones</small>
          </div>
          <div>
            <div className="a-t-mm">{totalSeries}</div>
            <small className="a-t-label">Series</small>
          </div>
        </div>
      </section>

      {!isOnline && (
        <p className="a-eb a-t-label a-offnote" data-testid="historial-sin-conexion" style={{ justifySelf: "start" }}>
          <CloudOff width={12} height={12} aria-hidden="true" />
          Sin conexión{fechaDatosTexto ? ` · datos del ${fechaDatosTexto}` : ""}
        </p>
      )}

      {isOnline && historialError && (
        <div role="alert" className="a-card" data-testid="historial-load-error">
          <p className="a-t-sec">{historialError}</p>
          <button
            type="button"
            className="a-btn"
            data-testid="historial-reintentar"
            disabled={cargandoHistorial}
            onClick={() => void cargarHistorialSesiones({ forzar: true })}
          >
            Reintentar
          </button>
        </div>
      )}

      {sesiones.length > 0 && (
        <div className="a-seg" role="group" aria-label="Agrupar historial">
          <button
            type="button"
            onClick={() => setTabActiva("sesiones")}
            aria-pressed={tabActiva === "sesiones"}
            data-testid="tab-sesiones"
          >
            Por sesión
          </button>
          <button
            type="button"
            onClick={() => setTabActiva("dashboard")}
            aria-pressed={tabActiva === "dashboard"}
            data-testid="tab-dashboard"
          >
            Por ejercicio
          </button>
        </div>
      )}

      {guardadoExitoso && (
        <p role="status" aria-live="polite" className="a-info a-t-sec" data-testid="toast-guardado-exitoso">
          <Info width={18} height={18} aria-hidden="true" />
          <span>{guardadoExitoso}</span>
        </p>
      )}

      {/* VISTA 1: sesiones */}
      {(tabActiva === "sesiones" || sesiones.length === 0) &&
        (sesiones.length === 0 ? (
          asistenciasClases.length > 0 || (isOnline && historialError) ? null : <section className="a-card a-state" data-testid="historial-vacio">
            <span className="a-ic">
              <History width={24} height={24} aria-hidden="true" />
            </span>
            <h2 className="a-t-title">Todavía no hay sesiones</h2>
            <p className="a-t-sec">Cuando termines un entrenamiento, aparece acá con sus series y cargas.</p>
            <Link href="/athlete" className="a-btn">
              Empezar a entrenar
            </Link>
          </section>
        ) : (
          sesiones.map((sesion, i) => {
            const isExpanded = !!expandedIds[sesion.id];
            const { dia, mes } = diaYMes(sesion.fecha);
            const prs = recordsPorSesion[sesion.id] ?? 0;
            const panelId = `panel-sesion-${sesion.id}`;
            return (
              <article className="a-hcard" key={sesion.id} data-testid={`sesion-card-${sesion.id}`}>
                <button
                  type="button"
                  className="a-hhead"
                  onClick={() => toggleExpand(sesion.id)}
                  aria-expanded={isExpanded}
                  aria-controls={panelId}
                  aria-label={`${sesion.diaNombre}, ${dia} ${mes}, ${pluralizarConteo(sesion.totalEjercicios, "ejercicio", "ejercicios")}, ${pluralizarConteo(sesion.totalSeries, "serie", "series")}. ${isExpanded ? "Ocultar series" : "Ver series y corregir"}`}
                  data-testid={`btn-expand-sesion-${sesion.id}`}
                >
                  <span className={`a-date${i === 0 ? " a-cur" : ""}`}>
                    <span className="a-t-mm" style={{ fontSize: "1.5rem" }}>
                      {dia}
                    </span>
                    <small className="a-t-label">{mes}</small>
                  </span>
                  <span className="a-hsum">
                    <span className="a-ht">
                      <b className="a-t-bs">{sesion.diaNombre}</b>
                      {prs > 0 && (
                        <span className="a-chip a-pr a-t-label" data-testid="chip-pr">
                          <Trophy width={12} height={12} aria-hidden="true" /> {prs} PR
                        </span>
                      )}
                      {sesion.motivoCambioDia && (
                        <span className="a-chip a-line a-t-label" data-testid="badge-cambio-dia">
                          Cambio de día
                        </span>
                      )}
                    </span>
                    <small className="a-t-sec a-muted">
                      {formatearResumenSesion(sesion.totalEjercicios, sesion.totalSeries)}
                    </small>
                  </span>
                  <span className="a-hchev" aria-hidden="true">
                    <ChevronDown width={18} height={18} className="a-i" />
                  </span>
                </button>

                <DetalleSesionAcordeon id={panelId} open={isExpanded}>
                  <div className="a-hdet" data-testid={`detalle-sesion-${sesion.id}`}>
                    {sesion.ejercicios.length === 0 ? (
                      <p className="a-t-sec a-muted">Sin series registradas en esta sesión.</p>
                    ) : (
                      sesion.ejercicios.map((ej) => (
                        <React.Fragment key={ej.ejercicioId}>
                          <p className="a-exn">
                            <b className="a-t-bs">{ej.ejercicioNombre}</b>
                            <span className="a-t-label a-muted">Máx {numero.format(ej.maxPesoKg)} kg</span>
                          </p>
                          <div style={{ display: "grid", gap: 6 }}>
                            {ej.series.map((s) => {
                              const tipo = tipoDeSerie(s.setType);
                              return (
                                <div className="a-srow a-t-sec" key={s.id} data-testid={`serie-item-${s.id}`}>
                                  <span className="a-sn">{s.numeroSerie}</span>
                                  <b>
                                    {numero.format(s.pesoKg)} kg × {s.repsHechas}
                                  </b>
                                  {esTecnica && s.rpeReal ? (
                                    <span className="a-muted">RPE {numero.format(s.rpeReal)}</span>
                                  ) : null}
                                  {tipo && <span className="a-chip a-t-label">{tipo}</span>}
                                  {corregidas.has(s.id) && (
                                    <span className="a-chip a-line a-t-label">Corregida</span>
                                  )}
                                  <button
                                    type="button"
                                    className="a-ed"
                                    onClick={() => handleStartEdit(sesion, ej.ejercicioNombre, s)}
                                    aria-label={`Corregir serie ${s.numeroSerie} de ${ej.ejercicioNombre}`}
                                    data-testid={`btn-editar-serie-${s.id}`}
                                  >
                                    <Pencil width={16} height={16} aria-hidden="true" />
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </React.Fragment>
                      ))
                    )}
                  </div>
                </DetalleSesionAcordeon>
              </article>
            );
          })
        ))}

      {tabActiva === "sesiones" && sesiones.length > 0 && historialHayMas && isOnline && (
        <button
          type="button"
          className="a-btn a-ghost"
          data-testid="historial-ver-mas"
          disabled={cargandoHistorial}
          aria-busy={cargandoHistorial}
          onClick={() => void cargarMasHistorial()}
        >
          {cargandoHistorial ? "Cargando…" : "Ver sesiones anteriores"}
        </button>
      )}

      {(tabActiva === "sesiones" || sesiones.length === 0) && <HistorialClases asistencias={asistenciasClases} />}

      {/* VISTA 2: por ejercicio */}
      {tabActiva === "dashboard" && sesiones.length > 0 && (
        <div className="grid gap-3" data-testid="mini-dashboard-container">
          <label className="a-t-label a-muted" htmlFor="select-ejercicio-dashboard">
            Ejercicio para analizar
          </label>
          <select
            id="select-ejercicio-dashboard"
            className="a-sel-native"
            value={selectedEjercicioId}
            onChange={(e) => setSelectedEjercicioId(e.target.value)}
            data-testid="select-ejercicio-dashboard"
          >
            {contratoDashboard.listaEjercicios.map((ej) => (
              <option key={ej.ejercicioId} value={ej.ejercicioId}>
                {ej.ejercicioNombre} ({ej.totalSesiones} {ej.totalSesiones === 1 ? "sesión" : "sesiones"})
              </option>
            ))}
          </select>

          {resumenEjercicioActual ? (
            <div className="grid gap-3" data-testid="metricas-ejercicio-dashboard">
              <div className="a-tiles">
                <div className="a-card a-tile">
                  <span className="a-t-label a-muted">Récord de carga</span>
                  <span className="a-t-mm">
                    {numero.format(resumenEjercicioActual.recordPesoKg)}
                    <span className="a-t-sec a-muted"> kg</span>
                  </span>
                </div>
                <div className="a-card a-tile">
                  <span className="a-t-label a-muted">Máx. repeticiones</span>
                  <span className="a-t-mm">
                    {resumenEjercicioActual.recordReps}
                    <span className="a-t-sec a-muted"> reps</span>
                  </span>
                </div>
                {esTecnica && (
                  <div className="a-card a-tile" style={{ gridColumn: "1 / 3" }}>
                    <span className="a-t-label a-muted" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      Mejor 1RM estimado (Epley)
                      <Tooltip1RM size="sm" />
                    </span>
                    <span className="a-t-mm">
                      {Math.round(resumenEjercicioActual.record1RM)}
                      <span className="a-t-sec a-muted"> kg</span>
                    </span>
                  </div>
                )}
              </div>

              <p className="a-eb a-t-label">
                Evolución · {resumenEjercicioActual.puntos.length}{" "}
                {resumenEjercicioActual.puntos.length === 1 ? "sesión" : "sesiones"}
              </p>
              {resumenEjercicioActual.puntos.map((punto, idx) => (
                <div className="a-card a-row" key={`${punto.sesionId}-${idx}`} data-testid={`punto-progresion-${idx}`}>
                  <span className="a-rt">
                    <b className="a-t-bs">{punto.fechaLegible}</b>
                    <small className="a-t-sec">
                      {punto.diaNombre} · {punto.seriesCount} {punto.seriesCount === 1 ? "serie" : "series"}
                      {esTecnica ? ` · 1RM ${Math.round(punto.bestEstimated1RM)} kg` : ""}
                    </small>
                  </span>
                  <span className="a-t-bs">{numero.format(punto.maxPesoKg)} kg</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="a-t-sec a-muted">Elegí un ejercicio para ver su evolución y sus récords.</p>
          )}
        </div>
      )}

      {/* Hoja "Corregir serie" compartida (GOZS-957) */}
      {editingSerie && (
        <CorregirSerieSheet
          key={editingSerie.serieId}
          serie={{
            id: editingSerie.serieId,
            ejercicioNombre: editingSerie.ejercicioNombre,
            numeroSerie: editingSerie.numeroSerie,
            contexto: editingSerie.fechaLegible,
            peso: editingSerie.peso,
            reps: editingSerie.reps,
          }}
          onClose={cerrarHoja}
          validar={validarEdicion}
          onGuardar={handleSaveEdit}
        />
      )}
    </div>
  );
}
