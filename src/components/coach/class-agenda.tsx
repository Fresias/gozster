"use client";

import * as React from "react";
import { ViewTransition } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  CloudOff,
  Copy,
  Pencil,
  Plus,
  RotateCcw,
  Trophy,
  UserPlus,
  Users,
  WhatsApp,
  X,
} from "@/components/ui/icons";
import Link from "next/link";
import { AgendaDia, AgendaHueco, AgendaMesDia } from "@/components/ui/agenda";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ButtonGroup, ButtonGroupItem } from "@/components/ui/button-group";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Chip, ChipButton } from "@/components/ui/chip";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { OptionCard } from "@/components/ui/option-card";
import { Progress } from "@/components/ui/progress";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogBody,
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
import { DaysStrip, NOMBRE_ACTIVIDAD } from "@/components/ui/days-strip";
import { useEstaVisible } from "@/lib/seccion-visible";
import {
  ProveedorVidrio,
  StudioButton,
  StudioInput,
  StudioSelect,
  StudioTabs,
  useVidrio,
} from "@/components/coach/glass";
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
  rangoDeClavesAgenda,
  horaLocal,
  ocupaCupo,
  resumirSensacionesClase,
} from "@/lib/clases";
import { cargarFeriados, type FeriadosPorDia } from "@/lib/feriados";
import { cambiarPanel, PANEL_AL_LADO } from "@/lib/transicion-panel";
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
/** Espera de estabilización antes de precargar en segundo plano la semana siguiente en Agenda. */
export const AGENDA_PREFETCH_STABILIZE_MS = 500;

// Opciones de los selectores de vidrio de los diálogos (las mismas que los <option> de siempre).
const OPCIONES_ACTIVIDAD = [
  { value: "FUNCIONAL", label: "Funcional" },
  { value: "BOXEO", label: "Boxeo" },
] as const;
const OPCIONES_RECURRENCIA = [
  { value: "UNICA", label: "No se repite (única)" },
  { value: "SEMANAL", label: "Semanalmente" },
] as const;
const OPCIONES_FIN = [
  { value: "semanas", label: "Cantidad de semanas" },
  { value: "fecha", label: "En fecha" },
] as const;
const OPCIONES_DURACION = [
  { value: "45", label: "45 minutos" },
  { value: "60", label: "60 minutos (estándar)" },
  { value: "90", label: "90 minutos" },
] as const;

/** `data-testid` de las opciones del segmentado de vistas (se conservan literales). */
const VISTA_TESTID = {
  dia: "view-day-btn",
  semana: "view-week-btn",
  mes: "view-month-btn",
} as const;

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

/**
 * Lo de adentro de un diálogo es de vidrio recién desde la primera vez que el diálogo se abre.
 * Los diálogos de la Agenda están siempre montados: sin esto, cada entrada a la Agenda montaba 17
 * lentes que nadie ve (30 en total; así quedan 13). Cerrado y sin abrir, se dibuja el control de
 * siempre. Con el vidrio apagado no cambia nada.
 */
export function VidrioAlAbrir({ abierto, children }: { abierto: boolean; children: React.ReactNode }) {
  const vidrio = useVidrio();
  const [visto, setVisto] = React.useState(abierto);
  if (abierto && !visto) setVisto(true);
  return <ProveedorVidrio activo={vidrio && (visto || abierto)}>{children}</ProveedorVidrio>;
}

