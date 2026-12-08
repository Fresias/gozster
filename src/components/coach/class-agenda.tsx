"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight } from "@/components/ui/icons";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { COLOR_ACTIVIDAD, DaysStrip, NOMBRE_ACTIVIDAD } from "@/components/ui/days-strip";
import {
  ETIQUETA_SENSACION,
  MAX_LARGO_NOTA_CLASE,
  SENSACIONES_CLASE,
  buildCancelacionAvisoTexto,
  buildWhatsAppCancelacionUrl,
  calcularRangoHorarioUtil,
  claveDia,
  detectarSolapes,
  diasDeLaSemana,
  diasDelMes,
  horaLocal,
  ocupaCupo,
  resumirSensacionesClase,
} from "@/lib/clases";
import { cargarFeriados, type FeriadosPorDia } from "@/lib/feriados";
import {
  useClasesStore,
  type ProfesorClaseInfo,
  type ReservaAgenda,
  type VistaAgenda,
} from "@/store/use-clases-store";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import type { ActividadClase, Clase, Perfil, SensacionClase } from "@/types/database.types";

const MOTIVO_MINIMO = 5;

const MESES = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
];

const MESES_CORTOS = [
  "ene",
  "feb",
  "mar",
  "abr",
  "may",
  "jun",
  "jul",
  "ago",
  "sep",
  "oct",
  "nov",
  "dic",
];

function numeroSemanaIso(fecha: Date): number {
  const target = new Date(Date.UTC(fecha.getFullYear(), fecha.getMonth(), fecha.getDate()));
  const dayNum = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  return Math.ceil(((target.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

const DIAS_RECURRENCIA = [
  { iso: 1, label: "Lun" },
  { iso: 2, label: "Mar" },
  { iso: 3, label: "Mié" },
  { iso: 4, label: "Jue" },
  { iso: 5, label: "Vie" },
  { iso: 6, label: "Sáb" },
  { iso: 7, label: "Dom" },
] as const;

function diaIsoDeFecha(fechaStr: string): number {
  if (!fechaStr) return 1;
  const d = new Date(`${fechaStr}T12:00:00-03:00`);
  if (Number.isNaN(d.getTime())) return 1;
  const day = d.getUTCDay();
  return day === 0 ? 7 : day;
}

function parseHoraMinutoLocal(fechaIso: string): { hora: number; minuto: number } {
  const [hStr, mStr] = horaLocal(fechaIso).split(":");
  return { hora: Number(hStr) || 0, minuto: Number(mStr) || 0 };
}

interface GapInfo {
  inicio: number;
  fin: number;
  count: number;
}

interface ClaseBlockProps {
  clase: Clase;
  ocupados: number;
  activa: boolean;
  ahoraMs: number;
  solape?: { columna: number; totalColumnas: number };
  vista: VistaAgenda;
  top: number;
  height: number;
  onSelect: (id: string) => void;
  onEdit?: (clase: Clase) => void;
}

export function ClaseBlock({
  clase,
  ocupados,
  activa,
  ahoraMs,
  solape,
  vista,
  top,
  height,
  onSelect,
  onEdit,
}: ClaseBlockProps) {
  const cancelada = clase.estado === "CANCELADA";
  const finClaseMs = new Date(clase.inicio).getTime() + (clase.duracion_minutos || 60) * 60_000;
  const finalizada = !cancelada && finClaseMs < ahoraMs;
  const capacidad = clase.capacidad;
  const llena = !cancelada && !finalizada && capacidad !== null && ocupados === capacidad;
  const sobrecupo = !cancelada && !finalizada && capacidad !== null && ocupados > capacidad;

  let colorClasses = "";

  // Objetivo Agenda.html: Funcional gris, Boxeo naranja suave, seleccionada en negro, cancelada punteada
  if (activa && !cancelada) {
    colorClasses = "bg-foreground text-background border-foreground";
  } else if (cancelada) {
    colorClasses = "bg-card border-dashed border-subtle-foreground/60 text-muted-foreground";
  } else if (clase.actividad === "FUNCIONAL") {
    colorClasses = "bg-act-funcional-bg text-foreground border-act-funcional-border";
  } else {
    colorClasses = "bg-act-boxeo-bg text-foreground border-act-boxeo-border";
  }
  if (finalizada && !activa) colorClasses += " opacity-70";

  let leftStyle = "4px";
  let widthStyle = "calc(100% - 8px)";
  if (solape && solape.totalColumnas > 1) {
    const colAncho = 100 / solape.totalColumnas;
    leftStyle = `calc(${solape.columna * colAncho}% + 2px)`;
    widthStyle = `calc(${colAncho}% - 4px)`;
  }

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(clase.id)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(clase.id);
        }
      }}
      aria-haspopup="dialog"
      aria-label={`${NOMBRE_ACTIVIDAD[clase.actividad]}, ${horaLocal(clase.inicio)}, ${ocupados} de ${capacidad ?? "sin límite"} cupos${cancelada ? ", Cancelada" : ""}`}
      className={`absolute rounded-lg border overflow-hidden px-2 py-1.5 text-left transition-colors z-10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
        activa ? "z-20" : ""
      } ${colorClasses}`}
      style={{
        top: `${top}px`,
        height: `${Math.max(44, height)}px`,
        left: leftStyle,
        width: widthStyle,
      }}
      data-testid="class-block-card"
    >

      {/* Línea 1 */}
      <div className="flex items-center justify-between gap-1">
        <span
          className={`text-[13px] font-medium truncate ${
            cancelada ? "line-through text-muted-foreground" : ""
          }`}
        >
          {NOMBRE_ACTIVIDAD[clase.actividad]}
        </span>
        <div className="ml-auto flex items-center gap-1 shrink-0">
          {llena && (
            <span className="rounded bg-foreground px-1 text-[10px] font-semibold text-background">
              Llena
            </span>
          )}
          {sobrecupo && (
            <span className="rounded bg-amber-400 px-1 font-mono text-[10px] font-semibold text-amber-950">
              +{ocupados - capacidad!}
            </span>
          )}
          {!cancelada && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onEdit?.(clase);
              }}
              title="Editar clase"
              aria-label="Editar clase"
              data-testid="edit-class-grid-btn"
              className="rounded px-1.5 py-0.5 text-[10px] font-medium border border-border/60 bg-background/80 hover:bg-muted text-foreground transition-colors cursor-pointer"
            >
              Editar clase
            </button>
          )}
        </div>
      </div>

      {/* Línea 2 */}
      <div className="text-xs leading-tight truncate">
        {cancelada ? (
          <span className="text-muted-foreground">Cancelada</span>
        ) : (
          <span className={activa ? "opacity-70" : "text-neutral-soft-foreground"}>
            {horaLocal(clase.inicio)} ·{" "}
            {capacidad !== null ? `${ocupados}/${capacidad}` : `${ocupados} anotados`}
          </span>
        )}
      </div>

      {/* Línea 3 (Solo en Vista Día) */}
      {vista === "dia" && capacidad !== null && !cancelada && (
        <div
          className="mt-1 h-1.5 w-full rounded-full bg-secondary/80 overflow-hidden"
          aria-hidden="true"
        >
          <div
            className={`h-full rounded-full transition-all ${
              ocupados > capacidad ? "bg-amber-500" : "bg-primary"
            }`}
            style={{
              width: `${Math.min(100, (ocupados / capacidad) * 100)}%`,
            }}
          />
        </div>
      )}
    </div>
  );
}

export interface ClassAgendaProps {
  clases?: Clase[];
  initialClases?: Clase[];
  initialReservas?: ReservaAgenda[];
  initialProfesoresPorClase?: Record<string, ProfesorClaseInfo[]>;
  alumnosDisponibles?: Perfil[];
  isLiveMode?: boolean;
  testAhora?: string | Date;
  initialSheetOpen?: boolean;
  initialClaseId?: string;
  initialCancelDialogOpen?: boolean;
  initialEditDialogOpen?: boolean;
  /** Error de la carga SSR (clases/reservas/profesores); se limpia al reintentar o cerrar. */
  initialError?: string | null;
}

// Coach Studio · Agenda de Clases (GOZS-190 / GOZS-191 / GOZS-399):
// Tokens de actividad, cabecera con navegación, atajos de teclado, grilla horaria y Sheet lateral.
export function ClassAgenda({
  clases: clasesProp,
  initialClases,
  initialReservas,
  initialProfesoresPorClase,
  alumnosDisponibles,
  isLiveMode: isLiveModeProp,
  testAhora: testAhoraProp,
  initialSheetOpen,
  initialClaseId,
  initialCancelDialogOpen,
  initialEditDialogOpen,
  initialError = null,
}: ClassAgendaProps = {}) {
  const {
    vista,
    setVista,
    clases: clasesStore,
    agendaReservas: agendaReservasStore,
    profesoresPorClase: profesoresPorClaseStore,
    feedbacksPorReserva,
    testAhora: testAhoraStore,
    cargando,
    accionEnCurso,
    error,
    aviso,
    cargarAgenda,
    subscribeToRealtime,
    marcarAusente,
    cancelarClase,
    reactivarClase,
    crearClase,
    crearClasesRecurrentes,
    actualizarClase,
    guardarNotaClase,
    anotarAlumnoCoach,
    quitarAnotadoCoach,
    limpiarMensajes,
  } = useClasesStore();
  const [errorInicial, setErrorInicial] = React.useState<string | null>(initialError);
  const errorVisible = error ?? errorInicial;
  const cerrarError = () => {
    setErrorInicial(null);
    limpiarMensajes();
  };
  const reintentarCarga = () => {
    cerrarError();
    void cargarAgenda(useClasesStore.getState().rangoAgenda ?? undefined);
  };

  const isOnline = useOfflineQueueStore((s) => s.isOnline);
  const testAhora = testAhoraProp ?? testAhoraStore;
  const clases = clasesProp ?? (clasesStore.length > 0 ? clasesStore : (initialClases ?? []));
  const agendaReservas =
    agendaReservasStore.length > 0 ? agendaReservasStore : (initialReservas ?? []);
  const profesoresPorClase = React.useMemo(
    () => ({ ...(initialProfesoresPorClase ?? {}), ...profesoresPorClaseStore }),
    [initialProfesoresPorClase, profesoresPorClaseStore]
  );

  React.useEffect(() => {
    if (!initialClases && !initialReservas && !initialProfesoresPorClase) return;
    useClasesStore.setState((state) => ({
      clases: state.clases.length > 0 ? state.clases : (initialClases ?? state.clases),
      agendaReservas:
        state.agendaReservas.length > 0
          ? state.agendaReservas
          : (initialReservas ?? state.agendaReservas),
      profesoresPorClase:
        Object.keys(state.profesoresPorClase).length > 0
          ? state.profesoresPorClase
          : (initialProfesoresPorClase ?? state.profesoresPorClase),
    }));
  }, [initialClases, initialReservas, initialProfesoresPorClase]);

  const testAhoraMs = React.useMemo(() => {
    if (!testAhora) return null;
    const ms = new Date(testAhora).getTime();
    return Number.isFinite(ms) ? ms : null;
  }, [testAhora]);
  const ahoraMs = testAhoraMs ?? Date.now();
  const hoy = claveDia(new Date(ahoraMs));

  const [fechaBase, setFechaBase] = React.useState<Date>(() => new Date(ahoraMs));
  const [feriados, setFeriados] = React.useState<FeriadosPorDia>({});
  const [dia, setDia] = React.useState(hoy);
  const [claseId, setClaseId] = React.useState<string | null>(initialClaseId ?? null);
  const [sheetDetalleAbierto, setSheetDetalleAbierto] = React.useState<boolean>(
    initialSheetOpen ?? false
  );

  // Gaps colapsados (tramos >= 3h sin clases)
  const [expandedGaps, setExpandedGaps] = React.useState<Set<number>>(new Set());

  // Estados de modales y formularios
  const [motivo, setMotivo] = React.useState("");
  const [pushearAvisoInicio, setPushearAvisoInicio] = React.useState(true);
  const [cancelDialogAbierto, setCancelDialogAbierto] = React.useState<boolean>(
    initialCancelDialogOpen ?? false
  );
  const [cancelacionResultado, setCancelacionResultado] = React.useState<{
    claseId: string;
    mensajeAviso: string;
    alumnos: Array<{ id: string; nombre: string; telefono?: string | null }>;
  } | null>(null);
  const [avisoCopiado, setAvisoCopiado] = React.useState(false);
  const cancelDialogRef = React.useRef<HTMLDialogElement>(null);
  const studioAlumnos = useCoachStudioStore((s) => s.alumnos);
  const studioLiveDatabase = useCoachStudioStore((s) => s.isLiveDatabase);

  // Modal Crear Clase (única o recurrente estilo Google Calendar)
  const createDialogRef = React.useRef<HTMLDialogElement>(null);
  const [crearActividad, setCrearActividad] = React.useState<ActividadClase>("FUNCIONAL");
  const [crearFecha, setCrearFecha] = React.useState(hoy);
  const [crearHora, setCrearHora] = React.useState("18:00");
  const [crearDuracion, setCrearDuracion] = React.useState(60);
  const [crearCapacidad, setCrearCapacidad] = React.useState<number | null>(null);
  const [crearSinLimite, setCrearSinLimite] = React.useState(true);
  const [crearRecurrencia, setCrearRecurrencia] = React.useState<"UNICA" | "SEMANAL">("UNICA");
  const [crearDiasSemana, setCrearDiasSemana] = React.useState<number[]>(() => [diaIsoDeFecha(hoy)]);
  const [crearFinModo, setCrearFinModo] = React.useState<"semanas" | "fecha">("semanas");
  const [crearSemanas, setCrearSemanas] = React.useState(4);
  const [crearFechaFin, setCrearFechaFin] = React.useState("");
  const [creandoClase, setCreandoClase] = React.useState(false);
  const [crearErrorLocal, setCrearErrorLocal] = React.useState<string | null>(null);

  // Modal Anotar Alumno
  const enrollDialogRef = React.useRef<HTMLDialogElement>(null);
  const [alumnoSeleccionado, setAlumnoSeleccionado] = React.useState<string>("");
  const [advertenciaAnotacion, setAdvertenciaAnotacion] = React.useState<string | null>(null);
  const [requiereConfirmacion, setRequiereConfirmacion] = React.useState(false);

  // Modal Diálogo Unificado Editar Clase (GOZS-419 / GOZS-638)
  const [editDialogAbierto, setEditDialogAbierto] = React.useState<boolean>(
    initialEditDialogOpen ?? false
  );
  const [guardandoEdicion, setGuardandoEdicion] = React.useState(false);
  const [editarErrorLocal, setEditarErrorLocal] = React.useState<string | null>(null);
  const [claseAEditar, setClaseAEditar] = React.useState<Clase | null>(() => {
    const lista = clases;
    if (initialClaseId) {
      return lista.find((c) => c.id === initialClaseId) ?? null;
    }
    if (initialEditDialogOpen) {
      return lista[0] ?? null;
    }
    return null;
  });
  const [editActividad, setEditActividad] = React.useState<ActividadClase>(() => {
    const lista = clases;
    const c = initialClaseId ? lista.find((item) => item.id === initialClaseId) : (initialEditDialogOpen ? lista[0] : null);
    return c?.actividad ?? "FUNCIONAL";
  });
  const [editFecha, setEditFecha] = React.useState<string>(() => {
    const lista = clases;
    const c = initialClaseId ? lista.find((item) => item.id === initialClaseId) : (initialEditDialogOpen ? lista[0] : null);
    return c ? claveDia(c.inicio) : hoy;
  });
  const [editHora, setEditHora] = React.useState<string>(() => {
    const lista = clases;
    const c = initialClaseId ? lista.find((item) => item.id === initialClaseId) : (initialEditDialogOpen ? lista[0] : null);
    return c ? horaLocal(c.inicio) : "18:00";
  });
  const [editDuracion, setEditDuracion] = React.useState<number>(() => {
    const lista = clases;
    const c = initialClaseId ? lista.find((item) => item.id === initialClaseId) : (initialEditDialogOpen ? lista[0] : null);
    return c?.duracion_minutos || 60;
  });
  const [editSinLimite, setEditSinLimite] = React.useState<boolean>(() => {
    const lista = clases;
    const c = initialClaseId ? lista.find((item) => item.id === initialClaseId) : (initialEditDialogOpen ? lista[0] : null);
    return c ? c.capacidad === null : false;
  });
  const [editCapacidad, setEditCapacidad] = React.useState<number | null>(() => {
    const lista = clases;
    const c = initialClaseId ? lista.find((item) => item.id === initialClaseId) : (initialEditDialogOpen ? lista[0] : null);
    return c ? (c.capacidad ?? 6) : 6;
  });

  const abrirDialogoEditar = React.useCallback((clase: Clase) => {
    setClaseAEditar(clase);
    setEditActividad(clase.actividad);
    setEditFecha(claveDia(clase.inicio));
    setEditHora(horaLocal(clase.inicio));
    setEditDuracion(clase.duracion_minutos || 60);
    setEditSinLimite(clase.capacidad === null);
    setEditCapacidad(clase.capacidad ?? 6);
    setEditarErrorLocal(null);
    setEditDialogAbierto(true);
  }, []);

  const handleGuardarEdicion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!claseAEditar || guardandoEdicion) return;
    const fechaHora = `${editFecha}T${editHora}:00-03:00`;
    const nuevoInicio = new Date(fechaHora).toISOString();
    const capacidadFinal = editSinLimite ? null : (editCapacidad ?? null);

    setGuardandoEdicion(true);
    setEditarErrorLocal(null);
    const ok = await actualizarClase(claseAEditar.id, {
      actividad: editActividad,
      inicio: nuevoInicio,
      duracion_minutos: editDuracion || 60,
      capacidad: capacidadFinal,
    });
    setGuardandoEdicion(false);

    if (ok) {
      setDia(editFecha);
      setClaseId(claseAEditar.id);
      setEditDialogAbierto(false);
      setSheetDetalleAbierto(false);
    } else {
      setEditarErrorLocal(
        useClasesStore.getState().error ?? "No pudimos actualizar la clase.",
      );
    }
  };

  React.useEffect(() => {
    return subscribeToRealtime();
  }, [subscribeToRealtime]);

  const diasSemana = React.useMemo(() => diasDeLaSemana(fechaBase), [fechaBase]);
  const diasMes = React.useMemo(() => diasDelMes(fechaBase), [fechaBase]);

  // GOZS-1256: la lectura se acota al rango visible (mes o semana) y se repite al navegar. Es la
  // única lectura de clases/reservas: el servidor ya no las pide.
  const diasVisibles = vista === "mes" ? diasMes : diasSemana;
  const claveDesde = diasVisibles[0]?.clave;
  const claveHasta = diasVisibles.at(-1)?.clave;
  React.useEffect(() => {
    if (!claveDesde || !claveHasta) {
      void cargarAgenda();
      return;
    }
    const siguiente = new Date(`${claveHasta}T12:00:00-03:00`);
    siguiente.setDate(siguiente.getDate() + 1);
    void cargarAgenda({
      desde: new Date(`${claveDesde}T00:00:00-03:00`).toISOString(),
      hasta: new Date(`${claveDia(siguiente)}T00:00:00-03:00`).toISOString(),
    });
  }, [cargarAgenda, claveDesde, claveHasta]);
  const aniosVisiblesKey = React.useMemo(() => {
    const anios = new Set<number>();
    const visibles = vista === "mes" ? diasMes : diasSemana;
    for (const d of visibles) {
      const anio = Number(d.clave.slice(0, 4));
      if (Number.isInteger(anio)) anios.add(anio);
    }
    const anioDia = Number(dia.slice(0, 4));
    if (Number.isInteger(anioDia)) anios.add(anioDia);
    return Array.from(anios)
      .sort((a, b) => a - b)
      .join(",");
  }, [vista, diasMes, diasSemana, dia]);

  React.useEffect(() => {
    let cancelado = false;
    const anios = aniosVisiblesKey
      .split(",")
      .map(Number)
      .filter((anio) => Number.isInteger(anio) && anio > 0);
    if (anios.length === 0) return;

    Promise.all(anios.map((anio) => cargarFeriados(anio)))
      .then((resultados) => {
        if (cancelado) return;
        setFeriados((prev) => {
          let cambiado = false;
          const next: FeriadosPorDia = { ...prev };
          for (const mapa of resultados) {
            for (const [fecha, feriado] of Object.entries(mapa)) {
              const actual = next[fecha];
              if (
                !actual ||
                actual.nombre !== feriado.nombre ||
                actual.hay_clases !== feriado.hay_clases
              ) {
                next[fecha] = feriado;
                cambiado = true;
              }
            }
          }
          return cambiado ? next : prev;
        });
      })
      .catch(() => {});

    return () => {
      cancelado = true;
    };
  }, [aniosVisiblesKey]);
  const lunesDate = React.useMemo(
    () => new Date(diasSemana[0]?.clave + "T12:00:00-03:00"),
    [diasSemana]
  );
  const domingoDate = React.useMemo(
    () => new Date(diasSemana[6]?.clave + "T12:00:00-03:00"),
    [diasSemana]
  );
  const numSemana = React.useMemo(() => numeroSemanaIso(lunesDate), [lunesDate]);

  // Navegación de período (Hoy, Flechas unidas y atajos)
  const navegarFecha = React.useCallback(
    (delta: number) => {
      setFechaBase((prev) => {
        const d = new Date(prev);
        if (vista === "dia") {
          d.setDate(d.getDate() + delta);
          setDia(claveDia(d));
        } else if (vista === "semana") {
          d.setDate(d.getDate() + delta * 7);
          const diasNuevos = diasDeLaSemana(d);
          if (!diasNuevos.some((item) => item.clave === dia)) {
            setDia(diasNuevos[0]?.clave ?? claveDia(d));
          }
        } else if (vista === "mes") {
          d.setMonth(d.getMonth() + delta);
          setDia(claveDia(d));
        }
        return d;
      });
    },
    [vista, dia]
  );

  const irAHoy = React.useCallback(() => {
    const instante = testAhoraMs !== null ? new Date(testAhoraMs) : new Date();
    setFechaBase(instante);
    setDia(claveDia(instante));
  }, [testAhoraMs]);

  // Atajos de teclado (Sección 4)
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (
        createDialogRef.current?.open ||
        enrollDialogRef.current?.open ||
        cancelDialogRef.current?.open ||
        cancelDialogAbierto ||
        editDialogAbierto
      ) {
        return;
      }

      const key = e.key.toUpperCase();
      if (key === "T") {
        e.preventDefault();
        irAHoy();
      } else if (key === "D") {
        e.preventDefault();
        setVista("dia");
      } else if (key === "S") {
        e.preventDefault();
        setVista("semana");
      } else if (key === "M") {
        e.preventDefault();
        setVista("mes");
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        navegarFecha(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        navegarFecha(1);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [irAHoy, navegarFecha, setVista, cancelDialogAbierto, editDialogAbierto]);

  // Clases relevantes para la semana y para el día
  const setClavesSemana = React.useMemo(
    () => new Set(diasSemana.map((d) => d.clave)),
    [diasSemana]
  );
  const clasesSemana = React.useMemo(
    () => clases.filter((c) => setClavesSemana.has(claveDia(c.inicio))),
    [clases, setClavesSemana]
  );

  const delDia = React.useMemo(
    () => clases.filter((c) => claveDia(c.inicio) === dia),
    [clases, dia]
  );

  const seleccionada = React.useMemo(() => {
    if (claseId) {
      const encontrada = clases.find((c) => c.id === claseId);
      if (encontrada) return encontrada;
    }
    return delDia[0] ?? clasesSemana[0] ?? null;
  }, [claseId, clases, delDia, clasesSemana]);

  const anotados = seleccionada ? agendaReservas.filter((r) => r.clase_id === seleccionada.id) : [];
  const inscriptosClase = seleccionada
    ? agendaReservas.filter((r) => r.clase_id === seleccionada.id && ocupaCupo(r))
    : [];

  const ocupacion = React.useCallback(
    (id: string) => agendaReservas.filter((r) => r.clase_id === id && ocupaCupo(r)).length,
    [agendaReservas]
  );

  const solapesSemanaPorDia = React.useMemo(() => {
    const mapa = new Map<string, ReturnType<typeof detectarSolapes>>();
    for (const d of diasSemana) {
      const clasesDelDia = clasesSemana.filter((c) => claveDia(c.inicio) === d.clave);
      mapa.set(d.clave, detectarSolapes(clasesDelDia));
    }
    return mapa;
  }, [diasSemana, clasesSemana]);

  const solapesDia = React.useMemo(() => detectarSolapes(delDia), [delDia]);

  const [guardandoNota, setGuardandoNota] = React.useState(false);

  const claseIniciada = seleccionada
    ? new Date(seleccionada.inicio).getTime() <= ahoraMs
    : false;

  const [notaDraft, setNotaDraft] = React.useState(seleccionada?.nota ?? "");
  React.useEffect(() => {
    setNotaDraft(seleccionada?.nota ?? "");
  }, [seleccionada?.id, seleccionada?.nota]);

  const handleGuardarNota = React.useCallback(async () => {
    if (!seleccionada || guardandoNota) return;
    setGuardandoNota(true);
    try {
      await guardarNotaClase(seleccionada.id, notaDraft);
    } finally {
      setGuardandoNota(false);
    }
  }, [seleccionada, guardandoNota, guardarNotaClase, notaDraft]);

  const listaAlumnos = React.useMemo(() => {
    const baseAlumnos =
      alumnosDisponibles && alumnosDisponibles.length > 0 ? alumnosDisponibles : studioAlumnos;
    const unicos = new Map<string, (typeof baseAlumnos)[0]>();
    for (const a of baseAlumnos) {
      if (!unicos.has(a.id)) unicos.set(a.id, a);
    }
    return [...unicos.values()].sort((a, b) => a.nombre_completo.localeCompare(b.nombre_completo));
  }, [alumnosDisponibles, studioAlumnos]);

  const abrirDialogoCancelar = React.useCallback(() => {
    setPushearAvisoInicio(true);
    setCancelDialogAbierto(true);
  }, []);

  const confirmarCancelacion = async () => {
    if (!seleccionada) return;
    const motivoLimpio = motivo.trim();
    const afectadosMap = new Map<
      string,
      { id: string; nombre: string; telefono?: string | null }
    >();
    for (const r of inscriptosClase) {
      if (!afectadosMap.has(r.alumno_id)) {
        const perfil =
          studioAlumnos.find((a) => a.id === r.alumno_id) ||
          listaAlumnos.find((a) => a.id === r.alumno_id);
        afectadosMap.set(r.alumno_id, {
          id: r.alumno_id,
          nombre: r.alumno_nombre || perfil?.nombre_completo || "Atleta",
          telefono: perfil?.telefono ?? null,
        });
      }
    }
    const afectados = Array.from(afectadosMap.values());
    const mensajeAviso = buildCancelacionAvisoTexto({
      actividad: seleccionada.actividad,
      inicio: seleccionada.inicio,
      motivo: motivoLimpio,
    });

    if (await cancelarClase(seleccionada.id, motivoLimpio, pushearAvisoInicio)) {
      if (afectados.length > 0) {
        setCancelacionResultado({
          claseId: seleccionada.id,
          mensajeAviso,
          alumnos: afectados,
        });
        setAvisoCopiado(false);
        setSheetDetalleAbierto(true);
      } else {
        setCancelacionResultado(null);
      }
      setMotivo("");
      setCancelDialogAbierto(false);
      cancelDialogRef.current?.close();
    }
  };

  const handleReactivarClase = React.useCallback(
    async (idClase: string) => {
      const ok = await reactivarClase(idClase);
      if (ok) {
        setCancelacionResultado(null);
      }
    },
    [reactivarClase],
  );

  const handleCrearClase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creandoClase) return;
    setCreandoClase(true);
    setCrearErrorLocal(null);

    try {
      const capacidadFinal = crearSinLimite ? null : (crearCapacidad ?? null);
      if (crearRecurrencia === "SEMANAL") {
        const dias =
          crearDiasSemana.length > 0 ? crearDiasSemana : [diaIsoDeFecha(crearFecha)];
        const creadas = await crearClasesRecurrentes({
          actividad: crearActividad,
          hora_inicio: crearHora,
          fecha_inicio: crearFecha,
          dias_semana: dias,
          semanas: crearFinModo === "semanas" ? crearSemanas : undefined,
          fecha_fin: crearFinModo === "fecha" && crearFechaFin ? crearFechaFin : null,
          duracion_minutos: crearDuracion || 60,
          capacidad: capacidadFinal,
        });
        setDia(crearFecha);
        if (creadas[0]) setClaseId(creadas[0].id);
      } else {
        const fechaHora = `${crearFecha}T${crearHora}:00-03:00`;
        const nueva = await crearClase({
          actividad: crearActividad,
          inicio: new Date(fechaHora).toISOString(),
          duracion_minutos: crearDuracion || 60,
          capacidad: capacidadFinal,
        });
        setDia(crearFecha);
        setClaseId(nueva.id);
      }
      setCrearDuracion(60);
      setCrearSinLimite(true);
      setCrearCapacidad(null);
      setCrearRecurrencia("UNICA");
      setCrearSemanas(4);
      setCrearFechaFin("");
      createDialogRef.current?.close();
    } catch (err: any) {
      setCrearErrorLocal(
        err?.message || useClasesStore.getState().error || "No pudimos crear la clase.",
      );
    } finally {
      setCreandoClase(false);
    }
  };

  const abrirAnotarAlumno = () => {
    setAlumnoSeleccionado(listaAlumnos[0]?.id ?? "");
    setAdvertenciaAnotacion(null);
    setRequiereConfirmacion(false);
    enrollDialogRef.current?.showModal();
  };

  const handleVerificarAnotar = async (forzar = false) => {
    if (!seleccionada || !alumnoSeleccionado) return;
    const res = await anotarAlumnoCoach(seleccionada.id, alumnoSeleccionado, forzar);
    if (!res.ok) {
      setAdvertenciaAnotacion(res.advertencia ?? "Advertencia al anotar alumno.");
      setRequiereConfirmacion(Boolean(res.requiereConfirmacion));
    } else {
      setAdvertenciaAnotacion(null);
      setRequiereConfirmacion(false);
      enrollDialogRef.current?.close();
    }
  };

  // Cálculo de rango horario dinámico para la grilla según clases activas (GOZS-385)
  const { horaMin, horaMax, tieneClases, textoLeyenda } = React.useMemo(() => {
    const lista = vista === "dia" ? delDia : clasesSemana;
    return calcularRangoHorarioUtil(lista);
  }, [vista, delDia, clasesSemana]);

  // Detección de tramos >= 3h sin clases para banda colapsada (Sección 5)
  const gaps = React.useMemo(() => {
    const lista = vista === "dia" ? delDia : clasesSemana;
    const result: GapInfo[] = [];
    let gapStart: number | null = null;
    let count = 0;

    for (let h = horaMin; h < horaMax; h++) {
      const ocupada = lista.some((c) => {
        const { hora, minuto } = parseHoraMinutoLocal(c.inicio);
        const ini = hora + minuto / 60;
        const fin = ini + (c.duracion_minutos || 60) / 60;
        return Math.max(ini, h) < Math.min(fin, h + 1);
      });

      if (!ocupada) {
        if (gapStart === null) gapStart = h;
        count++;
      } else {
        if (gapStart !== null && count >= 3) {
          result.push({ inicio: gapStart, fin: h, count });
        }
        gapStart = null;
        count = 0;
      }
    }

    if (gapStart !== null && count >= 3) {
      result.push({ inicio: gapStart, fin: horaMax, count });
    }

    return result;
  }, [vista, delDia, clasesSemana, horaMin, horaMax]);

  const toggleGap = (inicio: number) => {
    setExpandedGaps((prev) => {
      const next = new Set(prev);
      if (next.has(inicio)) next.delete(inicio);
      else next.add(inicio);
      return next;
    });
  };

  type SlotItem = { tipo: "hora"; hora: number } | { tipo: "gap"; gap: GapInfo };

  const slots = React.useMemo(() => {
    const items: SlotItem[] = [];
    let h = horaMin;
    while (h < horaMax) {
      const gap = gaps.find((g) => g.inicio === h);
      if (gap && !expandedGaps.has(gap.inicio)) {
        items.push({ tipo: "gap", gap });
        h = gap.fin;
      } else {
        items.push({ tipo: "hora", hora: h });
        h++;
      }
    }
    return items;
  }, [horaMin, horaMax, gaps, expandedGaps]);

  const totalAlturaGrid = React.useMemo(() => {
    return slots.reduce((acc, slot) => acc + (slot.tipo === "gap" ? 36 : 72), 0);
  }, [slots]);

  const calcularTop = React.useCallback(
    (hora: number, minuto: number) => {
      let top = 0;
      for (let h = horaMin; h < hora; h++) {
        const gap = gaps.find((g) => h >= g.inicio && h < g.fin);
        if (gap && !expandedGaps.has(gap.inicio)) {
          if (h === gap.inicio) {
            top += 36;
          }
        } else {
          top += 72;
        }
      }
      top += (minuto / 60) * 72;
      return top;
    },
    [horaMin, gaps, expandedGaps]
  );

  const headerTitulo = React.useMemo(() => {
    if (vista === "mes") {
      return `${MESES[fechaBase.getMonth()]} ${fechaBase.getFullYear()}`;
    }
    return `${MESES[lunesDate.getMonth()]} ${lunesDate.getFullYear()}`;
  }, [vista, fechaBase, lunesDate]);

  const headerSubtitulo = React.useMemo(() => {
    if (vista === "mes") {
      return "Calendario mensual · Todas las clases del mes";
    }
    const mesL = lunesDate.getMonth();
    const mesD = domingoDate.getMonth();
    const mesLargo = (m: number) => (MESES[m] ?? "").toLowerCase();
    const rango =
      mesL === mesD
        ? `${diasSemana[0]?.numero} al ${diasSemana[6]?.numero} de ${mesLargo(mesL)}`
        : `${diasSemana[0]?.numero} de ${mesLargo(mesL)} al ${diasSemana[6]?.numero} de ${mesLargo(mesD)}`;

    return (
      <>
        Semana {numSemana} · <span className="tabular-nums">{rango}</span>
      </>
    );
  }, [vista, diasSemana, lunesDate, domingoDate, numSemana]);

  // Posición de la línea de ahora (solo en columna de hoy)
  const ahoraLocal = parseHoraMinutoLocal(new Date(ahoraMs).toISOString());
  const mostrarLineaAhora =
    ahoraLocal.hora >= horaMin && ahoraLocal.hora < horaMax;
  const topAhora = mostrarLineaAhora
    ? calcularTop(ahoraLocal.hora, ahoraLocal.minuto)
    : 0;

  return (
    <section className="space-y-6" aria-labelledby="agenda-titulo" data-testid="class-agenda" suppressHydrationWarning>
      {/* Cabecera del calendario (Sección 4) */}
      <header className="flex flex-wrap items-end justify-between gap-4" suppressHydrationWarning>
        <div className="flex flex-col gap-1">
          <h1 id="agenda-titulo" className="m-0 text-2xl font-semibold tracking-[-0.02em] text-foreground capitalize">
            {headerTitulo}
          </h1>
          <p className="m-0 text-sm text-neutral-soft-foreground">{headerSubtitulo}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Selector de semana y controles de navegación temporal accesibles (GOZS-385) */}
          <div
            role="group"
            aria-label="Navegación temporal y selector de semana"
            data-testid="week-selector"
            className="flex items-center gap-1.5"
          >
            <div className="inline-flex h-9 overflow-hidden rounded-lg border border-border bg-card">
              <button
                type="button"
                onClick={() => navegarFecha(-1)}
                className="flex w-9 items-center justify-center text-neutral-soft-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                aria-label={vista === "semana" ? "Semana anterior" : vista === "dia" ? "Día anterior" : "Mes anterior"}
                title="Anterior (←)"
                data-testid="prev-week-btn"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={irAHoy}
                data-testid="today-btn"
                aria-label="Ir a la fecha de hoy"
                className="border-x border-border px-3.5 text-sm font-medium text-foreground hover:bg-muted cursor-pointer"
              >
                Hoy
              </button>
              <button
                type="button"
                onClick={() => navegarFecha(1)}
                className="flex w-9 items-center justify-center text-neutral-soft-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                aria-label={vista === "semana" ? "Semana siguiente" : vista === "dia" ? "Día siguiente" : "Mes siguiente"}
                title="Siguiente (→)"
                data-testid="next-week-btn"
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Segmented Día/Semana/Mes */}
          <div
            className="inline-flex h-9 items-center rounded-lg bg-muted p-[3px] gap-0.5"
            role="group"
            aria-label="Vistas de agenda"
          >
            <button
              type="button"
              onClick={() => setVista("dia")}
              className={`h-[30px] rounded-md px-3 text-[13px] transition-all cursor-pointer ${
                vista === "dia"
                  ? "bg-card text-foreground font-medium shadow-xs"
                  : "text-neutral-soft-foreground hover:text-foreground"
              }`}
              data-testid="view-day-btn"
            >
              Día
            </button>
            <button
              type="button"
              onClick={() => setVista("semana")}
              className={`h-[30px] rounded-md px-3 text-[13px] transition-all cursor-pointer ${
                vista === "semana"
                  ? "bg-card text-foreground font-medium shadow-xs"
                  : "text-neutral-soft-foreground hover:text-foreground"
              }`}
              data-testid="view-week-btn"
            >
              Semana
            </button>
            <button
              type="button"
              onClick={() => setVista("mes")}
              className={`h-[30px] rounded-md px-3 text-[13px] transition-all cursor-pointer ${
                vista === "mes"
                  ? "bg-card text-foreground font-medium shadow-xs"
                  : "text-neutral-soft-foreground hover:text-foreground"
              }`}
              data-testid="view-month-btn"
            >
              Mes
            </button>
          </div>

          {/* CTA Crear Clase */}
          <Button
            type="button"
            onClick={() => {
              setCrearFecha(dia);
              setCrearDuracion(60);
              setCrearSinLimite(true);
              setCrearCapacidad(null);
              setCrearRecurrencia("UNICA");
              setCrearDiasSemana([diaIsoDeFecha(dia)]);
              setCrearFinModo("semanas");
              setCrearSemanas(4);
              setCrearFechaFin("");
              setCrearErrorLocal(null);
              createDialogRef.current?.showModal();
            }}
            className="h-9 px-3.5 text-sm font-medium"
            size="sm"
            data-testid="create-class-btn"
          >
            Nueva clase
          </Button>
          {!isOnline && (
            <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-700 dark:text-amber-300">
              Sin conexión · agenda guardada
            </span>
          )}
        </div>
      </header>

      {!isOnline && (
        <div
          role="status"
          className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm font-medium text-amber-800 dark:text-amber-300"
          data-testid="agenda-offline-banner"
        >
          Estás sin señal (Modo Offline). Podés ver la agenda guardada; para crear, editar, cancelar o anotar alumnos esperá a volver a estar en verde (Online).
        </div>
      )}

      {/* Alertas */}
      {errorVisible && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-700 dark:text-rose-300"
          data-testid="agenda-error-alert"
        >
          <span>{errorVisible}</span>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={reintentarCarga}
              disabled={cargando}
              className="min-h-11 rounded-lg border border-rose-500/40 px-3 font-semibold disabled:opacity-60"
              data-testid="agenda-error-reintentar"
            >
              Reintentar
            </button>
            <button type="button" onClick={cerrarError} className="min-h-8 px-1 font-bold" aria-label="Cerrar aviso">
              ✕
            </button>
          </div>
        </div>
      )}

      {aviso && (
        <div
          role="status"
          className="flex items-start justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm text-emerald-700 dark:text-emerald-300"
          data-testid="agenda-aviso-alert"
        >
          <span>{aviso}</span>
          <button type="button" onClick={limpiarMensajes} className="min-h-8 px-1 font-bold" aria-label="Cerrar aviso">
            ✕
          </button>
        </div>
      )}

      {/* VISTA MES */}
      {vista === "mes" && (
        <div className="rounded-2xl border border-border/80 bg-card p-5 space-y-4" data-testid="month-calendar-grid">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold">Calendario Mensual</h2>
            <span className="text-xs text-muted-foreground">
              Selecciona un día para ver sus clases en detalle.
            </span>
          </div>

          <div className="grid grid-cols-7 gap-1 sm:gap-2 text-center text-xs font-bold text-muted-foreground pb-2 border-b border-border/60">
            <span>Lun</span>
            <span>Mar</span>
            <span>Mié</span>
            <span>Jue</span>
            <span>Vie</span>
            <span>Sáb</span>
            <span>Dom</span>
          </div>

          <div className="grid grid-cols-7 gap-1 sm:gap-2">
            {diasMes.map((d) => {
              const clasesDia = clases.filter((c) => claveDia(c.inicio) === d.clave);
              const esSeleccionado = dia === d.clave;
              const feriado = feriados[d.clave];
              return (
                <button
                  key={d.clave}
                  type="button"
                  title={feriado?.nombre}
                  onClick={() => {
                    setDia(d.clave);
                    setClaseId(null);
                    setVista("semana");
                  }}
                  className={`min-h-20 sm:min-h-24 rounded-xl border p-2 text-left transition-all flex flex-col justify-between ${
                    esSeleccionado
                      ? "border-primary bg-primary/10 ring-2 ring-primary/30"
                      : d.esHoy
                        ? "border-sky-500/60 bg-sky-500/5 font-bold"
                        : feriado
                          ? "border-red-500/60 bg-red-500/10"
                          : d.esMesActual
                          ? "border-border/60 bg-card hover:border-primary/40 hover:bg-secondary/40"
                          : "border-transparent bg-secondary/20 text-muted-foreground opacity-50"
                  }`}
                  data-testid="month-day-cell"
                  data-feriado={feriado ? "true" : undefined}
                >
                  <div className="flex items-center justify-between">
                    <span className={`text-xs ${d.esHoy ? "text-sky-500 font-black" : feriado ? "text-red-600 dark:text-red-400 font-black" : ""}`}>
                      {d.numero}
                    </span>
                    {d.esHoy && <span className="text-[10px] text-sky-500 font-bold">Hoy</span>}
                  </div>

                  {feriado && (
                    <span className="mt-1 block truncate text-[10px] font-bold text-red-600 dark:text-red-400">
                      {feriado.nombre}
                    </span>
                  )}

                  {clasesDia.length > 0 && (
                    <div className="mt-1 space-y-1">
                      {clasesDia.slice(0, 2).map((c) => (
                        <div
                          key={c.id}
                          className={`truncate rounded px-1 text-[10px] font-bold ${COLOR_ACTIVIDAD[c.actividad]}`}
                        >
                          {horaLocal(c.inicio)} {c.actividad}
                        </div>
                      ))}
                      {clasesDia.length > 2 && (
                        <span className="text-[9px] text-muted-foreground block text-right font-semibold">
                          +{clasesDia.length - 2} más
                        </span>
                      )}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* VISTA SEMANA (Sección 5: Grilla Horaria) */}
      {vista === "semana" && (
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_356px]">
          <div className="rounded-xl border border-border bg-card overflow-hidden min-w-0">
            {/* Header de días: LUN 26 (hoy con pill bg-primary) */}
            <div className="grid grid-cols-[56px_repeat(7,1fr)] border-b border-border">
              <div className="h-14 border-r border-border/40" aria-hidden="true" />
              {diasSemana.map((d) => {
                const esHoy = d.clave === hoy;
                const esSeleccionado = d.clave === dia;
                const feriado = feriados[d.clave];
                return (
                  <button
                    key={d.clave}
                    type="button"
                    title={feriado?.nombre}
                    data-feriado={feriado ? "true" : undefined}
                    onClick={() => setDia(d.clave)}
                    className={`h-14 border-r last:border-r-0 border-border p-2 text-center flex flex-col items-center justify-center gap-0.5 transition-colors hover:bg-muted/40 cursor-pointer ${
                      feriado ? "bg-red-500/10 text-red-600 dark:text-red-400" : esSeleccionado && !esHoy ? "bg-muted/40" : ""
                    }`}
                  >
                    <span className="text-xs uppercase text-neutral-soft-foreground">{d.etiqueta}</span>
                    {esHoy ? (
                      <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-foreground px-1 text-sm font-semibold text-background">
                        {d.numero}
                      </span>
                    ) : (
                      <span className="text-sm font-semibold text-foreground">{d.numero}</span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Grilla horaria con slots y posicionamiento absoluto */}
            <div className="relative overflow-x-auto">
              <div className="grid grid-cols-[56px_repeat(7,1fr)] min-w-[700px] relative select-none">
                {slots.map((slot) => {
                  if (slot.tipo === "gap") {
                    return (
                      <React.Fragment key={`gap-${slot.gap.inicio}`}>
                        <div className="h-[36px] border-t border-border/40 pr-1 flex flex-col justify-center text-right">
                          <button
                            type="button"
                            onClick={() => toggleGap(slot.gap.inicio)}
                            className="text-[10px] font-mono font-bold text-muted-foreground hover:text-foreground leading-tight"
                            title="Clic para expandir horario"
                          >
                            +{slot.gap.count}h
                            <span className="block text-[8px] font-sans font-normal opacity-75">
                              sin clases
                            </span>
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => toggleGap(slot.gap.inicio)}
                          className="col-span-7 h-[36px] border-t border-b border-dashed border-border bg-[repeating-linear-gradient(135deg,hsl(var(--muted))_0_6px,hsl(var(--card))_6px_12px)] flex items-center justify-center text-xs text-muted-foreground hover:bg-muted/40 transition-colors"
                          title="Clic para ver horario completo"
                        >
                          <span className="font-mono text-[11px] font-semibold tracking-tight text-muted-foreground/90">
                            + {slot.gap.count} h / sin clases (clic para expandir)
                          </span>
                        </button>
                      </React.Fragment>
                    );
                  }

                  return (
                    <React.Fragment key={`hora-${slot.hora}`}>
                      <div className="h-[72px] border-t border-border/40 pr-2 pt-0.5 text-right font-mono text-[11px] text-muted-foreground tabular-nums">
                        {`${String(slot.hora).padStart(2, "0")}:00`}
                      </div>
                      {diasSemana.map((d) => {
                        const esHoy = d.clave === hoy;
                        const esDomingo = d.etiqueta === "DOM";
                        const sinClases =
                          clasesSemana.filter((c) => claveDia(c.inicio) === d.clave).length === 0;

                        return (
                          <div
                            key={`${d.clave}-${slot.hora}`}
                            className={`h-[72px] border-t border-r last:border-r-0 border-border/40 ${
                              esHoy
                                ? "bg-primary/5"
                                : esDomingo || sinClases
                                  ? "bg-muted/30"
                                  : "bg-card"
                            }`}
                          />
                        );
                      })}
                    </React.Fragment>
                  );
                })}

                {/* Layer 2: Capa de clases absolutas y línea de ahora */}
                <div
                  className="absolute inset-y-0 left-[56px] right-0 pointer-events-none grid grid-cols-7"
                  style={{ height: `${totalAlturaGrid}px` }}
                >
                  {diasSemana.map((d) => {
                    const esHoy = d.clave === hoy;
                    const clasesDia = clasesSemana.filter((c) => claveDia(c.inicio) === d.clave);
                    const solapesMap = solapesSemanaPorDia.get(d.clave);

                    return (
                      <div key={`layer-${d.clave}`} className="relative h-full pointer-events-auto">
                        {/* Línea de "ahora": solo en columna de hoy */}
                        {esHoy && mostrarLineaAhora && (
                          <div
                            className="absolute left-0 right-0 z-20 pointer-events-none"
                            style={{ top: `${topAhora}px` }}
                          >
                            <div className="relative w-full h-0.5 bg-primary">
                              <div className="absolute -left-1 -top-[3px] h-2 w-2 rounded-full bg-primary" />
                            </div>
                          </div>
                        )}

                        {/* Bloques de clases del día */}
                        {clasesDia.map((c) => {
                          const { hora, minuto } = parseHoraMinutoLocal(c.inicio);
                          const topPx = calcularTop(hora, minuto);
                          const heightPx = ((c.duracion_minutos || 60) / 60) * 72;
                          const solape = solapesMap?.get(c.id);

                          return (
                            <ClaseBlock
                              key={c.id}
                              clase={c}
                              ocupados={ocupacion(c.id)}
                              activa={seleccionada?.id === c.id}
                              ahoraMs={ahoraMs}
                              solape={solape}
                              vista="semana"
                              top={topPx}
                              height={heightPx}
                              onSelect={(id) => {
                                setClaseId(id);
                                setDia(claveDia(c.inicio));
                                setSheetDetalleAbierto(true);
                              }}
                              onEdit={(clase) => abrirDialogoEditar(clase)}
                            />
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Leyenda informativa de acotamiento dinámico (GOZS-385) */}
            <div className="border-t border-border px-4 py-2.5 flex items-center justify-between text-xs text-neutral-soft-foreground">
              <span data-testid="agenda-rango-dinamico-leyenda">
                {textoLeyenda}
              </span>
            </div>
          </div>

          {/* Panel de detalle de la clase seleccionada en vista semanal (cuando el Sheet no está desplegado) */}
          {!sheetDetalleAbierto && seleccionada && (
            <div className="min-w-0 xl:sticky xl:top-20">
              {renderDetalleClase(
                seleccionada,
                anotados,
                claseIniciada,
                abrirAnotarAlumno,
                abrirDialogoCancelar,
                abrirDialogoEditar,
                handleReactivarClase,
                marcarAusente,
                accionEnCurso,
                quitarAnotadoCoach,
                {
                  feedbacksPorReserva,
                  notaDraft,
                  onNotaChange: setNotaDraft,
                  onGuardarNota: handleGuardarNota,
                  guardandoNota,
                }
              )}
            </div>
          )}
        </div>
      )}

      {/* VISTA DÍA (Sección 7: Grilla en 1 columna + panel de detalle) */}
      {vista === "dia" && (
        <div className="space-y-6">
          <div className="max-w-xl">
            <DaysStrip
              dias={diasSemana}
              seleccionado={dia}
              hoy={hoy}
              feriados={feriados}
              onSeleccionar={(c) => {
                setDia(c);
                setClaseId(null);
              }}
            />
          </div>

          {feriados[dia] && (
            <p
              className="max-w-xl rounded-xl border border-red-500/60 bg-red-500/10 px-4 py-2 text-sm font-semibold text-red-600 dark:text-red-400"
              data-testid="feriado-banner"
            >
              Feriado: {feriados[dia].nombre}. Sin clases por defecto; podés agregar una clase manual.
            </p>
          )}

          <div className="grid gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)]">
            {/* Grilla horaria en 1 columna */}
            <div className="rounded-2xl border border-border/80 bg-card overflow-hidden shadow-xs">
              <div className="grid grid-cols-[56px_1fr] border-b border-border/80 bg-muted/20">
                <div className="h-12 border-r border-border/40" aria-hidden="true" />
                <div className="h-12 p-2 flex items-center justify-between px-4">
                  <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    {diasSemana.find((d) => d.clave === dia)?.etiqueta} {dia}
                  </span>
                  <span className="text-xs text-muted-foreground font-semibold">
                    {delDia.length} clases
                  </span>
                </div>
              </div>

              <div className="relative overflow-x-auto">
                <div className="grid grid-cols-[56px_1fr] relative select-none">
                  {slots.map((slot) => {
                    if (slot.tipo === "gap") {
                      return (
                        <React.Fragment key={`dia-gap-${slot.gap.inicio}`}>
                          <div className="h-[36px] border-t border-border/40 pr-1 flex flex-col justify-center text-right">
                            <button
                              type="button"
                              onClick={() => toggleGap(slot.gap.inicio)}
                              className="text-[10px] font-mono font-bold text-muted-foreground hover:text-foreground leading-tight"
                              title="Clic para expandir horario"
                            >
                              +{slot.gap.count}h
                              <span className="block text-[8px] font-sans font-normal opacity-75">
                                sin clases
                              </span>
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => toggleGap(slot.gap.inicio)}
                            className="h-[36px] border-t border-b border-dashed border-border bg-[repeating-linear-gradient(135deg,hsl(var(--muted))_0_6px,hsl(var(--card))_6px_12px)] flex items-center justify-center text-xs text-muted-foreground hover:bg-muted/40 transition-colors"
                            title="Clic para ver horario completo"
                          >
                            <span className="font-mono text-[11px] font-semibold tracking-tight text-muted-foreground/90">
                              + {slot.gap.count} h / sin clases (clic para expandir)
                            </span>
                          </button>
                        </React.Fragment>
                      );
                    }

                    return (
                      <React.Fragment key={`dia-hora-${slot.hora}`}>
                        <div className="h-[72px] border-t border-border/40 pr-2 pt-0.5 text-right font-mono text-[11px] text-muted-foreground tabular-nums">
                          {`${String(slot.hora).padStart(2, "0")}:00`}
                        </div>
                        <div
                          className={`h-[72px] border-t border-l border-border/40 ${
                            dia === hoy ? "bg-primary/5" : "bg-card"
                          }`}
                        />
                      </React.Fragment>
                    );
                  })}

                  {/* Layer 2: Capa de clases absolutas en 1 columna */}
                  <div
                    className="absolute inset-y-0 left-[56px] right-0 pointer-events-none"
                    style={{ height: `${totalAlturaGrid}px` }}
                  >
                    <div className="relative h-full pointer-events-auto">
                      {dia === hoy && mostrarLineaAhora && (
                        <div
                          className="absolute left-0 right-0 z-20 pointer-events-none"
                          style={{ top: `${topAhora}px` }}
                        >
                          <div className="relative w-full h-0.5 bg-primary">
                            <div className="absolute -left-1 -top-[3px] h-2 w-2 rounded-full bg-primary" />
                          </div>
                        </div>
                      )}

                      {delDia.map((c) => {
                        const { hora, minuto } = parseHoraMinutoLocal(c.inicio);
                        const topPx = calcularTop(hora, minuto);
                        const heightPx = ((c.duracion_minutos || 60) / 60) * 72;
                        const solape = solapesDia.get(c.id);

                        return (
                          <ClaseBlock
                            key={c.id}
                            clase={c}
                            ocupados={ocupacion(c.id)}
                            activa={seleccionada?.id === c.id}
                            ahoraMs={ahoraMs}
                            solape={solape}
                            vista="dia"
                            top={topPx}
                            height={heightPx}
                            onSelect={(id) => {
                              setClaseId(id);
                              setSheetDetalleAbierto(true);
                            }}
                            onEdit={(clase) => abrirDialogoEditar(clase)}
                          />
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {/* Leyenda informativa de acotamiento dinámico (GOZS-385) */}
              <div className="border-t border-border px-4 py-2.5 flex items-center justify-between text-xs text-neutral-soft-foreground">
                <span data-testid="agenda-dia-rango-dinamico-leyenda">
                  {textoLeyenda}
                </span>
              </div>
            </div>

            {/* Panel de detalle/gestión existente a la derecha */}
            {!sheetDetalleAbierto && seleccionada ? (
              renderDetalleClase(
                seleccionada,
                anotados,
                claseIniciada,
                abrirAnotarAlumno,
                abrirDialogoCancelar,
                abrirDialogoEditar,
                handleReactivarClase,
                marcarAusente,
                accionEnCurso,
                quitarAnotadoCoach,
                {
                  feedbacksPorReserva,
                  notaDraft,
                  onNotaChange: setNotaDraft,
                  onGuardarNota: handleGuardarNota,
                  guardandoNota,
                }
              )
            ) : !seleccionada ? (
              <div className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground flex flex-col items-center justify-center space-y-3">
                <p>No hay clases programadas para este día.</p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setCrearFecha(dia);
                    setCrearDuracion(60);
                    setCrearSinLimite(true);
                    setCrearCapacidad(null);
                    setCrearRecurrencia("UNICA");
                    setCrearDiasSemana([diaIsoDeFecha(dia)]);
                    setCrearFinModo("semanas");
                    setCrearSemanas(4);
                    setCrearFechaFin("");
                    setCrearErrorLocal(null);
                    createDialogRef.current?.showModal();
                  }}
                >
                  + Crear clase el {dia}
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* DIÁLOGO: CREAR NUEVA CLASE */}
      <dialog
        ref={createDialogRef}
        className="m-auto w-[min(92vw,30rem)] max-h-[90vh] overflow-y-auto rounded-2xl border border-border bg-card p-6 text-foreground backdrop:bg-black/60"
        aria-labelledby="crear-clase-titulo"
        data-testid="create-class-dialog"
      >
        <form onSubmit={handleCrearClase} className="space-y-4">
          <h2 id="crear-clase-titulo" className="text-lg font-black">
            Crear nueva clase
          </h2>

          {crearErrorLocal && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs font-medium text-rose-700 dark:text-rose-300"
              data-testid="create-class-error"
            >
              {crearErrorLocal}
            </div>
          )}

          <div className="space-y-1">
            <label htmlFor="crear-actividad" className="text-xs font-bold text-muted-foreground">
              Actividad
            </label>
            <select
              id="crear-actividad"
              value={crearActividad}
              onChange={(e) => setCrearActividad(e.target.value as ActividadClase)}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm font-semibold"
              data-testid="create-class-activity"
            >
              <option value="FUNCIONAL">Funcional</option>
              <option value="BOXEO">Boxeo</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="crear-fecha" className="text-xs font-bold text-muted-foreground">
                {crearRecurrencia === "SEMANAL" ? "Fecha de inicio" : "Fecha"}
              </label>
              <input
                id="crear-fecha"
                type="date"
                value={crearFecha}
                onChange={(e) => {
                  const val = e.target.value;
                  setCrearFecha(val);
                  if (crearRecurrencia === "SEMANAL" && crearDiasSemana.length === 0) {
                    setCrearDiasSemana([diaIsoDeFecha(val)]);
                  }
                }}
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm font-semibold"
                data-testid="create-class-date"
                required
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="crear-hora" className="text-xs font-bold text-muted-foreground">
                Hora de inicio
              </label>
              <input
                id="crear-hora"
                type="time"
                value={crearHora}
                onChange={(e) => setCrearHora(e.target.value)}
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm font-semibold"
                data-testid="create-class-time"
                required
              />
            </div>
          </div>

          {/* Repetición estilo Google Calendar */}
          <div className="space-y-2 rounded-xl border border-border/80 bg-muted/20 p-3">
            <label htmlFor="crear-recurrencia" className="block text-xs font-bold text-muted-foreground">
              Repetición
            </label>
            <select
              id="crear-recurrencia"
              value={crearRecurrencia}
              onChange={(e) => {
                const next = e.target.value as "UNICA" | "SEMANAL";
                setCrearRecurrencia(next);
                if (next === "SEMANAL" && crearDiasSemana.length === 0) {
                  setCrearDiasSemana([diaIsoDeFecha(crearFecha)]);
                }
              }}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm font-semibold"
              data-testid="create-class-recurrence"
            >
              <option value="UNICA">No se repite (única)</option>
              <option value="SEMANAL">Semanalmente</option>
            </select>

            {crearRecurrencia === "SEMANAL" && (
              <div className="space-y-3 pt-1" data-testid="create-recurrence-options">
                <div className="space-y-1.5">
                  <span className="block text-xs font-semibold text-muted-foreground">
                    Se repite los días
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {DIAS_RECURRENCIA.map((d) => {
                      const activo = crearDiasSemana.includes(d.iso);
                      return (
                        <button
                          key={d.iso}
                          type="button"
                          aria-pressed={activo}
                          onClick={() => {
                            setCrearDiasSemana((prev) => {
                              if (prev.includes(d.iso)) {
                                return prev.length > 1 ? prev.filter((x) => x !== d.iso) : prev;
                              }
                              return [...prev, d.iso].sort((a, b) => a - b);
                            });
                          }}
                          data-testid={`create-recurrence-day-${d.iso}`}
                          className={`min-h-9 min-w-9 rounded-lg border px-2 text-xs font-bold transition-colors cursor-pointer ${
                            activo
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border bg-background text-muted-foreground hover:bg-muted"
                          }`}
                        >
                          {d.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 items-end">
                  <div className="space-y-1">
                    <label htmlFor="crear-fin-modo" className="text-xs font-semibold text-muted-foreground">
                      Finaliza
                    </label>
                    <select
                      id="crear-fin-modo"
                      value={crearFinModo}
                      onChange={(e) => setCrearFinModo(e.target.value as "semanas" | "fecha")}
                      className="w-full rounded-xl border border-border bg-background px-2.5 py-2 text-xs font-semibold"
                      data-testid="create-recurrence-end-mode"
                    >
                      <option value="semanas">Cantidad de semanas</option>
                      <option value="fecha">En fecha</option>
                    </select>
                  </div>

                  {crearFinModo === "semanas" ? (
                    <div className="space-y-1">
                      <label htmlFor="crear-semanas" className="text-xs font-semibold text-muted-foreground">
                        Semanas (máx. 12)
                      </label>
                      <input
                        id="crear-semanas"
                        type="number"
                        min={1}
                        max={12}
                        value={crearSemanas}
                        onChange={(e) =>
                          setCrearSemanas(Math.max(1, Math.min(12, Number(e.target.value) || 1)))
                        }
                        className="w-full rounded-xl border border-border bg-background px-3 py-1.5 text-sm font-semibold"
                        data-testid="create-recurrence-weeks"
                        required
                      />
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <label htmlFor="crear-fecha-fin" className="text-xs font-semibold text-muted-foreground">
                        Fecha de fin
                      </label>
                      <input
                        id="crear-fecha-fin"
                        type="date"
                        min={crearFecha}
                        value={crearFechaFin}
                        onChange={(e) => setCrearFechaFin(e.target.value)}
                        className="w-full rounded-xl border border-border bg-background px-2.5 py-1.5 text-xs font-semibold"
                        data-testid="create-recurrence-end-date"
                        required
                      />
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="space-y-1">
            <label htmlFor="crear-duracion" className="text-xs font-bold text-muted-foreground">
              Duración
            </label>
            <select
              id="crear-duracion"
              value={crearDuracion}
              onChange={(e) => setCrearDuracion(Number(e.target.value))}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm font-semibold"
              data-testid="create-class-duration"
            >
              <option value={45}>45 minutos</option>
              <option value={60}>60 minutos (estándar)</option>
              <option value={90}>90 minutos</option>
            </select>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="crear-capacidad" className="text-xs font-bold text-muted-foreground">
                Cupo flexible
              </label>
              <label className="flex items-center gap-1.5 text-xs font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={crearSinLimite}
                  onChange={(e) => {
                    const sinLimite = e.target.checked;
                    setCrearSinLimite(sinLimite);
                    if (!sinLimite && !crearCapacidad) {
                      setCrearCapacidad(6);
                    }
                  }}
                  className="rounded"
                  data-testid="create-class-unlimited-checkbox"
                />
                Sin límite
              </label>
            </div>
            {!crearSinLimite && (
              <input
                id="crear-capacidad"
                type="number"
                min="1"
                max="50"
                value={crearCapacidad ?? 6}
                onChange={(e) => setCrearCapacidad(Number(e.target.value))}
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm font-semibold"
                data-testid="create-class-capacity"
                required
              />
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => createDialogRef.current?.close()}
            >
              Cancelar
            </Button>
            <Button type="submit" disabled={creandoClase} data-testid="create-class-submit">
              {creandoClase
                ? "Guardando..."
                : crearRecurrencia === "SEMANAL"
                  ? "Crear clases"
                  : "Guardar clase"}
            </Button>
          </div>
        </form>
      </dialog>

      {/* DIÁLOGO: ANOTAR ALUMNO */}
      <dialog
        ref={enrollDialogRef}
        className="m-auto w-[min(92vw,28rem)] max-h-[90vh] overflow-y-auto rounded-2xl border border-border bg-card p-6 text-foreground backdrop:bg-black/60"
        aria-labelledby="anotar-alumno-titulo"
        data-testid="enroll-student-dialog"
      >
        <div className="space-y-4">
          <h2 id="anotar-alumno-titulo" className="text-lg font-black">
            Anotar alumno en la clase
          </h2>

          <div className="space-y-1">
            <label htmlFor="seleccionar-alumno" className="text-xs font-bold text-muted-foreground">
              Seleccionar alumno
            </label>
            <select
              id="seleccionar-alumno"
              value={alumnoSeleccionado}
              onChange={(e) => {
                const nuevoId = e.target.value;
                setAlumnoSeleccionado(nuevoId);
                if (studioLiveDatabase) {
                  setAdvertenciaAnotacion(null);
                  setRequiereConfirmacion(false);
                  return;
                }
                const alumno = listaAlumnos.find((a) => a.id === nuevoId);
                const isLiveAgenda = Boolean(isLiveModeProp) || studioLiveDatabase;
                const contratacion = isLiveAgenda
                  ? undefined
                  : useCoachStudioStore.getState().contrataciones.find((c) => c.alumno_id === nuevoId);
                if (!isLiveAgenda && alumno && (!contratacion || contratacion.estado === "VENCIDA")) {
                  setAdvertenciaAnotacion(
                    `${alumno.nombre_completo} no tiene una suscripción vigente (Estado: ${contratacion ? contratacion.estado : "SIN_SUSCRIPCION"}). Podés forzar la anotación con confirmación.`
                  );
                  setRequiereConfirmacion(true);
                } else {
                  setAdvertenciaAnotacion(null);
                  setRequiereConfirmacion(false);
                }
              }}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm font-semibold"
              data-testid="enroll-student-select"
            >
              {listaAlumnos.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.nombre_completo}
                </option>
              ))}
            </select>
          </div>

          {advertenciaAnotacion && (
            <div
              className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300 space-y-1"
              data-testid="enroll-warning-banner"
            >
              <p className="font-bold">Advertencia de suscripción / cupo:</p>
              <p>{advertenciaAnotacion}</p>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => enrollDialogRef.current?.close()}
            >
              Cancelar
            </Button>
            {requiereConfirmacion ? (
              <Button
                type="button"
                variant="destructive"
                onClick={() => void handleVerificarAnotar(true)}
                data-testid="confirm-enroll-student-btn"
              >
                Forzar anotación
              </Button>
            ) : (
              <Button
                type="button"
                onClick={() => void handleVerificarAnotar(false)}
                data-testid="confirm-enroll-student-btn"
              >
                Confirmar
              </Button>
            )}
          </div>
        </div>
      </dialog>

      {/* SHEET LATERAL: DETALLE DE CLASE (GOZS-399) */}
      <Sheet open={sheetDetalleAbierto} onOpenChange={setSheetDetalleAbierto}>
        <SheetContent
          side="right"
          className="w-full sm:max-w-lg overflow-y-auto"
          data-testid="class-detail-sheet"
          aria-labelledby="sheet-detalle-clase-titulo"
        >
          {seleccionada && (
            <div className="space-y-4">
              <SheetHeader className="pb-2 border-b border-border/60">
                <SheetTitle id="sheet-detalle-clase-titulo" className="text-lg font-black text-foreground">
                  Detalle de sesión · {NOMBRE_ACTIVIDAD[seleccionada.actividad]} ({horaLocal(seleccionada.inicio)})
                </SheetTitle>
                <SheetDescription className="text-xs text-muted-foreground">
                  Entrenador a cargo:{" "}
                  {(profesoresPorClase[seleccionada.id]?.length ?? 0) > 0
                    ? (profesoresPorClase[seleccionada.id] ?? [])
                        .map((p) => p.nombre_completo || "Entrenador asignado")
                        .join(", ")
                    : "Sin asignar"}{" "}
                  · {seleccionada.duracion_minutos} min · {claveDia(seleccionada.inicio)}
                </SheetDescription>
              </SheetHeader>
              {renderDetalleClase(
                seleccionada,
                anotados,
                claseIniciada,
                abrirAnotarAlumno,
                abrirDialogoCancelar,
                abrirDialogoEditar,
                handleReactivarClase,
                marcarAusente,
                accionEnCurso,
                quitarAnotadoCoach,
                {
                  feedbacksPorReserva,
                  notaDraft,
                  onNotaChange: setNotaDraft,
                  onGuardarNota: handleGuardarNota,
                  guardandoNota,
                  isLiveMode: isLiveModeProp || studioLiveDatabase,
                  entrenadorNombre: (profesoresPorClase[seleccionada.id]?.length ?? 0) > 0
                    ? (profesoresPorClase[seleccionada.id] ?? [])
                        .map((p) => p.nombre_completo || "Entrenador asignado")
                        .join(", ")
                    : "Sin asignar",
                }
              )}
              {seleccionada.estado === "CANCELADA" &&
                (() => {
                  const alumnosAfectados =
                    cancelacionResultado?.claseId === seleccionada.id
                      ? cancelacionResultado.alumnos
                      : Array.from(
                          new Map(
                            anotados
                              .filter((r) => r.estado === "ANULADO")
                              .map((r) => {
                                const perfil =
                                  studioAlumnos.find((a) => a.id === r.alumno_id) ||
                                  listaAlumnos.find((a) => a.id === r.alumno_id);
                                return [
                                  r.alumno_id,
                                  {
                                    id: r.alumno_id,
                                    nombre: r.alumno_nombre || perfil?.nombre_completo || "Atleta",
                                    telefono: perfil?.telefono ?? null,
                                  },
                                ] as const;
                              }),
                          ).values(),
                        );
                  if (alumnosAfectados.length === 0) return null;
                  const mensajeAviso =
                    cancelacionResultado?.claseId === seleccionada.id
                      ? cancelacionResultado.mensajeAviso
                      : buildCancelacionAvisoTexto({
                          actividad: seleccionada.actividad,
                          inicio: seleccionada.inicio,
                          motivo: seleccionada.motivo_cancelacion,
                        });
                  const handleCopiarAviso = () => {
                    if (typeof navigator !== "undefined" && navigator.clipboard) {
                      void navigator.clipboard.writeText(mensajeAviso);
                    }
                    setAvisoCopiado(true);
                    setTimeout(() => setAvisoCopiado(false), 2000);
                  };

                  return (
                    <div
                      className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-3"
                      data-testid="cancel-whatsapp-panel"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="m-0 text-sm font-bold text-foreground">
                            Avisar por WhatsApp ($0/mes)
                          </h3>
                          <p className="m-0 text-xs text-muted-foreground">
                            {alumnosAfectados.length}{" "}
                            {alumnosAfectados.length === 1
                              ? "alumno afectado"
                              : "alumnos afectados"}{" "}
                            · enviá el aviso individual o copialo.
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={handleCopiarAviso}
                          data-testid="copy-cancel-notice-btn"
                          className="min-h-9 shrink-0 text-xs font-semibold"
                        >
                          {avisoCopiado ? "¡Aviso copiado!" : "Copiar aviso"}
                        </Button>
                      </div>

                      <p
                        className="rounded-lg border border-border bg-background/80 p-2.5 text-xs text-muted-foreground"
                        data-testid="cancel-notice-preview"
                      >
                        {mensajeAviso}
                      </p>

                      <ul className="divide-y divide-border/60" aria-label="Alumnos afectados por cancelación">
                        {alumnosAfectados.map((al) => {
                          const waUrl = buildWhatsAppCancelacionUrl({
                            telefono: al.telefono,
                            mensaje: mensajeAviso,
                          });
                          return (
                            <li
                              key={al.id}
                              className="flex items-center justify-between gap-2 py-2"
                              data-testid={`cancel-affected-row-${al.id}`}
                            >
                              <div className="min-w-0">
                                <span className="block truncate text-xs font-semibold text-foreground">
                                  {al.nombre}
                                </span>
                                <span className="block text-[11px] text-muted-foreground">
                                  {al.telefono || "Sin teléfono (abrir WhatsApp para elegir contacto)"}
                                </span>
                              </div>
                              <a
                                href={waUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                data-testid={`whatsapp-cancel-btn-${al.id}`}
                                className="inline-flex min-h-9 shrink-0 items-center justify-center rounded-lg bg-emerald-600 px-3 text-xs font-bold text-white transition-colors hover:bg-emerald-700"
                              >
                                WhatsApp
                              </a>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  );
                })()}
            </div>
          )}
        </SheetContent>
      </Sheet>

      {/* DIÁLOGO MODAL ACCESIBLE: CANCELAR CLASE (GOZS-399) */}
      <Dialog open={cancelDialogAbierto} onOpenChange={setCancelDialogAbierto}>
        <DialogContent
          forceMount
          ref={cancelDialogRef}
          className="w-[min(92vw,28rem)]"
          aria-labelledby="cancelar-clase-titulo"
          data-testid="cancel-class-dialog"
        >
          <div className="space-y-4">
            <DialogHeader>
              <DialogTitle id="cancelar-clase-titulo" className="text-lg font-black">
                {inscriptosClase.length === 0 ? "Eliminar clase" : "Cancelar clase"}
              </DialogTitle>
              <DialogDescription className="text-sm text-muted-foreground">
                {inscriptosClase.length === 0
                  ? "Esta clase no tiene alumnos inscriptos. Se eliminará de la agenda sin enviar mensajes."
                  : "Al cancelar, se anularán las reservas de todos los alumnos anotados y se les notificará por chat."}
              </DialogDescription>
            </DialogHeader>

            {inscriptosClase.length > 0 && (
              <div
                className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs font-semibold text-amber-800 dark:text-amber-300"
                data-testid="cancel-affected-athletes-warning"
                role="alert"
              >
                Atención: {inscriptosClase.length}{" "}
                {inscriptosClase.length === 1
                  ? "atleta inscripto se verá afectado"
                  : "atletas inscriptos se verán afectados"}{" "}
                y recibirán aviso de cancelación.
              </div>
            )}

            <div className="space-y-1">
              <label htmlFor="motivo-cancelacion" className="text-xs font-bold text-muted-foreground">
                {inscriptosClase.length === 0
                  ? "Motivo o nota (opcional)"
                  : `Motivo de la cancelación (mínimo ${MOTIVO_MINIMO} caracteres)`}
              </label>
              <textarea
                id="motivo-cancelacion"
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                minLength={MOTIVO_MINIMO}
                rows={3}
                className="w-full rounded-xl border border-border bg-background p-3 text-sm focus:border-primary focus:outline-hidden"
                placeholder={
                  inscriptosClase.length === 0
                    ? "Opcional: motivo o nota..."
                    : "Ej.: Feriado nacional, indisposición del coach..."
                }
                data-testid="cancel-class-reason"
              />
            </div>

            {inscriptosClase.length > 0 && (
              <label
                htmlFor="pushear-aviso-inicio"
                className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/30 p-3 text-xs cursor-pointer"
                data-testid="cancel-push-home-label"
              >
                <input
                  id="pushear-aviso-inicio"
                  type="checkbox"
                  checked={pushearAvisoInicio}
                  onChange={(e) => setPushearAvisoInicio(e.target.checked)}
                  className="mt-0.5 size-4 rounded border-input accent-primary cursor-pointer"
                  data-testid="cancel-push-home-checkbox"
                />
                <span className="space-y-0.5">
                  <span className="block font-semibold text-foreground">
                    Pushear aviso al inicio de la app
                  </span>
                  <span className="block text-muted-foreground">
                    Muestra la tarjeta de aviso destacada apenas el alumno abra GOZSter.
                  </span>
                </span>
              </label>
            )}

            <DialogFooter className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setCancelDialogAbierto(false);
                  cancelDialogRef.current?.close();
                }}
              >
                Volver
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={inscriptosClase.length > 0 && motivo.trim().length < MOTIVO_MINIMO}
                onClick={() => void confirmarCancelacion()}
                data-testid="confirm-cancel-class-btn"
              >
                {inscriptosClase.length === 0 ? "Confirmar eliminación" : "Confirmar cancelación"}
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      {/* DIÁLOGO MODAL ACCESIBLE: EDITAR CLASE (GOZS-419 / GOZS-638) */}
      <Dialog open={editDialogAbierto} onOpenChange={setEditDialogAbierto}>
        <DialogContent
          forceMount
          className="w-[min(92vw,28rem)] max-h-[90vh] overflow-y-auto p-6 bg-card border border-border rounded-2xl text-foreground"
          data-testid="edit-class-dialog"
          aria-labelledby="editar-clase-titulo"
          aria-describedby="editar-clase-descripcion"
        >
          <form onSubmit={handleGuardarEdicion} className="space-y-4">
            <DialogHeader>
              <DialogTitle id="editar-clase-titulo" className="text-lg font-black">
                Editar clase
              </DialogTitle>
              <DialogDescription id="editar-clase-descripcion" className="text-sm text-muted-foreground">
                Modificá la actividad, fecha, horario, duración y cupo de la clase.
              </DialogDescription>
            </DialogHeader>

            {editarErrorLocal && (
              <div
                role="alert"
                className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs font-medium text-rose-700 dark:text-rose-300"
                data-testid="edit-class-error"
              >
                {editarErrorLocal}
              </div>
            )}

            <div className="space-y-1">
              <label htmlFor="edit-actividad" className="text-xs font-bold text-muted-foreground">
                Actividad
              </label>
              <select
                id="edit-actividad"
                value={editActividad}
                onChange={(e) => setEditActividad(e.target.value as ActividadClase)}
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm font-semibold"
                data-testid="edit-class-activity"
              >
                <option value="FUNCIONAL">Funcional</option>
                <option value="BOXEO">Boxeo</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="edit-fecha" className="text-xs font-bold text-muted-foreground">
                  Fecha
                </label>
                <input
                  id="edit-fecha"
                  type="date"
                  value={editFecha}
                  onChange={(e) => setEditFecha(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm font-semibold"
                  data-testid="edit-class-date"
                  required
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="edit-hora" className="text-xs font-bold text-muted-foreground">
                  Hora de inicio
                </label>
                <input
                  id="edit-hora"
                  type="time"
                  value={editHora}
                  onChange={(e) => setEditHora(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm font-semibold"
                  data-testid="edit-class-time"
                  required
                />
              </div>
            </div>

            <div className="space-y-1">
              <label htmlFor="edit-duracion" className="text-xs font-bold text-muted-foreground">
                Duración
              </label>
              <select
                id="edit-duracion"
                value={editDuracion}
                onChange={(e) => setEditDuracion(Number(e.target.value))}
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm font-semibold"
                data-testid="edit-class-duration"
              >
                <option value={45}>45 minutos</option>
                <option value={60}>60 minutos (estándar)</option>
                <option value={90}>90 minutos</option>
              </select>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label htmlFor="edit-capacidad" className="text-xs font-bold text-muted-foreground">
                  Cupo flexible
                </label>
                <label className="flex items-center gap-1.5 text-xs font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editSinLimite}
                    onChange={(e) => {
                      const sinLimite = e.target.checked;
                      setEditSinLimite(sinLimite);
                      if (!sinLimite && !editCapacidad) {
                        setEditCapacidad(6);
                      }
                    }}
                    className="rounded"
                    data-testid="edit-class-unlimited-checkbox"
                  />
                  Sin límite
                </label>
              </div>
              {!editSinLimite && (
                <input
                  id="edit-capacidad"
                  type="number"
                  min="1"
                  max="50"
                  value={editCapacidad ?? 6}
                  onChange={(e) => setEditCapacidad(Number(e.target.value))}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm font-semibold"
                  data-testid="edit-class-capacity"
                  required
                />
              )}
            </div>

            <DialogFooter className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditDialogAbierto(false)}
                data-testid="edit-class-cancel-btn"
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={guardandoEdicion} data-testid="edit-class-submit">
                {guardandoEdicion ? "Guardando..." : "Listo · Guardar cambios"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}

interface DetalleClaseExtras {
  feedbacksPorReserva?: Record<string, SensacionClase>;
  notaDraft?: string;
  onNotaChange?: (val: string) => void;
  onGuardarNota?: () => void;
  guardandoNota?: boolean;
  entrenadorNombre?: string;
  isLiveMode?: boolean;
}

// Subcomponente: Panel de detalle y gestión de clase seleccionada
function renderDetalleClase(
  seleccionada: Clase,
  anotados: ReturnType<typeof useClasesStore.getState>["agendaReservas"],
  claseIniciada: boolean,
  abrirAnotarAlumno: () => void,
  abrirDialogoCancelar: () => void,
  abrirDialogoEditar?: (clase: Clase) => void,
  onReactivarClase?: (claseId: string) => Promise<void>,
  marcarAusente?: (reservaId: string) => Promise<void | boolean>,
  accionEnCurso?: string | null,
  quitarAnotadoCoach?: (reservaId: string) => Promise<void | boolean>,
  extras?: DetalleClaseExtras,
) {
  const ocupadosCount = anotados.filter((r) => ocupaCupo(r)).length;
  const capacidad = seleccionada.capacidad;
  const cupoLleno = capacidad !== null && ocupadosCount >= capacidad;
  const disponibles = capacidad !== null ? Math.max(0, capacidad - ocupadosCount) : null;
  const porcentajeOcupacion =
    capacidad !== null && capacidad > 0
      ? Math.min(100, Math.round((ocupadosCount / capacidad) * 100))
      : 0;

  const finMs = new Date(seleccionada.inicio).getTime() + (seleccionada.duracion_minutos || 60) * 60_000;
  const enCurso = claseIniciada && Date.now() < finMs && seleccionada.estado === "PROGRAMADA";
  const feedbacksMap = extras?.feedbacksPorReserva ?? {};
  const resumenSensaciones = resumirSensacionesClase(anotados, feedbacksMap);
  const notaActual = seleccionada.nota ?? "";
  const notaDraft = extras?.notaDraft ?? notaActual;
  const notaModificada = notaDraft.trim() !== notaActual.trim();

  return (
    <div
      className="rounded-xl border border-border bg-card p-4 space-y-4"
      data-testid="class-detail"
    >
      {/* Encabezado (objetivo Agenda.html): "Funcional · 18:00", fecha, duración y cupo */}
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="m-0 text-lg font-semibold text-foreground">
            {NOMBRE_ACTIVIDAD[seleccionada.actividad]} · {horaLocal(seleccionada.inicio)}
          </h2>
          {enCurso && (
            <span className="rounded-full border border-border px-2 py-0.5 text-xs font-medium text-foreground">Ahora</span>
          )}
          {cupoLleno && (
            <Badge variant="warning" data-testid="class-full-badge">
              Cupo lleno
            </Badge>
          )}
        </div>
        <p className="m-0 text-[13px] text-neutral-soft-foreground">
          {new Date(seleccionada.inicio).toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "long" })} · {seleccionada.duracion_minutos} min ·{" "}
          {capacidad !== null ? `${ocupadosCount} de ${capacidad} cupos` : "cupo libre"}
        </p>
        <p className="m-0 text-[13px] text-neutral-soft-foreground" data-testid="class-detail-coach">
          Entrenador a cargo: {extras?.entrenadorNombre ?? "Sin asignar"}
        </p>
      </div>

      {seleccionada.estado === "PROGRAMADA" && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="default"
            size="sm"
            onClick={abrirAnotarAlumno}
            disabled={cupoLleno}
            title={cupoLleno ? "Cupo lleno: no se admiten nuevas inscripciones" : undefined}
            data-testid="enroll-student-dialog-btn"
            className="h-9 px-3.5 text-sm font-medium"
          >
            Anotar alumno
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => abrirDialogoEditar?.(seleccionada)}
            data-testid="edit-class-dialog-btn"
            className="h-9 px-3.5 text-sm font-medium"
          >
            Editar clase
          </Button>
          <Link href={`/studio/ranking-funcional?claseId=${seleccionada.id}`}>
            <Button variant="outline" size="sm" data-testid="class-ranking-btn" className="h-9 px-3.5 text-sm font-medium">
              Cargar récords
            </Button>
          </Link>
        </div>
      )}

      {/* Barra de cupos ocupados vs disponibles (GOZS-399) */}
      <div
        className={capacidad !== null ? "space-y-2" : "sr-only"}
        data-testid="class-capacity-bar"
      >
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-foreground">
            Ocupación:{" "}
            {capacidad !== null
              ? `${ocupadosCount} / ${capacidad} cupos ocupados`
              : `${ocupadosCount} inscriptos`}
          </span>
          <span className="font-semibold text-muted-foreground">
            {capacidad !== null
              ? cupoLleno
                ? "0 disponibles · Cupo lleno"
                : `${disponibles} disponibles`
              : "Sin límite de cupo"}
          </span>
        </div>
        {capacidad !== null && (
          <div
            className="h-2 w-full rounded-full bg-secondary overflow-hidden"
            role="progressbar"
            aria-valuenow={ocupadosCount}
            aria-valuemin={0}
            aria-valuemax={capacidad}
            aria-label="Cupos ocupados de la clase"
          >
            <div
              className={`h-full rounded-full transition-all ${
                cupoLleno ? "bg-amber-500" : "bg-primary"
              }`}
              style={{ width: `${porcentajeOcupacion}%` }}
            />
          </div>
        )}
      </div>

      {seleccionada.estado === "CANCELADA" && (
        <div className="space-y-2.5">
          <p
            className="rounded-xl bg-secondary/60 p-3 text-sm text-rose-600 dark:text-rose-400 font-semibold"
            data-testid="class-canceled-banner"
          >
            Clase cancelada
            {seleccionada.motivo_cancelacion ? `: ${seleccionada.motivo_cancelacion}` : "."}
          </p>
          <Button
            type="button"
            variant="default"
            size="sm"
            onClick={() => void onReactivarClase?.(seleccionada.id)}
            data-testid="reactivate-class-btn"
            className="h-9 px-3.5 text-sm font-medium"
          >
            Des-cancelar clase
          </Button>
        </div>
      )}

      {/* Nota opcional del coach para los alumnos */}
      {seleccionada.estado === "PROGRAMADA" && (
        <div className="space-y-2 rounded-lg border border-border/80 bg-secondary/20 p-3" data-testid="class-detail-note-section">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor={`clase-nota-${seleccionada.id}`} className="text-xs font-semibold text-foreground">
              Nota para los alumnos (opcional)
            </label>
            <span className="text-[11px] text-muted-foreground">
              {notaDraft.length}/{MAX_LARGO_NOTA_CLASE}
            </span>
          </div>
          <textarea
            id={`clase-nota-${seleccionada.id}`}
            rows={2}
            maxLength={MAX_LARGO_NOTA_CLASE}
            value={notaDraft}
            onChange={(e) => extras?.onNotaChange?.(e.target.value)}
            placeholder="Ej: Hoy trabajamos circuito de piernas"
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            data-testid="class-note-input"
          />
          <div className="flex justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={extras?.guardandoNota || !notaModificada}
              onClick={() => extras?.onGuardarNota?.()}
              data-testid="save-class-note-btn"
              className="h-8 px-3 text-xs font-medium"
            >
              {extras?.guardandoNota ? "Guardando..." : "Guardar nota"}
            </Button>
          </div>
        </div>
      )}

      {/* Listado de Anotados */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="m-0 text-[13px] font-semibold">
            Anotados ({anotados.length}
            {seleccionada.capacidad ? ` / ${seleccionada.capacidad}` : ""})
          </h3>
          {anotados.length > 0 && (
            <span className="text-xs text-muted-foreground">
              {anotados.filter((r) => r.estado === "ANOTADO").length} presentes
            </span>
          )}
        </div>

        {resumenSensaciones.total > 0 && (
          <div
            className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border/80 bg-secondary/30 px-3 py-2"
            data-testid="class-feedback-summary"
          >
            <span className="text-xs font-medium text-foreground mr-1">
              Sensaciones ({resumenSensaciones.total}):
            </span>
            {SENSACIONES_CLASE.filter((s) => resumenSensaciones.conteo[s.valor] > 0).map((s) => (
              <span
                key={s.valor}
                className="rounded-full border border-border bg-background px-2 py-0.5 text-[11px] font-medium text-foreground"
                data-testid={`class-feedback-count-${s.valor}`}
              >
                {s.etiqueta}: {resumenSensaciones.conteo[s.valor]}
              </span>
            ))}
          </div>
        )}

        {anotados.length === 0 ? (
          <p className="m-0 rounded-lg border border-dashed border-border p-4 text-center text-[13px] text-neutral-soft-foreground">
            Nadie anotado todavía. Compartí el link de reserva o anotá a alguien.
          </p>
        ) : (
          <ul className="divide-y divide-border/60" aria-label="Anotados">
            {anotados.map((r) => {
              const sensacionAlumno =
                r.estado === "ANOTADO" ? feedbacksMap[r.id] : undefined;
              return (
              <li
                key={r.id}
                className="flex items-center justify-between gap-3 py-2.5"
                data-testid="student-row"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-semibold">{r.alumno_nombre}</span>
                    {sensacionAlumno && (
                      <span
                        className="rounded-full border border-border bg-secondary/40 px-2 py-0.5 text-[11px] font-medium text-foreground"
                        data-testid="student-feedback-badge"
                      >
                        {ETIQUETA_SENSACION[sensacionAlumno]}
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-muted-foreground block">{r.estado}</span>
                </div>

                <div className="flex items-center gap-2">
                  {r.estado === "ANOTADO" ? (
                    <div
                      className="flex rounded-xl border border-border/80 p-0.5"
                      role="group"
                      aria-label={`Asistencia de ${r.alumno_nombre}`}
                    >
                      <span className="flex min-h-11 items-center rounded-lg bg-emerald-600 px-3 text-xs font-bold text-white">
                        Presente
                      </span>
                      <button
                        type="button"
                        disabled={
                          accionEnCurso === r.id ||
                          !claseIniciada
                        }
                        title={
                          !claseIniciada
                            ? "Disponible solo después del inicio de la clase"
                            : undefined
                        }
                        onClick={() => void marcarAusente?.(r.id)}
                        className="min-h-11 rounded-lg px-3 text-xs font-bold text-rose-600 transition-colors hover:bg-rose-600 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed dark:text-rose-400"
                        data-testid="mark-absent-btn"
                      >
                        Ausente
                      </button>
                    </div>
                  ) : (
                    <span
                      className={`rounded-full px-2.5 py-1 text-xs font-bold ${
                        r.estado === "AUSENTE"
                          ? "bg-rose-600/15 text-rose-600 dark:text-rose-400"
                          : "bg-secondary text-muted-foreground"
                      }`}
                      data-testid="reservation-state-badge"
                    >
                      {r.estado === "AUSENTE" ? "Ausente · consume cupo" : "Anulada"}
                    </span>
                  )}

                  <button
                    type="button"
                    title="Quitar de la clase"
                    onClick={() => void quitarAnotadoCoach?.(r.id)}
                    className="min-h-9 px-2 text-xs font-bold text-muted-foreground hover:text-destructive transition-colors"
                    data-testid="remove-reservation-btn"
                  >
                    ✕
                  </button>
                </div>
              </li>
              );
            })}
          </ul>
        )}
      </div>

      {seleccionada.estado === "PROGRAMADA" && (
        <button
          type="button"
          onClick={abrirDialogoCancelar}
          data-testid="cancel-class-dialog-btn"
          className="text-[13px] text-danger-soft-foreground hover:underline cursor-pointer"
        >
          Cancelar clase
        </button>
      )}
    </div>
  );
}