/** Referencia de colores de la Agenda (solo con el vidrio prendido). */
function LeyendaActividades() {
  return (
    <span className="s-agenda-leyenda" data-testid="agenda-leyenda-actividades">
      <span>
        <i className="s-dot s-dot--funcional" aria-hidden="true" /> Funcional
      </span>
      <span>
        <i className="s-dot s-dot--boxeo" aria-hidden="true" /> Boxeo
      </span>
    </span>
  );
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
  // Con el vidrio prendido la semana no lleva el lápiz flotante (tapaba el título de la tarjeta):
  // «Editar clase» está en el panel de detalle, que se abre al elegir la clase.
  const vidrio = useVidrio();
  const cancelada = clase.estado === "CANCELADA";
  const finClaseMs = new Date(clase.inicio).getTime() + (clase.duracion_minutos || 60) * 60_000;
  const finalizada = !cancelada && finClaseMs < ahoraMs;
  const capacidad = clase.capacidad;
  const llena = !cancelada && !finalizada && capacidad !== null && ocupados === capacidad;
  const sobrecupo = !cancelada && !finalizada && capacidad !== null && ocupados > capacidad;

  let colorClasses = "";

  // Objetivo Agenda.html: Funcional gris, Boxeo naranja suave, seleccionada en negro, cancelada punteada.
  // Studio v3 (K52): el aspecto lo da `s-agenda-bloque`; estas utilidades quedan de base fuera del ámbito.
  if (activa && !cancelada) {
    colorClasses = "bg-foreground text-background border-foreground";
  } else if (cancelada) {
    colorClasses = "bg-card border-dashed border-input text-muted-foreground";
  } else if (clase.actividad === "FUNCIONAL") {
    colorClasses = "bg-act-funcional-bg text-foreground border-act-funcional-border";
  } else {
    colorClasses = "bg-act-boxeo-bg text-foreground border-act-boxeo-border";
  }

  let leftStyle = "4px";
  let widthStyle = "calc(100% - 8px)";
  if (solape && solape.totalColumnas > 1) {
    const colAncho = 100 / solape.totalColumnas;
    leftStyle = `calc(${solape.columna * colAncho}% + 2px)`;
    widthStyle = `calc(${colAncho}% - 4px)`;
  }

  const estado = cancelada ? "cancelada" : finalizada && !activa ? "pasada" : undefined;

  return (
    // GOZS-1589: solo el bloque recibe el puntero; la capa y sus columnas lo dejan pasar al hueco «+ N h».
    <div
      className={`pointer-events-auto absolute ${activa ? "z-20" : "z-10"}`}
      style={{
        top: `${top}px`,
        height: `${Math.max(44, height)}px`,
        left: leftStyle,
        width: widthStyle,
      }}
    >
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
        aria-pressed={activa && !cancelada}
        aria-label={`${NOMBRE_ACTIVIDAD[clase.actividad]}, ${horaLocal(clase.inicio)}, ${ocupados} de ${capacidad ?? "sin límite"} cupos${cancelada ? ", Cancelada" : ""}`}
        data-estado={estado}
        title={`${NOMBRE_ACTIVIDAD[clase.actividad]} · ${horaLocal(clase.inicio)} · ${capacidad !== null ? `${ocupados}/${capacidad}` : `${ocupados} anotados`}${cancelada ? " · Cancelada" : ""}${!cancelada && clase.nota?.trim() ? ` · ${clase.nota.trim()}` : ""}`}
        className={`s-agenda-bloque ${vista === "semana" ? "s-agenda-bloque--semana" : ""} ${
          clase.actividad === "FUNCIONAL" ? "s-agenda-bloque--funcional" : "s-agenda-bloque--boxeo"
        } h-full rounded-lg border px-2 py-1 text-left ${colorClasses}`}
        data-testid="class-block-card"
      >
        {/* Línea 1 */}
        <div className="flex min-w-0 items-center justify-between gap-1">
          <span className={`s-agenda-bloque__tit truncate text-sm ${cancelada ? "line-through" : ""}`}>
            {NOMBRE_ACTIVIDAD[clase.actividad]}
          </span>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {llena && <Chip variant={activa ? "neutral" : "ink"}>Llena</Chip>}
            {sobrecupo && <Chip variant="warning">+{ocupados - capacidad!}</Chip>}
            {!cancelada &&
              (vista === "dia" ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    onEdit?.(clase);
                  }}
                  data-testid="edit-class-grid-btn"
                >
                  Editar clase
                </Button>
              ) : vidrio ? null : (
                <IconButton
                  size="sm"
                  className="s-agenda-bloque__editar"
                  onClick={(e) => {
                    e.stopPropagation();
                    onEdit?.(clase);
                  }}
                  aria-label="Editar clase"
                  data-testid="edit-class-grid-btn"
                >
                  <Pencil className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
                </IconButton>
              ))}
          </div>
        </div>

        {/* Línea 2 */}
        <div className="s-agenda-bloque__det truncate text-xs">
          {cancelada ? (
            <span>Cancelada</span>
          ) : (
            <span className="tabular-nums">
              {horaLocal(clase.inicio)} ·{" "}
              {capacidad !== null ? `${ocupados}/${capacidad}` : `${ocupados} anotados`}
            </span>
          )}
        </div>

        {/* GOZS-1704: comentario del entrenador, visible en la agenda */}
        {!cancelada && clase.nota?.trim() && (
          <p className="s-agenda-bloque__det m-0 truncate text-xs" data-testid="class-block-note">
            {clase.nota.trim()}
          </p>
        )}

        {/* Línea 3 (Solo en Vista Día) */}
        {vista === "dia" && capacidad !== null && !cancelada && (
          <Progress
            value={ocupados}
            max={Math.max(capacidad, 1)}
            tone={ocupados > capacidad ? "warning" : "default"}
            inverted={activa}
            aria-hidden="true"
            data-testid="class-block-capacity-bar"
          />
        )}
      </div>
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
  const vidrio = useVidrio();
  const {
    vista,
    setVista,
    clases: clasesStore,
    agendaReservas: agendaReservasStore,
    profesoresPorClase: profesoresPorClaseStore,
    feedbacksPorReserva,
    testAhora: testAhoraStore,
    cargando,
    rangoAgenda,
    agendaMes,
    actualizadoAt,
    accionEnCurso,
    error,
    aviso,
    cargarAgenda,
    prefetchAgendaRango,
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
  React.useEffect(() => {
    if (initialError) setErrorInicial(initialError);
  }, [initialError]);
  const errorVisible = error ?? errorInicial;
  const cerrarError = () => {
    setErrorInicial(null);
    limpiarMensajes();
  };
  const reintentarCarga = () => {
    cerrarError();
    const { rangoMes, rangoAgenda: rangoDetalle } = useClasesStore.getState();
    void (rangoMes ? cargarAgenda(rangoMes, { detalle: false }) : cargarAgenda(rangoDetalle ?? undefined));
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
  const [cancelandoClase, setCancelandoClase] = React.useState(false);
  const [anotando, setAnotando] = React.useState(false);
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
  const hayMasAlumnosDirectorio = useCoachStudioStore((s) => s.hayMasAlumnosDirectorio);

  // ADR-007 T05b: si Agenda monta en modo real sin alumnos precargados o con directorio paginado
  // (`hayMasAlumnosDirectorio`, >50 alumnos aunque ya haya página 1 en `alumnosDisponibles`),
  // carga las páginas faltantes vía `vista_alumnos` sin arrays vacíos silenciosos.
  React.useEffect(() => {
    if (!studioLiveDatabase) return;
    const sinAlumnos = (!alumnosDisponibles || alumnosDisponibles.length === 0) && studioAlumnos.length === 0;
    if (sinAlumnos || hayMasAlumnosDirectorio) {
      void useCoachStudioStore.getState().asegurarAlumnosDirectorio();
    }
  }, [studioLiveDatabase, alumnosDisponibles, studioAlumnos.length, hayMasAlumnosDirectorio]);

  // Modal Crear Clase (única o recurrente estilo Google Calendar)
  const createDialogRef = React.useRef<HTMLDialogElement>(null);
  // Los <dialog> nativos se abren con showModal(): estas marcas avisan a VidrioAlAbrir que ya se abrieron.
  const [crearVisto, setCrearVisto] = React.useState(false);
  const [anotarVisto, setAnotarVisto] = React.useState(false);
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
  // GOZS-1704: el comentario de la clase también se edita desde «Editar clase».
  const [editNota, setEditNota] = React.useState<string>(() => {
    const lista = clases;
    const c = initialClaseId ? lista.find((item) => item.id === initialClaseId) : (initialEditDialogOpen ? lista[0] : null);
    return c?.nota ?? "";
  });

  const abrirDialogoEditar = React.useCallback((clase: Clase) => {
    setClaseAEditar(clase);
    setEditActividad(clase.actividad);
    setEditFecha(claveDia(clase.inicio));
    setEditHora(horaLocal(clase.inicio));
    setEditDuracion(clase.duracion_minutos || 60);
    setEditSinLimite(clase.capacidad === null);
    setEditCapacidad(clase.capacidad ?? 6);
    setEditNota(clase.nota ?? "");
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
      nota: editNota,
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
  const esMes = vista === "mes";
  const diasVisibles = esMes ? diasMes : diasSemana;
  const claveDesde = diasVisibles[0]?.clave;
  const claveHasta = diasVisibles.at(-1)?.clave;
  React.useEffect(() => {
    if (!claveDesde || !claveHasta) {
      void cargarAgenda();
      return;
    }
    // Mismo rango que pide el riel al señalar Agenda (`pedirEnLaIntencion`): la lectura se comparte.
    const rango = rangoDeClavesAgenda(claveDesde, claveHasta);
    // GOZS-1670: Mes no muestra ocupación; pide las clases sin reservas y no toca las de Semana y Día.
    void (esMes ? cargarAgenda(rango, { detalle: false }) : cargarAgenda(rango));
  }, [cargarAgenda, claveDesde, claveHasta, esMes]);
  // Hasta que llega el mes (o sin conexión) se muestran las clases que ya están en memoria.
  const mesLeido = claveDesde && claveHasta && agendaMes?.rango.desde === rangoDeClavesAgenda(claveDesde, claveHasta).desde;
  const clasesMes = !clasesProp && agendaMes && mesLeido ? agendaMes.clases : clases;

  // Prefetch oportunista de la semana siguiente una vez estabilizada la semana visible:
  // si el coach cambia de semana enseguida o sale de Agenda, el timer se cancela sin pedir nada.
  React.useEffect(() => {
    if (vista !== "semana" || !isOnline || cargando || !actualizadoAt || !claveDesde || !claveHasta) {
      return;
    }
    if (typeof prefetchAgendaRango !== "function") return;
    const rangoActual = rangoDeClavesAgenda(claveDesde, claveHasta);
    if (
      rangoAgenda &&
      (rangoAgenda.desde !== rangoActual.desde || rangoAgenda.hasta !== rangoActual.hasta)
    ) {
      return;
    }
    const baseSiguiente = new Date(`${claveDesde}T12:00:00-03:00`);
    baseSiguiente.setDate(baseSiguiente.getDate() + 7);
    const diasSiguiente = diasDeLaSemana(baseSiguiente);
    const sigDesde = diasSiguiente[0]?.clave;
    const sigHasta = diasSiguiente.at(-1)?.clave;
    if (!sigDesde || !sigHasta) return;
    const rangoSiguiente = rangoDeClavesAgenda(sigDesde, sigHasta);
    const timer = setTimeout(() => {
      void prefetchAgendaRango(rangoSiguiente).catch(() => {});
    }, AGENDA_PREFETCH_STABILIZE_MS);
    return () => clearTimeout(timer);
  }, [vista, isOnline, cargando, actualizadoAt, claveDesde, claveHasta, rangoAgenda, prefetchAgendaRango]);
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
      // Con el vidrio prendido el detalle es de la clase elegida: al cambiar de semana, día o mes se cierra.
      if (vidrio) setClaseId(null);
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
    [vista, dia, vidrio]
  );

  const irAHoy = React.useCallback(() => {
    const instante = testAhoraMs !== null ? new Date(testAhoraMs) : new Date();
    if (vidrio) setClaseId(null);
    setFechaBase(instante);
    setDia(claveDia(instante));
  }, [testAhoraMs, vidrio]);

  // Atajos de teclado (Sección 4). GOZS-1581: solo con la Agenda a la vista (oculta sigue montada).
  const estaVisible = useEstaVisible();
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!estaVisible()) return;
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
  }, [estaVisible, irAHoy, navegarFecha, setVista, cancelDialogAbierto, editDialogAbierto]);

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
    // Con el vidrio prendido el detalle se abre solo al elegir una clase: sin elección no hay panel.
    if (vidrio) return null;
    return delDia[0] ?? clasesSemana[0] ?? null;
  }, [claseId, clases, delDia, clasesSemana, vidrio]);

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

  // GOZS-1378 (fila 16): si el panel de detalle ya está al lado de la grilla, elegir otra clase lo cambia en
  // su lugar con la transición `panel` (ficha 07). Si no se ve al lado (pantalla angosta), abre la hoja.
  const elegirClase = (id: string, vistaPanel: "semana" | "dia", aplicarExtra?: () => void) => {
    if (vidrio && !sheetDetalleAbierto && window.matchMedia?.(PANEL_AL_LADO[vistaPanel])?.matches) {
      // Hay lugar al lado de la grilla: el panel aparece ahí. Elegir de nuevo la misma clase lo cierra.
      cambiarPanel(() => {
        setClaseId(seleccionada?.id === id ? null : id);
        aplicarExtra?.();
      });
      return;
    }
    const panelAlLado =
      !sheetDetalleAbierto && seleccionada !== null && window.matchMedia?.(PANEL_AL_LADO[vistaPanel])?.matches;
    if (panelAlLado) {
      cambiarPanel(() => {
        setClaseId(id);
        aplicarExtra?.();
      });
      return;
    }
    setClaseId(id);
    aplicarExtra?.();
    setSheetDetalleAbierto(true);
  };

  /** Elegir a quién anotar (lo usan el selector de siempre y el de vidrio). */
  const elegirAlumnoParaAnotar = (nuevoId: string) => {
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
  };

  /** Solo con el vidrio prendido: el panel al lado de la grilla lleva un botón para cerrarlo. */
  const cerrarDetalle = vidrio ? () => cambiarPanel(() => setClaseId(null)) : undefined;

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
    if (!seleccionada || cancelandoClase) return;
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

    setCancelandoClase(true);
    try {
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
    } finally {
      setCancelandoClase(false);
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
    setAnotarVisto(true);
    enrollDialogRef.current?.showModal();
  };

  const handleVerificarAnotar = async (forzar = false) => {
    if (!seleccionada || !alumnoSeleccionado || anotando) return;
    setAnotando(true);
    try {
      const res = await anotarAlumnoCoach(seleccionada.id, alumnoSeleccionado, forzar);
      if (!res.ok) {
        setAdvertenciaAnotacion(res.advertencia ?? "Advertencia al anotar alumno.");
        setRequiereConfirmacion(Boolean(res.requiereConfirmacion));
      } else {
        setAdvertenciaAnotacion(null);
        setRequiereConfirmacion(false);
        enrollDialogRef.current?.close();
      }
    } finally {
      setAnotando(false);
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

  const renderHueco = (gap: GapInfo, abierto: boolean, key: string) => (
    <AgendaHueco
      key={key}
      onClick={() => toggleGap(gap.inicio)}
      aria-expanded={abierto}
      className="col-span-full flex h-[36px] items-center justify-center border-y border-dashed border-border [background-image:var(--s-trama)] text-xs text-muted-foreground"
    >
      <ChevronsUpDown className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
      <span className="s-t-code ml-2 tabular-nums">
        {abierto
          ? `− ${gap.count} h / sin clases (clic para colapsar)`
          : `+ ${gap.count} h / sin clases (clic para expandir)`}
      </span>
    </AgendaHueco>
  );

  // GOZS-1589: un tramo expandido muestra arriba una banda para volver a colapsarlo.
  type SlotItem =
    | { tipo: "hora"; hora: number }
    | { tipo: "gap"; gap: GapInfo }
    | { tipo: "colapsar"; gap: GapInfo };

  const slots = React.useMemo(() => {
    const items: SlotItem[] = [];
    let h = horaMin;
    while (h < horaMax) {
      const gap = gaps.find((g) => g.inicio === h);
      if (gap && !expandedGaps.has(gap.inicio)) {
        items.push({ tipo: "gap", gap });
        h = gap.fin;
      } else {
        if (gap) items.push({ tipo: "colapsar", gap });
        items.push({ tipo: "hora", hora: h });
        h++;
      }
    }
    return items;
  }, [horaMin, horaMax, gaps, expandedGaps]);

  const totalAlturaGrid = React.useMemo(() => {
    return slots.reduce((acc, slot) => acc + (slot.tipo === "hora" ? 72 : 36), 0);
  }, [slots]);

  const calcularTop = React.useCallback(
    (hora: number, minuto: number) => {
      let top = 0;
      for (let h = horaMin; h < hora; h++) {
        const gap = gaps.find((g) => h >= g.inicio && h < g.fin);
        // La banda del tramo (colapsado o para colapsar) ocupa 36 px; las horas visibles, 72.
        if (gap && h === gap.inicio) top += 36;
        if (!gap || expandedGaps.has(gap.inicio)) top += 72;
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

  // GOZS-1589: la barra ‹ Hoy/Semana/Mes › va justo encima de la grilla, centrada en su misma columna
  // (en Semana y Día la grilla comparte fila con el panel de detalle, así que no se centra en la cabecera).
  const navegacion = (
    // Selector de semana y controles de navegación temporal accesibles (GOZS-385)
    <div
      role="group"
      aria-label="Navegación temporal y selector de semana"
      data-testid="week-selector"
      className="flex items-center justify-center gap-2"
    >
      <ButtonGroup aria-label="Navegación temporal">
        <ButtonGroupItem
          onClick={() => navegarFecha(-1)}
          aria-label={vista === "semana" ? "Semana anterior" : vista === "dia" ? "Día anterior" : "Mes anterior"}
          aria-keyshortcuts="ArrowLeft"
          data-testid="prev-week-btn"
        >
          <ChevronLeft className="s-ic s-ic-20 h-5 w-5" aria-hidden="true" />
        </ButtonGroupItem>
        <ButtonGroupItem
          onClick={irAHoy}
          data-testid="today-btn"
          aria-label={
            vista === "semana"
              ? "Ir a la semana actual"
              : vista === "mes"
                ? "Ir al mes actual"
                : "Ir a la fecha de hoy"
          }
          aria-keyshortcuts="T"
        >
          {vista === "semana" ? "Semana" : vista === "mes" ? "Mes" : "Hoy"}
        </ButtonGroupItem>
        <ButtonGroupItem
          onClick={() => navegarFecha(1)}
          aria-label={vista === "semana" ? "Semana siguiente" : vista === "dia" ? "Día siguiente" : "Mes siguiente"}
          aria-keyshortcuts="ArrowRight"
          data-testid="next-week-btn"
        >
          <ChevronRight className="s-ic s-ic-20 h-5 w-5" aria-hidden="true" />
        </ButtonGroupItem>
      </ButtonGroup>
    </div>
  );

  return (
    <section className="space-y-6" aria-labelledby="agenda-titulo" data-testid="class-agenda" suppressHydrationWarning>
      {/* Cabecera del calendario (Sección 4) */}
      <header className="flex flex-wrap items-end justify-between gap-4" suppressHydrationWarning>
        <div className="flex flex-col gap-1">
          <h1 id="agenda-titulo" className="s-t-d m-0 capitalize text-foreground">
            {headerTitulo}
          </h1>
          <p className="s-t-body m-0 text-muted-foreground">{headerSubtitulo}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Segmented Día/Semana/Mes */}
          <StudioTabs<VistaAgenda>
            value={vista}
            onChange={setVista}
            aria-label="Vistas de agenda"
            options={[
              { value: "dia", label: "Día", testId: VISTA_TESTID.dia },
              { value: "semana", label: "Semana", testId: VISTA_TESTID.semana },
              { value: "mes", label: "Mes", testId: VISTA_TESTID.mes },
            ]}
          />

          {/* CTA Crear Clase */}
          <StudioButton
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
              setCrearVisto(true);
              createDialogRef.current?.showModal();
            }}
            data-testid="create-class-btn"
          >
            <Plus className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
            Nueva clase
          </StudioButton>
          {!isOnline && (
            <Chip variant="warning" icon={<CloudOff className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />}>
              Sin conexión · agenda guardada
            </Chip>
          )}
        </div>
      </header>

      {!isOnline && (
        <Alert
          role="status"
          variant="warning"
          icon={<CloudOff className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />}
          data-testid="agenda-offline-banner"
        >
          Estás sin señal (Modo Offline). Podés ver la agenda guardada; para crear, editar, cancelar o anotar alumnos esperá a volver a estar en verde (Online).
        </Alert>
      )}

      {/* Alertas */}
      {errorVisible && (
        <Alert
          variant="destructive"
          icon={<AlertCircle className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />}
          data-testid="agenda-error-alert"
        >
          <div className="flex items-start justify-between gap-3">
            <span>{errorVisible}</span>
            <div className="s-aviso__acciones flex shrink-0 items-center gap-2">
              <StudioButton
                variant="outline"
                size="sm"
                onClick={reintentarCarga}
                disabled={cargando}
                data-testid="agenda-error-reintentar"
              >
                Reintentar
              </StudioButton>
              <IconButton size="sm" onClick={cerrarError} aria-label="Cerrar aviso">
                <X className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
              </IconButton>
            </div>
          </div>
        </Alert>
      )}

      {aviso && (
        <Alert
          role="status"
          variant="success"
          icon={<CheckCircle className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />}
          data-testid="agenda-aviso-alert"
        >
          <div className="flex items-start justify-between gap-3">
            <span>{aviso}</span>
            <IconButton size="sm" onClick={limpiarMensajes} aria-label="Cerrar aviso">
              <X className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
            </IconButton>
          </div>
        </Alert>
      )}

      {/* VISTA MES */}
      {vista === "mes" && (
        <div className="space-y-3">
        {navegacion}
        <Card className="s-agenda-mes space-y-4 p-5" data-testid="month-calendar-grid">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="s-t-bs m-0">Calendario Mensual</h2>
            <span className="s-t-sec text-subtle-foreground">
              Selecciona un día para ver sus clases en detalle.
            </span>
            {vidrio && <LeyendaActividades />}
          </div>

          <div className="s-mes grid grid-cols-7">
            {["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"].map((rot) => (
              <span key={rot} className="s-mes__rot">
                {rot}
              </span>
            ))}
            {diasMes.map((d) => {
              const clasesDia = clasesMes.filter((c) => claveDia(c.inicio) === d.clave);
              const esSeleccionado = dia === d.clave;
              const feriado = feriados[d.clave];
              return (
                <AgendaMesDia
                  key={d.clave}
                  onClick={() => {
                    setDia(d.clave);
                    setClaseId(null);
                    setVista("semana");
                  }}
                  hoy={d.esHoy}
                  seleccionado={esSeleccionado}
                  feriado={Boolean(feriado)}
                  fueraDelMes={!d.esMesActual}
                  className="min-h-20 text-left"
                  data-testid="month-day-cell"
                >
                  <span className="flex items-center justify-between gap-1">
                    <b
                      className={
                        d.esHoy
                          ? "inline-flex h-6 w-6 items-center justify-center rounded-full bg-primary text-primary-foreground tabular-nums"
                          : "tabular-nums"
                      }
                    >
                      {d.numero}
                    </b>
                    {d.esHoy && <span className="s-t-sec text-muted-foreground">Hoy</span>}
                  </span>

                  {feriado && (
                    <span className="s-mes__ev text-muted-foreground">
                      <Calendar className="s-ic s-ic-16 h-4 w-4 shrink-0" aria-hidden="true" />
                      {feriado.nombre}
                    </span>
                  )}

                  {clasesDia.slice(0, 2).map((c) => (
                    <span
                      key={c.id}
                      className={`s-mes__ev${c.estado === "CANCELADA" ? " line-through" : ""}`}
                      data-actividad={c.actividad === "FUNCIONAL" ? "funcional" : "boxeo"}
                      data-estado={c.estado === "CANCELADA" ? "cancelada" : undefined}
                    >
                      <i
                        className={c.actividad === "FUNCIONAL" ? "s-dot s-dot--funcional" : "s-dot s-dot--boxeo"}
                        aria-hidden="true"
                      />
                      <span className="tabular-nums">{horaLocal(c.inicio)}</span>{" "}
                      {vidrio ? NOMBRE_ACTIVIDAD[c.actividad] : c.actividad}
                    </span>
                  ))}
                  {clasesDia.length > 2 && (
                    <span className="s-t-sec text-subtle-foreground">+{clasesDia.length - 2} más</span>
                  )}
                </AgendaMesDia>
              );
            })}
          </div>
        </Card>
        </div>
      )}

      {/* VISTA SEMANA (Sección 5: Grilla Horaria) */}
      {vista === "semana" && (
        <div
          className={`grid items-start gap-4 ${
            !sheetDetalleAbierto && seleccionada ? "xl:grid-cols-[minmax(0,1fr)_356px]" : ""
          }`}
        >
          <div className="min-w-0 space-y-3">
          {navegacion}
          <Card className="s-agenda min-w-0 overflow-hidden">
            {/* Cabecera de días y grilla dentro del mismo contenedor con desplazamiento (K52) */}
            <div className="relative overflow-x-auto">
              <div className="min-w-[700px] select-none">
                {/* Header de días: LUN 26 (hoy con pill bg-primary) */}
                <div className="grid grid-cols-[56px_repeat(7,1fr)] border-b border-border">
                  <div className="h-14 border-r border-border" aria-hidden="true" />
                  {diasSemana.map((d) => {
                    const esHoy = d.clave === hoy;
                    const esSeleccionado = d.clave === dia;
                    const feriado = feriados[d.clave];
                    return (
                      <AgendaDia
                        key={d.clave}
                        hoy={esHoy}
                        seleccionado={esSeleccionado}
                        feriado={Boolean(feriado)}
                        onClick={() => setDia(d.clave)}
                        className={`flex h-14 flex-col items-center justify-center gap-1 border-r border-border p-2 text-center last:border-r-0 ${
                          esSeleccionado && !esHoy ? "bg-muted" : ""
                        }`}
                      >
                        <span className="s-t-label text-subtle-foreground">{d.etiqueta}</span>
                        {esHoy ? (
                          <b className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-foreground px-1 text-sm font-semibold text-background">
                            {d.numero}
                          </b>
                        ) : (
                          <b className="text-sm font-semibold text-foreground">{d.numero}</b>
                        )}
                        {feriado && <span className="sr-only">Feriado: {feriado.nombre}</span>}
                      </AgendaDia>
                    );
                  })}
                </div>

                {/* Grilla horaria con slots y posicionamiento absoluto */}
                <div className="grid grid-cols-[56px_repeat(7,1fr)] relative">
                  {slots.map((slot) => {
                    if (slot.tipo !== "hora") {
                      return renderHueco(slot.gap, slot.tipo === "colapsar", `gap-${slot.tipo}-${slot.gap.inicio}`);
                    }

                    return (
                      <React.Fragment key={`hora-${slot.hora}`}>
                        <div className="s-agenda__hora h-[72px] border-t border-border pr-2 text-right text-xs text-subtle-foreground tabular-nums">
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
                              data-hoy={esHoy ? "true" : undefined}
                              data-inactivo={!esHoy && (esDomingo || sinClases) ? "true" : undefined}
                              className="s-agenda__celda h-[72px] border-t border-r border-border bg-card last:border-r-0"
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
                        <div key={`layer-${d.clave}`} className="relative h-full">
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
                                onSelect={(id) => elegirClase(id, "semana", () => setDia(claveDia(c.inicio)))}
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
            </div>

            {/* Leyenda informativa de acotamiento dinámico (GOZS-385) */}
            <div className="s-t-sec flex items-center justify-between border-t border-border px-4 py-3 text-subtle-foreground">
              <span data-testid="agenda-rango-dinamico-leyenda">
                {textoLeyenda}
              </span>
              {vidrio && <LeyendaActividades />}
            </div>
          </Card>
          </div>

          {/* Panel de detalle de la clase seleccionada en vista semanal (cuando el Sheet no está desplegado) */}
          {!sheetDetalleAbierto && seleccionada && (
            // GOZS-1378: un panel por clase; al cambiar de clase el viejo y el nuevo comparten nombre (ficha 07).
            <ViewTransition
              key={seleccionada.id}
              name="s-vt-agenda-panel"
              share="s-vt-panel"
              enter={vidrio ? "s-vt-panel" : undefined}
              exit={vidrio ? "s-vt-panel" : undefined}
              default="none"
            >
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
                  onCerrar: cerrarDetalle,
                }
              )}
            </div>
            </ViewTransition>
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
            <Alert
              role="note"
              icon={<Calendar className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />}
              className="max-w-xl"
              data-testid="feriado-banner"
            >
              Feriado: {feriados[dia].nombre}. Sin clases por defecto; podés agregar una clase manual.
            </Alert>
          )}

          <div className="grid items-start gap-6 lg:grid-cols-2">
            {/* Grilla horaria en 1 columna */}
            <div className="min-w-0 space-y-3">
            {navegacion}
            <Card className="s-agenda min-w-0 overflow-hidden">
              <div className="grid grid-cols-[56px_1fr] border-b border-border bg-muted">
                <div className="h-12 border-r border-border" aria-hidden="true" />
                <div className="flex h-12 items-center justify-between px-4">
                  <span className="s-t-label text-subtle-foreground">
                    {diasSemana.find((d) => d.clave === dia)?.etiqueta} {dia}
                  </span>
                  <span className="s-t-sec text-subtle-foreground tabular-nums">
                    {delDia.length} clases
                  </span>
                </div>
              </div>

              <div className="relative overflow-x-auto">
                <div className="grid grid-cols-[56px_1fr] relative select-none">
                  {slots.map((slot) => {
                    if (slot.tipo !== "hora") {
                      return renderHueco(slot.gap, slot.tipo === "colapsar", `dia-gap-${slot.tipo}-${slot.gap.inicio}`);
                    }

                    return (
                      <React.Fragment key={`dia-hora-${slot.hora}`}>
                        <div className="s-agenda__hora h-[72px] border-t border-border pr-2 text-right text-xs text-subtle-foreground tabular-nums">
                          {`${String(slot.hora).padStart(2, "0")}:00`}
                        </div>
                        <div
                          data-hoy={dia === hoy ? "true" : undefined}
                          className="s-agenda__celda h-[72px] border-t border-l border-border bg-card"
                        />
                      </React.Fragment>
                    );
                  })}

                  {/* Layer 2: Capa de clases absolutas en 1 columna */}
                  <div
                    className="absolute inset-y-0 left-[56px] right-0 pointer-events-none"
                    style={{ height: `${totalAlturaGrid}px` }}
                  >
                    <div className="relative h-full">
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
                            onSelect={(id) => elegirClase(id, "dia")}
                            onEdit={(clase) => abrirDialogoEditar(clase)}
                          />
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {/* Leyenda informativa de acotamiento dinámico (GOZS-385) */}
              <div className="s-t-sec flex items-center justify-between border-t border-border px-4 py-3 text-subtle-foreground">
                <span data-testid="agenda-dia-rango-dinamico-leyenda">
                  {textoLeyenda}
                </span>
                {vidrio && <LeyendaActividades />}
              </div>
            </Card>
            </div>

            {/* Panel de detalle/gestión existente a la derecha */}
            {!sheetDetalleAbierto && seleccionada ? (
              <ViewTransition
              key={seleccionada.id}
              name="s-vt-agenda-panel"
              share="s-vt-panel"
              enter={vidrio ? "s-vt-panel" : undefined}
              exit={vidrio ? "s-vt-panel" : undefined}
              default="none"
            >
              <div className="min-w-0">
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
                  onCerrar: cerrarDetalle,
                }
              )}
              </div>
              </ViewTransition>
            ) : !seleccionada && delDia.length > 0 ? (
              // Solo con el vidrio prendido (sin vidrio siempre hay una clase elegida si el día tiene clases).
              <EmptyState
                icon={<Calendar className="s-ic s-ic-24 h-6 w-6" aria-hidden="true" />}
                title="Elegí una clase para ver quiénes están anotados."
                size="compact"
                data-testid="class-detail-vacio"
              />
            ) : !seleccionada ? (
              <EmptyState
                icon={<Calendar className="s-ic s-ic-24 h-6 w-6" aria-hidden="true" />}
                title="No hay clases programadas para este día."
                size="compact"
                action={
                  <StudioButton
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
                      setCrearVisto(true);
                      createDialogRef.current?.showModal();
                    }}
                  >
                    <Plus className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
                    Crear clase el {dia}
                  </StudioButton>
                }
              />
            ) : null}
          </div>
        </div>
      )}

      {/* DIÁLOGO: CREAR NUEVA CLASE (K9 medio sobre <dialog> nativo, K0 c) */}
      <dialog
        ref={createDialogRef}
        className="s-dialogo s-dialogo--completa m-auto w-full max-w-lg bg-card text-foreground"
        aria-labelledby="crear-clase-titulo"
        data-testid="create-class-dialog"
      >
        <VidrioAlAbrir abierto={crearVisto}>
        <form onSubmit={handleCrearClase} className="contents">
          <div className="s-dialogo__cab">
            <h2 id="crear-clase-titulo" className="s-dialogo__titulo s-t-title m-0">
              Crear nueva clase
            </h2>
          </div>

          <div className="s-dialogo__cuerpo space-y-4">
            {crearErrorLocal && (
              <Alert
                variant="destructive"
                icon={<AlertCircle className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />}
                data-testid="create-class-error"
              >
                {crearErrorLocal}
              </Alert>
            )}

            <Field label="Actividad">
              <StudioSelect
                aria-label="Actividad"
                value={crearActividad}
                onValueChange={(v) => setCrearActividad(v as ActividadClase)}
                options={OPCIONES_ACTIVIDAD}
                data-testid="create-class-activity"
              >
              <Select
                id="crear-actividad"
                value={crearActividad}
                onChange={(e) => setCrearActividad(e.target.value as ActividadClase)}
                data-testid="create-class-activity"
              >
                <option value="FUNCIONAL">Funcional</option>
                <option value="BOXEO">Boxeo</option>
              </Select>
              </StudioSelect>
            </Field>

            <div className="s-form s-form--2">
              <Field label={crearRecurrencia === "SEMANAL" ? "Fecha de inicio" : "Fecha"}>
                <StudioInput
                  aria-label={crearRecurrencia === "SEMANAL" ? "Fecha de inicio" : "Fecha"}
                  type="date"
                  value={crearFecha}
                  onValueChange={(val) => {
                    setCrearFecha(val);
                    if (crearRecurrencia === "SEMANAL" && crearDiasSemana.length === 0) {
                      setCrearDiasSemana([diaIsoDeFecha(val)]);
                    }
                  }}
                  className="w-full"
                  data-testid="create-class-date"
                  required
                >
                <Input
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
                  data-testid="create-class-date"
                  required
                />
                </StudioInput>
              </Field>
              <Field label="Hora de inicio">
                <StudioInput
                  aria-label="Hora de inicio"
                  type="time"
                  value={crearHora}
                  onValueChange={setCrearHora}
                  className="w-full"
                  data-testid="create-class-time"
                  required
                >
                <Input
                  id="crear-hora"
                  type="time"
                  value={crearHora}
                  onChange={(e) => setCrearHora(e.target.value)}
                  data-testid="create-class-time"
                  required
                />
                </StudioInput>
              </Field>
            </div>

            {/* Repetición estilo Google Calendar */}
            <div className="s-bloque--borde space-y-3 rounded-lg border border-border p-4">
              <Field label="Repetición">
                <StudioSelect
                  aria-label="Repetición"
                  value={crearRecurrencia}
                  onValueChange={(v) => {
                    const next = v as "UNICA" | "SEMANAL";
                    setCrearRecurrencia(next);
                    if (next === "SEMANAL" && crearDiasSemana.length === 0) {
                      setCrearDiasSemana([diaIsoDeFecha(crearFecha)]);
                    }
                  }}
                  options={OPCIONES_RECURRENCIA}
                  data-testid="create-class-recurrence"
                >
                <Select
                  id="crear-recurrencia"
                  value={crearRecurrencia}
                  onChange={(e) => {
                    const next = e.target.value as "UNICA" | "SEMANAL";
                    setCrearRecurrencia(next);
                    if (next === "SEMANAL" && crearDiasSemana.length === 0) {
                      setCrearDiasSemana([diaIsoDeFecha(crearFecha)]);
                    }
                  }}
                  data-testid="create-class-recurrence"
                >
                  <option value="UNICA">No se repite (única)</option>
                  <option value="SEMANAL">Semanalmente</option>
                </Select>
                </StudioSelect>
              </Field>

              {crearRecurrencia === "SEMANAL" && (
                <div className="space-y-3" data-testid="create-recurrence-options">
                  <div role="group" aria-labelledby="crear-dias-rotulo" className="s-field">
                    <span id="crear-dias-rotulo" className="s-field__rotulo">
                      Se repite los días
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {DIAS_RECURRENCIA.map((d) => {
                        const activo = crearDiasSemana.includes(d.iso);
                        return (
                          <ChipButton
                            key={d.iso}
                            pressed={activo}
                            onClick={() => {
                              setCrearDiasSemana((prev) => {
                                if (prev.includes(d.iso)) {
                                  return prev.length > 1 ? prev.filter((x) => x !== d.iso) : prev;
                                }
                                return [...prev, d.iso].sort((a, b) => a - b);
                              });
                            }}
                            data-testid={`create-recurrence-day-${d.iso}`}
                          >
                            {d.label}
                          </ChipButton>
                        );
                      })}
                    </div>
                  </div>

                  <div className="s-form s-form--2 items-end">
                    <Field label="Finaliza">
                      <StudioSelect
                        aria-label="Finaliza"
                        value={crearFinModo}
                        onValueChange={(v) => setCrearFinModo(v as "semanas" | "fecha")}
                        options={OPCIONES_FIN}
                        data-testid="create-recurrence-end-mode"
                      >
                      <Select
                        id="crear-fin-modo"
                        value={crearFinModo}
                        onChange={(e) => setCrearFinModo(e.target.value as "semanas" | "fecha")}
                        data-testid="create-recurrence-end-mode"
                      >
                        <option value="semanas">Cantidad de semanas</option>
                        <option value="fecha">En fecha</option>
                      </Select>
                      </StudioSelect>
                    </Field>

                    {crearFinModo === "semanas" ? (
                      <Field label="Semanas (máx. 12)">
                        <StudioInput
                          aria-label="Semanas (máx. 12)"
                          type="number"
                          min={1}
                          max={12}
                          value={String(crearSemanas)}
                          onValueChange={(v) => setCrearSemanas(Math.max(1, Math.min(12, Number(v) || 1)))}
                          className="w-full"
                          data-testid="create-recurrence-weeks"
                          required
                        >
                        <Input
                          id="crear-semanas"
                          type="number"
                          variant="numeric"
                          min={1}
                          max={12}
                          value={crearSemanas}
                          onChange={(e) =>
                            setCrearSemanas(Math.max(1, Math.min(12, Number(e.target.value) || 1)))
                          }
                          data-testid="create-recurrence-weeks"
                          required
                        />
                        </StudioInput>
                      </Field>
                    ) : (
                      <Field label="Fecha de fin">
                        <StudioInput
                          aria-label="Fecha de fin"
                          type="date"
                          min={crearFecha}
                          value={crearFechaFin}
                          onValueChange={setCrearFechaFin}
                          className="w-full"
                          data-testid="create-recurrence-end-date"
                          required
                        >
                        <Input
                          id="crear-fecha-fin"
                          type="date"
                          min={crearFecha}
                          value={crearFechaFin}
                          onChange={(e) => setCrearFechaFin(e.target.value)}
                          data-testid="create-recurrence-end-date"
                          required
                        />
                        </StudioInput>
                      </Field>
                    )}
                  </div>
                </div>
              )}
            </div>

            <Field label="Duración">
              <StudioSelect
                aria-label="Duración"
                value={String(crearDuracion)}
                onValueChange={(v) => setCrearDuracion(Number(v))}
                options={OPCIONES_DURACION}
                data-testid="create-class-duration"
              >
              <Select
                id="crear-duracion"
                value={crearDuracion}
                onChange={(e) => setCrearDuracion(Number(e.target.value))}
                data-testid="create-class-duration"
              >
                <option value={45}>45 minutos</option>
                <option value={60}>60 minutos (estándar)</option>
                <option value={90}>90 minutos</option>
              </Select>
              </StudioSelect>
            </Field>

            <Field
              label="Cupo flexible"
              htmlFor="crear-capacidad"
              labelAccessory={
                <Checkbox
                  label="Sin límite"
                  checked={crearSinLimite}
                  onChange={(e) => {
                    const sinLimite = e.target.checked;
                    setCrearSinLimite(sinLimite);
                    if (!sinLimite && !crearCapacidad) {
                      setCrearCapacidad(6);
                    }
                  }}
                  data-testid="create-class-unlimited-checkbox"
                />
              }
            >
              {(control) =>
                !crearSinLimite ? (
                  <StudioInput
                    aria-label="Cupo máximo"
                    type="number"
                    min={1}
                    max={50}
                    value={String(crearCapacidad ?? 6)}
                    onValueChange={(v) => setCrearCapacidad(Number(v))}
                    className="w-full"
                    data-testid="create-class-capacity"
                    required
                  >
                  <Input
                    {...control}
                    type="number"
                    variant="numeric"
                    min="1"
                    max="50"
                    value={crearCapacidad ?? 6}
                    onChange={(e) => setCrearCapacidad(Number(e.target.value))}
                    data-testid="create-class-capacity"
                    required
                  />
                  </StudioInput>
                ) : null
              }
            </Field>
          </div>

          <div className="s-dialogo__pie flex justify-end gap-2">
            <StudioButton
              type="button"
              variant="outline"
              onClick={() => createDialogRef.current?.close()}
            >
              Cancelar
            </StudioButton>
            <StudioButton type="submit" loading={creandoClase} data-testid="create-class-submit">
              {creandoClase
                ? "Guardando..."
                : crearRecurrencia === "SEMANAL"
                  ? "Crear clases"
                  : "Guardar clase"}
            </StudioButton>
          </div>
        </form>
        </VidrioAlAbrir>
      </dialog>

      {/* DIÁLOGO: ANOTAR ALUMNO (K9 chico sobre <dialog> nativo, K0 c) */}
      <dialog
        ref={enrollDialogRef}
        className="s-dialogo s-dialogo--chico s-dialogo--completa m-auto w-full max-w-md bg-card text-foreground"
        aria-labelledby="anotar-alumno-titulo"
        onCancel={(e) => {
          if (anotando) e.preventDefault();
        }}
        data-testid="enroll-student-dialog"
      >
        <VidrioAlAbrir abierto={anotarVisto}>
        <div className="s-dialogo__cab">
          <h2 id="anotar-alumno-titulo" className="s-dialogo__titulo s-t-title m-0">
            Anotar alumno en la clase
          </h2>
        </div>

        <div className="s-dialogo__cuerpo space-y-4">
          <Field label="Seleccionar alumno">
            <StudioSelect
              aria-label="Seleccionar alumno"
              value={alumnoSeleccionado}
              onValueChange={elegirAlumnoParaAnotar}
              options={listaAlumnos.map((a) => ({ value: a.id, label: a.nombre_completo }))}
              data-testid="enroll-student-select"
            >
            <Select
              id="seleccionar-alumno"
              value={alumnoSeleccionado}
              onChange={(e) => elegirAlumnoParaAnotar(e.target.value)}
              data-testid="enroll-student-select"
            >
              {listaAlumnos.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.nombre_completo}
                </option>
              ))}
            </Select>
            </StudioSelect>
          </Field>

          {advertenciaAnotacion && (
            <Alert
              role="status"
              variant="warning"
              icon={<AlertTriangle className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />}
              data-testid="enroll-warning-banner"
            >
              <AlertTitle>Advertencia de suscripción / cupo:</AlertTitle>
              <AlertDescription>{advertenciaAnotacion}</AlertDescription>
            </Alert>
          )}
        </div>

        <div className="s-dialogo__pie flex justify-end gap-2">
          <StudioButton
            type="button"
            variant="outline"
            disabled={anotando}
            onClick={() => enrollDialogRef.current?.close()}
          >
            Cancelar
          </StudioButton>
          {requiereConfirmacion ? (
            <StudioButton
              type="button"
              variant="destructive"
              loading={anotando}
              onClick={() => void handleVerificarAnotar(true)}
              data-testid="confirm-enroll-student-btn"
            >
              {anotando ? "Anotando…" : "Forzar anotación"}
            </StudioButton>
          ) : (
            <StudioButton
              type="button"
              loading={anotando}
              onClick={() => void handleVerificarAnotar(false)}
              data-testid="confirm-enroll-student-btn"
            >
              {anotando ? "Anotando…" : "Confirmar"}
            </StudioButton>
          )}
        </div>
        </VidrioAlAbrir>
      </dialog>

      {/* SHEET LATERAL: DETALLE DE CLASE (GOZS-399) */}
      <Sheet open={sheetDetalleAbierto} onOpenChange={setSheetDetalleAbierto}>
        <SheetContent
          side="right"
          data-testid="class-detail-sheet"
          aria-labelledby="sheet-detalle-clase-titulo"
        >
          {seleccionada && (
            <div className="space-y-4">
              <SheetHeader>
                <SheetTitle id="sheet-detalle-clase-titulo" className="s-t-title">
                  Detalle de sesión · {NOMBRE_ACTIVIDAD[seleccionada.actividad]} ({horaLocal(seleccionada.inicio)})
                </SheetTitle>
                <SheetDescription>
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
                  plano: true,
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
                    <div className="s-bloque space-y-3 rounded-lg bg-muted p-3" data-testid="cancel-whatsapp-panel">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="s-t-strong m-0 text-foreground">
                            Avisar por WhatsApp ($0/mes)
                          </h3>
                          <p className="s-t-sec m-0 text-muted-foreground">
                            {alumnosAfectados.length}{" "}
                            {alumnosAfectados.length === 1
                              ? "alumno afectado"
                              : "alumnos afectados"}{" "}
                            · enviá el aviso individual o copialo.
                          </p>
                        </div>
                        <StudioButton
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={handleCopiarAviso}
                          data-testid="copy-cancel-notice-btn"
                          className="shrink-0"
                        >
                          {avisoCopiado ? (
                            <Check className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
                          ) : (
                            <Copy className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
                          )}
                          {avisoCopiado ? "¡Aviso copiado!" : "Copiar aviso"}
                        </StudioButton>
                      </div>

                      <p
                        className="s-t-sec m-0 rounded-lg border border-border bg-card p-3 text-muted-foreground"
                        data-testid="cancel-notice-preview"
                      >
                        {mensajeAviso}
                      </p>

                      <ul className="divide-y divide-border" aria-label="Alumnos afectados por cancelación">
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
                                <span className="s-t-strong block truncate text-foreground">
                                  {al.nombre}
                                </span>
                                <span className="s-t-sec block text-subtle-foreground">
                                  {al.telefono || "Sin teléfono (abrir WhatsApp para elegir contacto)"}
                                </span>
                              </div>
                              <a
                                href={waUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                data-testid={`whatsapp-cancel-btn-${al.id}`}
                                className="s-btn s-btn--contorno s-btn--sm inline-flex min-h-9 shrink-0 items-center justify-center gap-2 rounded-full border border-input px-3 text-xs font-semibold text-foreground"
                              >
                                <WhatsApp className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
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
      <Dialog open={cancelDialogAbierto} onOpenChange={(abierto) => !cancelandoClase && setCancelDialogAbierto(abierto)}>
        <DialogContent
          forceMount
          ref={cancelDialogRef}
          layout="sections"
          size="sm"
          fullOnMobile
          aria-labelledby="cancelar-clase-titulo"
          data-testid="cancel-class-dialog"
        >
          <DialogHeader>
            <DialogTitle id="cancelar-clase-titulo">
              Cancelar clase
            </DialogTitle>
            <DialogDescription>
              {inscriptosClase.length === 0
                ? "Esta clase no tiene alumnos inscriptos. Queda en la agenda tachada como cancelada, sin enviar mensajes."
                : "Al cancelar, se anularán las reservas de todos los alumnos anotados y se les notificará por chat."}
            </DialogDescription>
          </DialogHeader>

          <DialogBody>
            {inscriptosClase.length > 0 && (
              <Alert
                variant="warning"
                icon={<AlertTriangle className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />}
                data-testid="cancel-affected-athletes-warning"
              >
                Atención: {inscriptosClase.length}{" "}
                {inscriptosClase.length === 1
                  ? "atleta inscripto se verá afectado"
                  : "atletas inscriptos se verán afectados"}{" "}
                y recibirán aviso de cancelación.
              </Alert>
            )}

            <Field
              label={
                inscriptosClase.length === 0
                  ? "Motivo o nota (opcional)"
                  : `Motivo de la cancelación (mínimo ${MOTIVO_MINIMO} caracteres)`
              }
            >
              <Textarea
                id="motivo-cancelacion"
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                minLength={MOTIVO_MINIMO}
                rows={3}
                placeholder={
                  inscriptosClase.length === 0
                    ? "Opcional: motivo o nota..."
                    : "Ej.: Feriado nacional, indisposición del coach..."
                }
                data-testid="cancel-class-reason"
              />
            </Field>

            {inscriptosClase.length > 0 && (
              <div data-testid="cancel-push-home-label">
                <OptionCard
                  type="checkbox"
                  id="pushear-aviso-inicio"
                  checked={pushearAvisoInicio}
                  onChange={(e) => setPushearAvisoInicio(e.target.checked)}
                  title="Pushear aviso al inicio de la app"
                  description="Muestra la tarjeta de aviso destacada apenas el alumno abra GOZSter."
                  data-testid="cancel-push-home-checkbox"
                />
              </div>
            )}
          </DialogBody>

          <DialogFooter>
            <StudioButton
              type="button"
              variant="outline"
              disabled={cancelandoClase}
              onClick={() => {
                setCancelDialogAbierto(false);
                cancelDialogRef.current?.close();
              }}
            >
              Volver
            </StudioButton>
            <StudioButton
              type="button"
              variant="destructive"
              disabled={inscriptosClase.length > 0 && motivo.trim().length < MOTIVO_MINIMO}
              loading={cancelandoClase}
              onClick={() => void confirmarCancelacion()}
              data-testid="confirm-cancel-class-btn"
            >
              {cancelandoClase ? "Cancelando…" : "Confirmar cancelación"}
            </StudioButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* DIÁLOGO MODAL ACCESIBLE: EDITAR CLASE (GOZS-419 / GOZS-638) */}
      <Dialog open={editDialogAbierto} onOpenChange={setEditDialogAbierto}>
        <DialogContent
          forceMount
          layout="sections"
          fullOnMobile
          data-testid="edit-class-dialog"
          aria-labelledby="editar-clase-titulo"
          aria-describedby="editar-clase-descripcion"
        >
          <VidrioAlAbrir abierto={editDialogAbierto}>
          <form onSubmit={handleGuardarEdicion} className="contents">
            <DialogHeader>
              <DialogTitle id="editar-clase-titulo">
                Editar clase
              </DialogTitle>
              <DialogDescription id="editar-clase-descripcion">
                Modificá la actividad, fecha, horario, duración, cupo y comentario de la clase.
              </DialogDescription>
            </DialogHeader>

            <DialogBody>
              {editarErrorLocal && (
                <Alert
                  variant="destructive"
                  icon={<AlertCircle className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />}
                  data-testid="edit-class-error"
                >
                  {editarErrorLocal}
                </Alert>
              )}

              <Field label="Actividad">
                <StudioSelect
                  aria-label="Actividad"
                  value={editActividad}
                  onValueChange={(v) => setEditActividad(v as ActividadClase)}
                  options={OPCIONES_ACTIVIDAD}
                  data-testid="edit-class-activity"
                >
                <Select
                  id="edit-actividad"
                  value={editActividad}
                  onChange={(e) => setEditActividad(e.target.value as ActividadClase)}
                  data-testid="edit-class-activity"
                >
                  <option value="FUNCIONAL">Funcional</option>
                  <option value="BOXEO">Boxeo</option>
                </Select>
                </StudioSelect>
              </Field>

              <div className="s-form s-form--2">
                <Field label="Fecha">
                  <StudioInput
                    aria-label="Fecha"
                    type="date"
                    value={editFecha}
                    onValueChange={setEditFecha}
                    className="w-full"
                    data-testid="edit-class-date"
                    required
                  >
                  <Input
                    id="edit-fecha"
                    type="date"
                    value={editFecha}
                    onChange={(e) => setEditFecha(e.target.value)}
                    data-testid="edit-class-date"
                    required
                  />
                  </StudioInput>
                </Field>
                <Field label="Hora de inicio">
                  <StudioInput
                    aria-label="Hora de inicio"
                    type="time"
                    value={editHora}
                    onValueChange={setEditHora}
                    className="w-full"
                    data-testid="edit-class-time"
                    required
                  >
                  <Input
                    id="edit-hora"
                    type="time"
                    value={editHora}
                    onChange={(e) => setEditHora(e.target.value)}
                    data-testid="edit-class-time"
                    required
                  />
                  </StudioInput>
                </Field>
              </div>

              <Field label="Duración">
                <StudioSelect
                  aria-label="Duración"
                  value={String(editDuracion)}
                  onValueChange={(v) => setEditDuracion(Number(v))}
                  options={OPCIONES_DURACION}
                  data-testid="edit-class-duration"
                >
                <Select
                  id="edit-duracion"
                  value={editDuracion}
                  onChange={(e) => setEditDuracion(Number(e.target.value))}
                  data-testid="edit-class-duration"
                >
                  <option value={45}>45 minutos</option>
                  <option value={60}>60 minutos (estándar)</option>
                  <option value={90}>90 minutos</option>
                </Select>
                </StudioSelect>
              </Field>

              <Field
                label="Cupo flexible"
                htmlFor="edit-capacidad"
                labelAccessory={
                  <Checkbox
                    label="Sin límite"
                    checked={editSinLimite}
                    onChange={(e) => {
                      const sinLimite = e.target.checked;
                      setEditSinLimite(sinLimite);
                      if (!sinLimite && !editCapacidad) {
                        setEditCapacidad(6);
                      }
                    }}
                    data-testid="edit-class-unlimited-checkbox"
                  />
                }
              >
                {(control) =>
                  !editSinLimite ? (
                    <StudioInput
                      aria-label="Cupo máximo"
                      type="number"
                      min={1}
                      max={50}
                      value={String(editCapacidad ?? 6)}
                      onValueChange={(v) => setEditCapacidad(Number(v))}
                      className="w-full"
                      data-testid="edit-class-capacity"
                      required
                    >
                    <Input
                      {...control}
                      type="number"
                      variant="numeric"
                      min="1"
                      max="50"
                      value={editCapacidad ?? 6}
                      onChange={(e) => setEditCapacidad(Number(e.target.value))}
                      data-testid="edit-class-capacity"
                      required
                    />
                    </StudioInput>
                  ) : null
                }
              </Field>

              <Field
                label="Comentario para los alumnos (opcional)"
                htmlFor="edit-nota"
                counter={`${editNota.length}/${MAX_LARGO_NOTA_CLASE}`}
              >
                <Textarea
                  id="edit-nota"
                  rows={2}
                  maxLength={MAX_LARGO_NOTA_CLASE}
                  value={editNota}
                  onChange={(e) => setEditNota(e.target.value)}
                  placeholder="Ej: Hoy trabajamos circuito de piernas"
                  data-testid="edit-class-note"
                />
              </Field>
            </DialogBody>

            <DialogFooter>
              <StudioButton
                type="button"
                variant="outline"
                onClick={() => setEditDialogAbierto(false)}
                data-testid="edit-class-cancel-btn"
              >
                Cancelar
              </StudioButton>
              <StudioButton type="submit" loading={guardandoEdicion} data-testid="edit-class-submit">
                {guardandoEdicion ? "Guardando..." : "Listo · Guardar cambios"}
              </StudioButton>
            </DialogFooter>
          </form>
          </VidrioAlAbrir>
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
  /** Dentro de la hoja lateral el detalle va sin marco propio (K4 plana). */
  plano?: boolean;
  /** Con el vidrio prendido, el panel al lado de la grilla se puede cerrar (vuelve a la grilla sola). */
  onCerrar?: () => void;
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
    <Card
      variant={extras?.plano ? "flat" : "default"}
      className="space-y-4 p-4"
      data-testid="class-detail"
    >
      {/* Encabezado (objetivo Agenda.html): "Funcional · 18:00", fecha, duración y cupo */}
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className={extras?.onCerrar ? "s-t-bs m-0 flex items-center gap-2 text-foreground" : "s-t-bs m-0 text-foreground"}>
            {extras?.onCerrar && (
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
          {extras?.onCerrar && (
            <IconButton
              size="sm"
              className="ml-auto"
              onClick={extras.onCerrar}
              aria-label="Cerrar el detalle de la clase"
              data-testid="class-detail-close-btn"
            >
              <X className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
            </IconButton>
          )}
        </div>
        <p className="s-t-body m-0 text-muted-foreground">
          {new Date(seleccionada.inicio).toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "long" })} · {seleccionada.duracion_minutos} min ·{" "}
          {capacidad !== null ? `${ocupadosCount} de ${capacidad} cupos` : "cupo libre"}
        </p>
        <p className="s-t-body m-0 text-muted-foreground" data-testid="class-detail-coach">
          Entrenador a cargo: {extras?.entrenadorNombre ?? "Sin asignar"}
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
            onClick={() => abrirDialogoEditar?.(seleccionada)}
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
            onClick={() => void onReactivarClase?.(seleccionada.id)}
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
              onChange={(e) => extras?.onNotaChange?.(e.target.value)}
              placeholder="Ej: Hoy trabajamos circuito de piernas"
              data-testid="class-note-input"
            />
          </Field>
          <div className="flex justify-end">
            <StudioButton
              type="button"
              variant="outline"
              size="sm"
              disabled={!notaModificada}
              loading={extras?.guardandoNota}
              onClick={() => extras?.onGuardarNota?.()}
              data-testid="save-class-note-btn"
            >
              {extras?.guardandoNota ? "Guardando..." : "Guardar nota"}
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
                      <Button
                        variant="destructive-soft"
                        size="sm"
                        disabled={
                          accionEnCurso === r.id ||
                          !claseIniciada
                        }
                        loading={accionEnCurso === r.id}
                        aria-describedby={!claseIniciada ? ayudaAusenteId : undefined}
                        onClick={() => void marcarAusente?.(r.id)}
                        data-testid="mark-absent-btn"
                      >
                        Ausente
                      </Button>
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
                    onClick={() => void quitarAnotadoCoach?.(r.id)}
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
