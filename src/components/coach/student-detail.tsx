import type { HistoricalLoadEntry } from "@/types/historial";
import { ClasesFijasPanel } from "@/components/coach/clases-fijas-panel";
import { SparringAlumnoPanel } from "@/components/coach/sparring-alumno-panel";
import { ResetPasswordAlumno } from "@/components/coach/student-detail/reset-password-alumno";
import {
  type CanvasLayoutV2,
  guardarCanvasLayoutEntrenador,
  leerCanvasLayoutEntrenador,
  parsearCanvasLayout,
} from "@/lib/canvas-layout-entrenador";

const CANVAS_LAYOUT_DEBOUNCE_MS = 800;
import {
  TrendingUp,
  ClipboardList,
  Check,
  AlertTriangle,
  X,
  ArrowRightLeft,
  ArrowLeft,
  ArrowRight,
  Plus,
  MoreHorizontal,
  Tag,
  CreditCard,
  FileText,
  Eye,
  MessageSquare,
  Settings,
  LayoutGrid,
  RotateCcw,
  Timer,
  Activity,
  Dumbbell,
} from "@/components/ui/icons";
import { Dialog, DialogContent, DialogHeader, DialogBody, DialogFooter, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { OptionCardGroup, OptionCard } from "@/components/ui/option-card";
import { SettingRow } from "@/components/ui/setting-row";
import { IconButton } from "@/components/ui/icon-button";
import * as React from "react";
import { ViewTransition, addTransitionType } from "react";
import type {
  AlumnoCuestionarioInicial,
  Contratacion,
  DiaRutina,
  Ejercicio,
  EjercicioEnRutina,
  EstadoContratacion,
  EstadoCuenta,
  MedioPago,
  NivelVistaAlumno,
  Perfil,
  PlanEntrenamiento,
} from "@/types/database.types";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  StudioButton,
  StudioMenu,
  StudioMenuContent,
  StudioMenuItem,
  StudioMenuSeparator,
  StudioMenuTrigger,
  StudioTabs,
} from "@/components/coach/glass";
import { EditarPerfilHoja } from "@/components/coach/student-detail/editar-perfil-hoja";
import { AvisoBaja, DarDeBajaDialog } from "@/components/coach/student-detail/dar-de-baja";
import { estaDeBaja } from "@/lib/baja-alumno";
import { useCoachStudioStore, type CoachStudioTab } from "@/store/use-coach-studio";
import { supabase } from "@/lib/supabase/client";
import { reportarErrorApp } from "@/lib/reportar-error-app";
import {
  calculateStudentHealthScore,
  generateWhatsAppReactivationUrl,
} from "@/lib/strength-metrics";
import {
  ESTADO_CONTRATACION_LABEL,
  computeAnchoredRenewalDate,
  derivarContratacionDesdePerfil,
  derivarEstadoContratacion,
  toDateOnly,
} from "@/lib/contrataciones";
import {
  AVAILABLE_COACH_SENDERS,
  STAFF_COACH_FELIX,
  useChatStore,
} from "@/store/use-chat-store";
import { StudentPainAlerts } from "@/components/coach/student-pain-alerts";
import {
  dolorActivoToCriticalAlert,
  type CriticalAlert,
} from "@/components/coach/critical-alerts-data";
import type { DolorActivo, EstadoDolor } from "@/lib/dolor";
import { AdherenciaCard, type EstadoAdherencia } from "@/components/coach/adherencia-card";
import { armarAdherencia, type Adherencia } from "@/lib/adherencia";
import { useCobrosStore, vencimientoVisible } from "@/store/use-cobros-store";
import { ModalAsignarPlan } from "@/components/coach/modal-asignar-plan";
import { AgregarActividadModal } from "@/components/coach/agregar-actividad-modal";
import type { ActividadSelector } from "@/components/coach/actividades-frecuencia-selector";
import { derivarMembresiaPorActividad } from "@/lib/membresia-por-actividad";
import { ActivityLabels } from "@/components/coach/activity-labels";
import { derivarLabelsActividadAlumno } from "@/lib/alumno-actividades";
import { esUuid } from "@/lib/athlete/uuid";
import {
  IslaTimelineRibbon,
  IslaActivityFeed,
  IslaRoutineWorkbench,
  IslaMetricas1RM,
  IslaSaludAnamnesis,
  IslaAdministrativa,
  type ActivityFeedItem,
} from "@/components/coach/student-detail/islas";
import {
  derivarActividadFrecuencia,
  derivarEstadoPagoAlumno,
  derivarMontoSuscripcion,
  formatearDinero,
} from "@/lib/alumno-ficha";
import { EntrenadorApoyoPanel } from "@/components/coach/student-detail/entrenador-apoyo-panel";
import { PermisoMontosPanel } from "@/components/coach/student-detail/permiso-montos-panel";
import {
  esEntrenadorDeApoyo,
  puedeGestionarEntrenadorApoyo,
  puedeGestionarPermisoFinanciero,
  puedeVerFinanzas as calcularPuedeVerFinanzas,
} from "@/lib/entrenador-apoyo";
import { claveDia, ZONA_GIMNASIO } from "@/lib/clases";
import { resumenCuestionario } from "@/lib/cuestionario-inicial";
import { diasCalendarioAr } from "@/lib/fechas-ar";
import { etiquetaSuperserieDelDia, ordenarPorPlan } from "@/lib/superseries";

export interface StudentDetailProps {
  alumno: Perfil;
  activeTab: CoachStudioTab;
  onTabChange: (tab: CoachStudioTab) => void;
  onBack: () => void;
  rutinaActiva: PlanEntrenamiento | null;
  historialPlanes: PlanEntrenamiento[];
  dias: DiaRutina[];
  ejerciciosEnRutina: EjercicioEnRutina[];
  ejerciciosCatalogo: Ejercicio[];
  historialCargas?: HistoricalLoadEntry[];
  onOpenHistoricalLoads: () => void;
  onClonarUltimaRutina: (alumnoId: string) => Promise<unknown>;
  isOffline: boolean;
  contratacion?: Contratacion | null;
  onRegistrarRenovacion?: (input: {
    contratacion: Contratacion;
    monto: number;
    medioPago: MedioPago;
  }) => Promise<unknown>;
  onExtenderExcepcional?: (input: {
    contratacion: Contratacion;
    nuevaFechaFin: string;
    motivo: string;
  }) => Promise<unknown>;
  onOpenChat?: () => void;
  onActualizarNivelVista?: (
    alumnoId: string,
    nivel: NivelVistaAlumno,
  ) => Promise<unknown>;
  cuestionario?: AlumnoCuestionarioInicial | null;
  dolorActivo?: DolorActivo | null;
  onDolorEstadoChange?: (
    reporteId: string,
    nuevoEstado: EstadoDolor,
  ) => Promise<boolean | void> | void;
  onQuickSwap?: (alert: CriticalAlert) => void;
  onPreviewAthlete?: (alumno: Perfil) => void;
  onAssignRoutine?: (alumno: Perfil) => void;
  onEditProfile?: (alumno: Perfil) => void;
  onRegisterPayment?: (alumno: Perfil) => void;
  onExportStudentSheet?: (alumno: Perfil) => void;
  headerMenuOpen?: boolean;
  onHeaderMenuOpenChange?: (open: boolean) => void;
  currentUserId?: string | null;
  currentUserRole?: string | null;
  /** GOZS-1412: permiso financiero del perfil del usuario (`sync_studio.bloques.perfil.acceso_financiero`). */
  currentUserAccesoFinanciero?: boolean | null;
  onActualizarEntrenadorApoyo?: (
    alumnoId: string,
    profesorApoyoId: string | null,
  ) => Promise<{ ok: boolean; error?: string }>;
  /** GOZS-1412: el ADMIN habilita o revoca «Puede ver montos ($)» en el perfil de un entrenador. */
  onActualizarPermisoFinanciero?: (
    perfilId: string,
    permitido: boolean,
  ) => Promise<{ ok: boolean; error?: string }>;
  initialConfirmFinancieroOpen?: boolean;
}

/**
 * GOZS-1375 · Cascada de entrada de la ficha (13-transiciones-vista.css §4b). Solo durante `ficha-entra`
 * cada bloque toma su propio `view-transition-name` (`--s-vt-bloque`) y su paso (`data-vt-cascada`):
 * cabecera 0 → últimas sesiones 1 → rutina 2 → salud 3 → el resto 4. Se hace por CSS y no con un
 * <ViewTransition> por bloque porque los bloques viven dentro de la grilla y de un <div> que entra con
 * la ficha: un límite anidado debajo de un nodo que se inserta no dispara `enter`.
 */
function bloqueCascada(bloque: string, paso: 0 | 1 | 2 | 3 | 4) {
  return {
    "data-vt-cascada": paso,
    style: { "--s-vt-bloque": `s-vt-ficha-${bloque}` } as React.CSSProperties,
  };
}

/** GOZS-1375 · Tipo de la Transition con la que se revela un dato diferido de la ficha. */
export const TIPO_REVELA = "revela";

export function StudentDetail({
  alumno,
  activeTab,
  onTabChange,
  onBack,
  rutinaActiva,
  historialPlanes,
  dias,
  ejerciciosEnRutina,
  ejerciciosCatalogo,
  historialCargas,
  onOpenHistoricalLoads,
  onClonarUltimaRutina,
  isOffline,
  contratacion: contratacionProp,
  onRegistrarRenovacion,
  onExtenderExcepcional,
  onOpenChat,
  onActualizarNivelVista,
  cuestionario: cuestionarioProp,
  dolorActivo: dolorActivoProp = null,
  onDolorEstadoChange,
  onQuickSwap,
  onPreviewAthlete,
  onAssignRoutine,
  onEditProfile,
  onRegisterPayment,
  onExportStudentSheet,
  headerMenuOpen,
  onHeaderMenuOpenChange,
  currentUserId = null,
  currentUserRole = null,
  currentUserAccesoFinanciero = null,
  onActualizarEntrenadorApoyo,
  onActualizarPermisoFinanciero,
  initialConfirmFinancieroOpen = false,
}: StudentDetailProps) {
  const [isCloning, setIsCloning] = React.useState(false);
  const [errorAccion, setErrorAccion] = React.useState<string | null>(null);

  // Estado local sincronizado de entrenador de apoyo (GOZS-760)
  const [apoyoState, setApoyoState] = React.useState<{ profesor_apoyo_id: string | null }>({
    profesor_apoyo_id: alumno.profesor_apoyo_id ?? null,
  });

  React.useEffect(() => {
    setApoyoState({ profesor_apoyo_id: alumno.profesor_apoyo_id ?? null });
  }, [alumno.id, alumno.profesor_apoyo_id]);

  const alumnoConApoyo = React.useMemo<Perfil>(
    () => ({ ...alumno, profesor_apoyo_id: apoyoState.profesor_apoyo_id }),
    [alumno, apoyoState],
  );

  const viewerPermisos = React.useMemo(
    () => ({ userId: currentUserId, rol: currentUserRole, accesoFinanciero: currentUserAccesoFinanciero }),
    [currentUserId, currentUserRole, currentUserAccesoFinanciero],
  );
  // GOZS-1412: el permiso financiero es del perfil del usuario, no del alumno.
  const puedeVerFinanzas = calcularPuedeVerFinanzas(viewerPermisos);
  // GOZS-1412: baja, reactivación y membresía no dependen del permiso financiero (fn_proteger_campos_perfil
  // las deja a cualquier entrenador del alumno); un alumno nunca opera su propia cuenta.
  const puedeOperarCuenta = currentUserRole !== "ALUMNO";
  const gestionaPermisoMontos = puedeGestionarPermisoFinanciero(alumno, viewerPermisos);
  const [permisoMontos, setPermisoMontos] = React.useState(alumno.acceso_financiero === true);
  React.useEffect(() => {
    setPermisoMontos(alumno.acceso_financiero === true);
  }, [alumno.id, alumno.acceso_financiero]);
  const puedeGestionarApoyo = React.useMemo(
    () => puedeGestionarEntrenadorApoyo(alumnoConApoyo, viewerPermisos),
    [alumnoConApoyo, viewerPermisos],
  );
  const esApoyoViewer = React.useMemo(
    () => esEntrenadorDeApoyo(alumnoConApoyo, viewerPermisos),
    [alumnoConApoyo, viewerPermisos],
  );

  const actualizarEntrenadorApoyoStore = useCoachStudioStore((s) => s.actualizarEntrenadorApoyo);
  const actualizarPermisoFinancieroStore = useCoachStudioStore((s) => s.actualizarPermisoFinanciero);

  const handleAsignarEntrenadorApoyo = React.useCallback(
    async (profesorApoyoId: string) => {
      const fn = onActualizarEntrenadorApoyo ?? actualizarEntrenadorApoyoStore;
      const res = await fn(alumno.id, profesorApoyoId);
      if (res.ok) {
        setApoyoState({ profesor_apoyo_id: profesorApoyoId });
      }
      return res;
    },
    [alumno.id, onActualizarEntrenadorApoyo, actualizarEntrenadorApoyoStore],
  );

  const handleQuitarEntrenadorApoyo = React.useCallback(async () => {
    const fn = onActualizarEntrenadorApoyo ?? actualizarEntrenadorApoyoStore;
    const res = await fn(alumno.id, null);
    if (res.ok) {
      setApoyoState({ profesor_apoyo_id: null });
    }
    return res;
  }, [alumno.id, onActualizarEntrenadorApoyo, actualizarEntrenadorApoyoStore]);

  const handleCambiarPermisoMontos = React.useCallback(
    async (permitido: boolean) => {
      const fn = onActualizarPermisoFinanciero ?? actualizarPermisoFinancieroStore;
      const res = await fn(alumno.id, permitido);
      if (res.ok) setPermisoMontos(permitido);
      return res;
    },
    [alumno.id, onActualizarPermisoFinanciero, actualizarPermisoFinancieroStore],
  );

  const handleAsignarRutina = () => {
    if (onAssignRoutine) {
      onAssignRoutine(alumno);
    } else {
      onTabChange("rutina_actual");
    }
  };

  // GOZS-1374: «Editar perfil» abre la hoja propia salvo que el padre inyecte otra acción.
  const [editarPerfilAbierto, setEditarPerfilAbierto] = React.useState(false);
  const [darDeBajaAbierto, setDarDeBajaAbierto] = React.useState(false);
  const actualizarPerfilAlumno = useCoachStudioStore((s) => s.actualizarPerfilAlumno);
  const cambiarEstadoCuentaAlumno = useCoachStudioStore((s) => s.cambiarEstadoCuentaAlumno);
  const alumnoDeBaja = estaDeBaja(alumno);

  const handleEditarPerfil = () => {
    if (onEditProfile) {
      onEditProfile(alumno);
    } else {
      setEditarPerfilAbierto(true);
    }
  };

  const handleRegistrarPago = () => {
    if (!puedeVerFinanzas) return;
    if (onRegisterPayment) {
      onRegisterPayment(alumno);
    } else {
      handleAbrirDialogoPago();
    }
  };

  const handleExportarFicha = () => {
    if (onExportStudentSheet) {
      onExportStudentSheet(alumno);
    } else if (typeof window !== "undefined") {
      window.print();
    }
  };

  // Integración Chat GOZS (ADR-004)
  const { getConversation, transferirConversacion, staffCoaches, loadStaffCoaches } = useChatStore();
  const isLiveDatabase = useCoachStudioStore((s) => s.isLiveDatabase);
  const isLiveStudent = React.useMemo(
    () => isLiveDatabase || /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(alumno.id),
    [isLiveDatabase, alumno.id],
  );
  const chatConv = getConversation(alumno.id, alumno.nombre_completo);

  // TODO(OPT-04): pasar a la lista de staff del arranque (`sync_studio.staff`) cuando traiga el rol; hoy sin
  // rol un ADMIN figuraría como «Entrenador» en los selectores de transferencia y de apoyo (decisión del PM).
  React.useEffect(() => {
    if (isLiveStudent && staffCoaches.length === 0) {
      void loadStaffCoaches();
    }
  }, [isLiveStudent, staffCoaches.length, loadStaffCoaches]);

  const availableTransferCoaches = React.useMemo(() => {
    if (isLiveStudent) {
      return staffCoaches;
    }
    return AVAILABLE_COACH_SENDERS;
  }, [isLiveStudent, staffCoaches]);

  const [transferTargetCoachId, setTransferTargetCoachId] = React.useState<string>("");

  React.useEffect(() => {
    if (!transferTargetCoachId && availableTransferCoaches.length > 0) {
      setTransferTargetCoachId(
        availableTransferCoaches[1]?.id || availableTransferCoaches[0]?.id || "",
      );
    }
  }, [availableTransferCoaches, transferTargetCoachId]);
  const [transferMotivo, setTransferMotivo] = React.useState("");
  const [isTransferring, setIsTransferring] = React.useState(false);
  const [transferSuccess, setTransferSuccess] = React.useState<string | null>(null);
  const [transferError, setTransferError] = React.useState<string | null>(null);

  const [dolorLocal, setDolorLocal] = React.useState<DolorActivo | null>(
    dolorActivoProp ?? null,
  );
  const mutatedDolorIdRef = React.useRef<string | null>(null);
  const prevAlumnoIdDolorRef = React.useRef<string>(alumno.id);

  React.useEffect(() => {
    const alumnoCambio = prevAlumnoIdDolorRef.current !== alumno.id;
    prevAlumnoIdDolorRef.current = alumno.id;

    if (alumnoCambio) {
      mutatedDolorIdRef.current = null;
      setDolorLocal(dolorActivoProp ?? null);
      return;
    }

    if (dolorActivoProp) {
      setDolorLocal(dolorActivoProp);
      return;
    }

    setDolorLocal((prev) => {
      if (prev && mutatedDolorIdRef.current === prev.id) {
        return prev;
      }
      return null;
    });
  }, [alumno.id, dolorActivoProp]);

  const handleDolorEstadoChange = React.useCallback(
    async (reporteId: string, nuevoEstado: EstadoDolor) => {
      const prevDolor = dolorLocal;
      mutatedDolorIdRef.current = reporteId;
      setDolorLocal((prev) =>
        prev && prev.id === reporteId ? { ...prev, estado: nuevoEstado } : prev,
      );
      if (onDolorEstadoChange) {
        const res = await onDolorEstadoChange(reporteId, nuevoEstado);
        if (res === false) {
          setDolorLocal(prevDolor);
          return false;
        }
      }
      return true;
    },
    [dolorLocal, onDolorEstadoChange],
  );

  const chatActivePainAlert = React.useMemo<CriticalAlert | undefined>(() => {
    if (!dolorLocal || dolorLocal.estado === "RESUELTO") return undefined;
    return dolorActivoToCriticalAlert(dolorLocal, alumno.nombre_completo);
  }, [dolorLocal, alumno.nombre_completo]);

  const handleTransferirConversacion = async () => {
    setIsTransferring(true);
    setTransferSuccess(null);
    setTransferError(null);

    const targetCoach = availableTransferCoaches.find(
      (c) => c.id === transferTargetCoachId,
    );
    const targetNombre = targetCoach?.nombre || "Coach Asignado";

    try {
      const res = await transferirConversacion({
        conversacionId: chatConv.id,
        nuevoResponsableId: transferTargetCoachId,
        motivo: transferMotivo.trim() || undefined,
        alumnoId: alumno.id,
      });

      if (!res.success && res.error) {
        setTransferError(res.error);
      } else {
        setTransferSuccess(`Responsable actualizado a ${targetNombre}`);
        setTransferMotivo("");
        setTimeout(() => {
          setTransferSuccess(null);
        }, 3000);
      }
    } catch (err: any) {
      setTransferError(err?.message || "Error al transferir");
    } finally {
      setIsTransferring(false);
    }
  };

  const [nivelVista, setNivelVista] = React.useState<NivelVistaAlumno>(
    alumno.nivel_vista_alumno ?? "SIMPLE",
  );

  const effectiveHistorialCargas = React.useMemo(() => {
    return historialCargas && historialCargas.length > 0 ? historialCargas : [];
  }, [historialCargas]);

  // Feed de actividad con datos del alumno (sin eventos de ejemplo): sesiones registradas + dolor reportado
  const activityFeedItems = React.useMemo<ActivityFeedItem[]>(() => {
    const ahora = new Date();
    const etiqueta = (d: Date): Pick<ActivityFeedItem, "fechaGrupo" | "horaOFecha"> => {
      const dias = diasCalendarioAr(d, ahora) ?? 0;
      const hora = new Intl.DateTimeFormat("es-AR", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: ZONA_GIMNASIO,
      }).format(d);
      if (dias <= 0) return { fechaGrupo: "HOY", horaOFecha: `Hoy ${hora}` };
      if (dias === 1) return { fechaGrupo: "AYER", horaOFecha: "Ayer" };
      const dia = new Intl.DateTimeFormat("es-AR", {
        weekday: "short",
        timeZone: ZONA_GIMNASIO,
      })
        .format(d)
        .replace(".", "");
      if (dias < 7) return { fechaGrupo: "ESTA SEMANA", horaOFecha: dia.charAt(0).toUpperCase() + dia.slice(1) };
      const partes = new Intl.DateTimeFormat("es-AR", {
        day: "2-digit",
        month: "short",
        timeZone: ZONA_GIMNASIO,
      }).formatToParts(d);
      const dd = partes.find((p) => p.type === "day")?.value ?? "";
      const mmm = (partes.find((p) => p.type === "month")?.value ?? "").replace(".", "");
      return {
        fechaGrupo: "ANTERIORES",
        horaOFecha: `${dd} ${mmm}`.trim(),
      };
    };
    const eventos: Array<ActivityFeedItem & { ts: number }> = [];
    (effectiveHistorialCargas ?? []).forEach((entry, idx) => {
      const f = entry?.sesion?.fecha ? new Date(entry.sesion.fecha) : null;
      if (!f || Number.isNaN(f.getTime())) return;
      const top = entry.series?.length ? [...entry.series].sort((a, b) => b.peso_kg - a.peso_kg)[0] : null;
      eventos.push({
        id: `ses-${entry.sesion.id || idx}`,
        tipo: "sesion",
        titulo: "Sesión registrada",
        detalle: top
          ? `${top.ejercicioNombre} ${String(top.peso_kg).replace(".", ",")} kg × ${top.reps_hechas}`
          : `${entry.series?.length ?? 0} series`,
        ...etiqueta(f),
        ts: f.getTime(),
      });
    });
    if (chatActivePainAlert) {
      const f = new Date(chatActivePainAlert.fecha);
      const valida = !Number.isNaN(f.getTime());
      eventos.push({
        id: `dolor-${chatActivePainAlert.id}`,
        tipo: "molestia",
        titulo: "Reportó dolor",
        detalle: [chatActivePainAlert.zona, chatActivePainAlert.ejercicioNombre].filter(Boolean).join(" · "),
        ...(valida ? etiqueta(f) : { fechaGrupo: "HOY" as const, horaOFecha: chatActivePainAlert.fecha }),
        ts: valida ? f.getTime() : ahora.getTime(),
      });
    }
    return eventos
      .sort((a, b) => b.ts - a.ts)
      .slice(0, 6)
      .map(({ ts: _ts, ...e }) => e);
  }, [effectiveHistorialCargas, chatActivePainAlert]);

  const [cuestionario, setCuestionario] = React.useState<AlumnoCuestionarioInicial | null>(
    cuestionarioProp ?? null,
  );
  const [cuestionarioError, setCuestionarioError] = React.useState<string | null>(null);
  // GOZS-1495: el dataset de Studio (RPC y directorio) no trae la bandera; se confirma en perfiles.
  const [cuestionarioRequerido, setCuestionarioRequerido] = React.useState(alumno.cuestionario_requerido === true);
  const [isUpdatingNivel, setIsUpdatingNivel] = React.useState(false);
  const [errorNivelVista, setErrorNivelVista] = React.useState<string | null>(null);

  const storeSustituciones = useCoachStudioStore((s) => s.sustituciones);
  const catalogoCompleto = useCoachStudioStore((s) => s.ejercicios);
  const openChatForAlumno = useCoachStudioStore((s) => s.openChatForAlumno);
  const alumnoSustituciones = storeSustituciones.filter((s) => {
    if (rutinaActiva && s.plan_id === rutinaActiva.id) return true;
    return historialPlanes.some((p) => p.id === s.plan_id);
  });

  React.useEffect(() => {
    setNivelVista(alumno.nivel_vista_alumno ?? "SIMPLE");
  }, [alumno.id, alumno.nivel_vista_alumno]);

  // OPT-03: el cuestionario y la bandera del perfil llegan en `ficha_alumno` (lo pide la vista de Studio
  // al abrir la ficha). La ficha ya no los consulta por su cuenta.
  const fichaBloques = useCoachStudioStore((s) => s.fichaAlumno[alumno.id]);
  const reintentarFicha = React.useCallback(() => {
    void useCoachStudioStore.getState().cargarFichaAlumno(alumno.id);
  }, [alumno.id]);
  const estadoFicha = fichaBloques?.estado;
  const cuestionarioFicha = fichaBloques?.cuestionario;
  const requeridoFicha = fichaBloques?.cuestionarioRequerido;
  React.useEffect(() => {
    setCuestionarioRequerido(alumno.cuestionario_requerido === true);
    if (cuestionarioProp !== undefined) {
      setCuestionario(cuestionarioProp);
      setCuestionarioError(null);
      return;
    }
    if (!estadoFicha) {
      setCuestionario(null);
      setCuestionarioError(null);
      return;
    }
    // Mientras se relee se sigue mostrando lo que había.
    if (estadoFicha === "cargando") return;
    if (estadoFicha === "error") {
      // G12: con alumno real, un fallo de lectura no se disfraza de "cuestionario pendiente".
      const mensaje = "No pudimos cargar el cuestionario inicial del alumno.";
      setCuestionario(null);
      setCuestionarioError(mensaje);
      void reportarErrorApp({
        contexto: "coach.student_detail.cuestionario",
        mensajeHumano: mensaje,
        error: new Error("ficha_alumno falló"),
        payloadResumen: { alumno_id: alumno.id },
      });
      return;
    }
    setCuestionarioError(null);
    setCuestionario(cuestionarioFicha ?? null);
    // Sin cuestionario: ¿lo pidió el coach en el alta? Si el perfil no lo informa, queda lo que trajo el directorio.
    if (typeof requeridoFicha === "boolean") setCuestionarioRequerido(requeridoFicha);
  }, [alumno.id, alumno.cuestionario_requerido, cuestionarioProp, estadoFicha, cuestionarioFicha, requeridoFicha]);

  // GOZS-163 (§5): calendario de adherencia. Lee registro_sesiones del alumno con el
  // cliente del coach (RLS lo permite) y arma el modelo con la función pura.
  // OPT-11 (d): el efecto guarda las fechas crudas; el modelo se arma en un memo. Así la llegada de
  // los días de rutina (cambia el objetivo) recalcula sin repetir las lecturas de registro_sesiones.
  const [fuenteAdherencia, setFuenteAdherencia] = React.useState<{
    sesiones: { fecha: string }[];
    primeraSesion: string | null;
  } | null>(null);
  const [estadoAdherencia, setEstadoAdherencia] =
    React.useState<EstadoAdherencia>("cargando");
  const objetivoAdherencia = rutinaActiva
    ? dias.filter((d) => d.plan_id === rutinaActiva.id).length
    : null;
  const adherencia = React.useMemo<Adherencia | null>(
    () =>
      fuenteAdherencia
        ? armarAdherencia(fuenteAdherencia.sesiones, new Date(), objetivoAdherencia, fuenteAdherencia.primeraSesion)
        : null,
    [fuenteAdherencia, objetivoAdherencia],
  );

  // OPT-03: las fechas llegan en el bloque `adherencia` de `ficha_alumno`; la ficha no lee registro_sesiones.
  const adherenciaFicha = fichaBloques?.adherencia;
  // OPT-03: totales y marcas de todo el historial (servidor); sin ficha en vivo quedan undefined y cada
  // isla cuenta lo cargado.
  const totalSesionesFicha = fichaBloques?.totalSesiones;
  const marcasFicha = fichaBloques?.marcas;
  const mejorPesoGlobalFicha = React.useMemo(
    () => (marcasFicha ? Math.max(0, ...marcasFicha.mejores.map((m) => m.peso_kg)) : undefined),
    [marcasFicha],
  );
  React.useEffect(() => {
    // GOZS-1375: el dato llega dentro de una Transition (tipo `revela`) para que el <ViewTransition
    // update> de la tarjeta funda el esqueleto en el contenido. Un setState suelto cambia sin animar.
    function revelarAdherencia(
      data: { sesiones: { fecha: string }[]; primeraSesion: string | null } | null,
      estado: EstadoAdherencia,
    ) {
      React.startTransition(() => {
        addTransitionType(TIPO_REVELA);
        if (data) setFuenteAdherencia(data);
        setEstadoAdherencia(estado);
      });
    }
    if (!isLiveDatabase) {
      // Sin base en vivo (demo o vista suelta) se arma con el historial que recibió la ficha.
      const sesiones = historialCargas ? historialCargas.map((e) => ({ fecha: e.sesion.fecha })) : [];
      revelarAdherencia({ sesiones, primeraSesion: sesiones[sesiones.length - 1]?.fecha ?? null }, "listo");
      return;
    }
    if (!estadoFicha) {
      setFuenteAdherencia(null);
      setEstadoAdherencia("cargando");
      return;
    }
    if (estadoFicha === "error") {
      revelarAdherencia(null, "error");
      return;
    }
    if (!adherenciaFicha) {
      if (estadoFicha === "cargando") setEstadoAdherencia("cargando");
      return;
    }
    const sesiones = adherenciaFicha.fechas.map((fecha) => ({ fecha }));
    revelarAdherencia(
      { sesiones, primeraSesion: adherenciaFicha.primera ?? sesiones[sesiones.length - 1]?.fecha ?? null },
      "listo",
    );
    // historialCargas solo alimenta el modo sin base: no hace falta re-ejecutar cuando pagina.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alumno.id, isLiveDatabase, estadoFicha, adherenciaFicha]);

  const handleToggleNivelVista = async (nuevoNivel: NivelVistaAlumno) => {
    if (nuevoNivel === nivelVista) return;
    const nivelAnterior = nivelVista;
    setErrorNivelVista(null);
    setNivelVista(nuevoNivel);
    setIsUpdatingNivel(true);
    try {
      if (onActualizarNivelVista) {
        const ok = await onActualizarNivelVista(alumno.id, nuevoNivel);
        if (ok === false) {
          throw new Error("No se pudo guardar, intentá de nuevo");
        }
      } else if (supabase) {
        const { error } = await supabase
          .from("perfiles")
          .update({ nivel_vista_alumno: nuevoNivel })
          .eq("id", alumno.id);
        if (error) {
          throw error;
        }
      }
    } catch {
      setNivelVista(nivelAnterior);
      setErrorNivelVista("No se pudo guardar, intentá de nuevo");
    } finally {
      setIsUpdatingNivel(false);
    }
  };

  const getPaymentBadge = (estado: Perfil["estado_membresia"]) => {
    switch (estado) {
      case "ACTIVA":
        return <Badge variant="success">Al día</Badge>;
      case "PENDIENTE":
        return <Badge variant="warning">Pago pendiente</Badge>;
      case "INACTIVA":
        return <Badge variant="secondary">Inactivo</Badge>;
      case "BAJA":
        return <Badge variant="destructive">Baja</Badge>;
      default:
        return <Badge variant="outline">{estado}</Badge>;
    }
  };

  const getPlanBadge = (
    estado: PlanEntrenamiento["estado"],
    fechaFin?: string | null,
  ) => {
    if (fechaFin && new Date(fechaFin).getTime() < Date.now()) {
      return <Badge variant="destructive">VENCIDO</Badge>;
    }
    switch (estado) {
      case "ACTIVO":
        return <Badge variant="success">ACTIVO</Badge>;
      case "INACTIVO":
        return <Badge variant="secondary">INACTIVO</Badge>;
      case "BORRADOR":
        return <Badge variant="warning">BORRADOR</Badge>;
      default:
        return <Badge variant="outline">{estado}</Badge>;
    }
  };

  const getContratacionBadge = (estado: EstadoContratacion) => {
    const label = ESTADO_CONTRATACION_LABEL[estado];
    switch (estado) {
      case "VIGENTE":
        return <Badge variant="success">{label}</Badge>;
      case "POR_VENCER":
        return <Badge variant="warning">{label}</Badge>;
      case "VENCIDA":
        return <Badge variant="destructive">{label}</Badge>;
      case "EN_PAUSA":
        return <Badge variant="secondary">{label}</Badge>;
      case "PENDIENTE_RENOVACION":
        return <Badge variant="warning">{label}</Badge>;
      default:
        return <Badge variant="outline">{estado}</Badge>;
    }
  };

  const getCuentaBadge = (estado: EstadoCuenta) => {
    switch (estado) {
      case "ACTIVO":
        return <Badge variant="success">Activo</Badge>;
      case "SUSPENDIDO":
        return <Badge variant="warning">Suspendido</Badge>;
      case "BAJA_ADMINISTRATIVA":
        return <Badge variant="destructive">Baja administrativa</Badge>;
      default:
        return <Badge variant="outline">{estado}</Badge>;
    }
  };

  // Contratación (ADR-001): si el padre no la inyecta, se deriva del perfil sin
  // inventar datos fuera del esquema generado por @backend-eng.
  const contratacion = React.useMemo(() => {
    if (contratacionProp) return contratacionProp;
    const base = derivarContratacionDesdePerfil(alumno);
    // Si el alumno no tiene fecha_vencimiento_cuota explícita pero tiene rutinaActiva con fecha_fin, sincronizar
    if (!alumno.fecha_vencimiento_cuota && rutinaActiva?.fecha_fin) {
      const finDate = rutinaActiva.fecha_fin.slice(0, 10);
      return {
        ...base,
        fecha_fin: finDate,
        dia_vencimiento: toDateOnly(finDate).getUTCDate(),
        estado: derivarEstadoContratacion(finDate, 5),
      };
    }
    return base;
  }, [contratacionProp, alumno, rutinaActiva]);

  const estadoCuenta: EstadoCuenta =
    alumno.estado_cuenta ??
    (alumno.estado_membresia === "BAJA"
      ? "BAJA_ADMINISTRATIVA"
      : alumno.estado_membresia === "INACTIVA"
      ? "SUSPENDIDO"
      : "ACTIVO");

  // Fecha de corte anclada que resultará de la próxima renovación ("no se corre
  // la fecha": mantiene el día de vencimiento original).
  const proximaFechaAnclada = computeAnchoredRenewalDate(
    contratacion.fecha_fin,
    contratacion.dia_vencimiento,
  );

  const [renovMedio, setRenovMedio] = React.useState<MedioPago>("TRANSFERENCIA");
  const [renovMonto, setRenovMonto] = React.useState("");
  const [isRenovando, setIsRenovando] = React.useState(false);
  const [extFecha, setExtFecha] = React.useState("");
  const [extMotivo, setExtMotivo] = React.useState("");
  const [isExtendiendoExc, setIsExtendiendoExc] = React.useState(false);

  // GOZS-247 + GOZS-1102: Integración con Cobros Store y v_estado_alumno
  const cobros = useCobrosStore((s) => s.cobros);
  const registrarPagoStore = useCobrosStore((s) => s.registrarPago);
  const estadosAlumnoStudio = useCoachStudioStore((s) => s.estadosAlumno);
  const hoyIsoAr = React.useMemo(() => claveDia(new Date()), []);

  const estadoAlumnoVista = React.useMemo(
    () => estadosAlumnoStudio?.find((e) => e.alumno_id === alumno.id) ?? null,
    [estadosAlumnoStudio, alumno.id],
  );

  const cobroItem = React.useMemo(() => {
    const delAlumno = cobros.filter(
      (c) => c.alumnoId === alumno.id || c.contratacionId === contratacion.id,
    );
    if (delAlumno.length === 0) return null;
    const esVenc = (c: (typeof delAlumno)[number]) =>
      c.estado === "VENCIDO" ||
      (Boolean(c.fechaVencimiento) && c.fechaVencimiento.slice(0, 10) < hoyIsoAr && c.estado !== "PAGADO");
    return (
      delAlumno.find(esVenc) ??
      delAlumno.find((c) => c.estado === "PENDIENTE") ??
      delAlumno[0] ??
      null
    );
  }, [cobros, alumno.id, contratacion.id, hoyIsoAr]);

  const historialCobros = React.useMemo(
    () =>
      cobros
        .filter((c) => c.alumnoId === alumno.id)
        .sort((a, b) => b.fechaVencimiento.localeCompare(a.fechaVencimiento)),
    [cobros, alumno.id],
  );

  const [pagoRegistradoEnSesion, setPagoRegistradoEnSesion] = React.useState(false);
  const [isRegistrandoPago, setIsRegistrandoPago] = React.useState(false);
  const [avisoPago, setAvisoPago] = React.useState<string | null>(null);

  // Multiactividad y asignación de planes (GOZS-362 / GOZS-642)
  const contratacionesStudio = useCoachStudioStore((s) => s.contrataciones);
  const alumnoActividadesStudio = useCoachStudioStore((s) => s.alumnoActividades);
  const vincularPlanMembresiaAlumno = useCoachStudioStore((s) => s.vincularPlanMembresiaAlumno);
  const planesCobros = useCobrosStore((s) => s.planes);
  const [modalAsignarPlanAbierto, setModalAsignarPlanAbierto] = React.useState(false);
  const [modalAgregarActividadAbierto, setModalAgregarActividadAbierto] = React.useState(false);

  const contratacionesRealesAlumno = React.useMemo(
    () =>
      contratacionesStudio.filter(
        (c) => c.alumno_id === alumno.id && c.estado !== "VENCIDA",
      ),
    [contratacionesStudio, alumno.id],
  );

  const todasContratacionesAlumno = React.useMemo(() => {
    if (contratacionesRealesAlumno.length > 0) return contratacionesRealesAlumno;
    if (contratacionProp) return [contratacionProp];
    if (!isLiveDatabase && !esUuid(alumno.id)) return [contratacion];
    return [];
  }, [contratacionesRealesAlumno, contratacionProp, isLiveDatabase, alumno.id, contratacion]);

  // GOZS-1586: una fila por suscripción (actividad) con su vencimiento.
  const membresiaPorActividad = React.useMemo(
    () => derivarMembresiaPorActividad(todasContratacionesAlumno, cobros, planesCobros),
    [todasContratacionesAlumno, cobros, planesCobros],
  );
  const actividadesContratadas = React.useMemo(
    () =>
      membresiaPorActividad
        .map((m) => m.actividad)
        .filter((a): a is ActividadSelector => a === "FUNCIONAL" || a === "BOXEO" || a === "RUTINAS"),
    [membresiaPorActividad],
  );

  const tienePlanComercialReal = Boolean(
    cobroItem || contratacionProp || contratacionesRealesAlumno.length > 0,
  );

  const labelsActividad = React.useMemo(() => {
    const planesActivosAlumno = [
      ...(rutinaActiva ? [rutinaActiva] : []),
      ...historialPlanes,
    ];
    return derivarLabelsActividadAlumno({
      alumnoId: alumno.id,
      alumnoActividades: alumnoActividadesStudio,
      contrataciones: contratacionesRealesAlumno,
      planes: planesActivosAlumno,
      planesMembresia: planesCobros,
    });
  }, [
    alumno.id,
    alumnoActividadesStudio,
    contratacionesRealesAlumno,
    rutinaActiva,
    historialPlanes,
    planesCobros,
  ]);

  const actividadFrecuencia = React.useMemo(() => {
    return derivarActividadFrecuencia({
      contratacion,
      rutinaActiva,
      cobroItem,
    });
  }, [contratacion, rutinaActiva, cobroItem]);

  // GOZS-1095 (B2) + GOZS-1102 (B-N2): fuente comercial unificada entre header e isla Membresía.
  const sinPlanComercialReal =
    (isLiveStudent && !tienePlanComercialReal) ||
    (!tienePlanComercialReal && estadoAlumnoVista?.estado === "SIN_CONTRATACION");
  const estadoPagoInfo = React.useMemo(() => {
    const base = derivarEstadoPagoAlumno({
      cobroItem,
      contratacion: sinPlanComercialReal ? null : contratacion,
      alumno: sinPlanComercialReal ? null : alumno,
      pagoRegistradoEnSesion,
    });
    if (pagoRegistradoEnSesion || cobroItem || sinPlanComercialReal || !estadoAlumnoVista) {
      return base;
    }
    if (estadoAlumnoVista.estado === "VENCIDA") {
      return {
        pago: false,
        estado: "VENCIDO" as const,
        etiquetaPrincipal: "No pagó",
        etiquetaDetalle: "Vencido",
      };
    }
    if (estadoAlumnoVista.estado === "PENDIENTE") {
      return {
        pago: false,
        estado: "PENDIENTE" as const,
        etiquetaPrincipal: "No pagó",
        etiquetaDetalle: "Pendiente de pago",
      };
    }
    return base;
  }, [cobroItem, contratacion, alumno, pagoRegistradoEnSesion, sinPlanComercialReal, estadoAlumnoVista]);

  const headerPaymentBadge = React.useMemo(() => {
    if (sinPlanComercialReal) {
      return <Badge variant="outline" data-testid="badge-sin-plan">Sin plan</Badge>;
    }
    if (alumno.estado_membresia === "BAJA" || alumno.estado_membresia === "INACTIVA") {
      return getPaymentBadge(alumno.estado_membresia);
    }
    if (pagoRegistradoEnSesion) {
      return <Badge variant="success">Al día</Badge>;
    }
    if (cobroItem) {
      const esVenc =
        cobroItem.estado === "VENCIDO" ||
        (Boolean(cobroItem.fechaVencimiento) &&
          cobroItem.fechaVencimiento.slice(0, 10) < hoyIsoAr &&
          cobroItem.estado !== "PAGADO");
      if (esVenc) {
        return <Badge variant="destructive">Vencida</Badge>;
      }
      if (cobroItem.estado === "PENDIENTE") {
        return <Badge variant="warning">Pago pendiente</Badge>;
      }
    }
    if (estadoAlumnoVista) {
      if (estadoAlumnoVista.estado === "VENCIDA") {
        return <Badge variant="destructive">Vencida</Badge>;
      }
      if (estadoAlumnoVista.estado === "PENDIENTE") {
        return <Badge variant="warning">Pago pendiente</Badge>;
      }
      if (estadoAlumnoVista.estado === "EN_PAUSA") {
        return <Badge variant="warning">En pausa</Badge>;
      }
      if (estadoAlumnoVista.estado === "SIN_CONTRATACION") {
        return <Badge variant="outline" data-testid="badge-sin-plan">Sin plan</Badge>;
      }
      if (estadoAlumnoVista.al_dia === true) {
        return <Badge variant="success">Al día</Badge>;
      }
    }
    if (cobroItem?.estado === "PAGADO") {
      return <Badge variant="success">Al día</Badge>;
    }
    return getPaymentBadge(alumno.estado_membresia);
  }, [sinPlanComercialReal, alumno.estado_membresia, pagoRegistradoEnSesion, cobroItem, hoyIsoAr, estadoAlumnoVista]);

  const montoSuscripcion = React.useMemo(() => {
    return derivarMontoSuscripcion({
      cobroItem,
      contratacion,
    });
  }, [cobroItem, contratacion]);

  const dialogoPagoRef = React.useRef<HTMLDialogElement>(null);
  const [modalMonto, setModalMonto] = React.useState<number>(montoSuscripcion.monto);
  const [modalMedio, setModalMedio] = React.useState<MedioPago>("TRANSFERENCIA");
  const [modalNota, setModalNota] = React.useState<string>("");

  React.useEffect(() => {
    setModalMonto(montoSuscripcion.monto);
  }, [montoSuscripcion.monto]);

  const handleAbrirDialogoPago = () => {
    if (!puedeVerFinanzas) return;
    setModalMonto(montoSuscripcion.monto);
    setModalMedio("TRANSFERENCIA");
    setModalNota("");
    dialogoPagoRef.current?.showModal();
  };

  const handleCerrarDialogoPago = () => {
    dialogoPagoRef.current?.close();
  };

  const handleConfirmarRegistroPago = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setIsRegistrandoPago(true);
    setAvisoPago(null);
    try {
      if (onRegistrarRenovacion) {
        // La RPC renovar_contratacion crea la cuota, registra el pago y extiende, todo en una transacción.
        await onRegistrarRenovacion({
          contratacion,
          monto: modalMonto,
          medioPago: modalMedio,
        });
      } else if (cobroItem) {
        await registrarPagoStore({
          contratacionId: cobroItem.contratacionId,
          monto: modalMonto,
          montoLista: cobroItem.montoLista,
          medioPago: modalMedio === "EFECTIVO" ? "EFECTIVO" : "TRANSFERENCIA",
          notas: modalNota.trim() || undefined,
        });
      }

      setPagoRegistradoEnSesion(true);
      setAvisoPago(`Pago de ${formatearDinero(modalMonto)} registrado con éxito.`);
      dialogoPagoRef.current?.close();
    } catch {
      setAvisoPago("No se pudo registrar el pago. Intentá nuevamente.");
    } finally {
      setIsRegistrandoPago(false);
    }
  };

  const formatFecha = (iso: string) => {
    const parsed = new Date(iso);
    if (Number.isNaN(parsed.getTime())) return iso;
    return parsed.toLocaleDateString("es-AR", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
  };

  const handleRegistrarRenovacion = async () => {
    if (!onRegistrarRenovacion) return;
    setIsRenovando(true);
    setErrorAccion(null);
    try {
      const monto = Number.parseFloat(renovMonto);
      await onRegistrarRenovacion({
        contratacion,
        monto: Number.isFinite(monto) ? monto : 0,
        medioPago: renovMedio,
      });
      setRenovMonto("");
    } catch (e) {
      setErrorAccion(e instanceof Error ? e.message : "No se pudo completar la acción. Intenta de nuevo.");
    } finally {
      setIsRenovando(false);
    }
  };

  const handleExtenderExcepcional = async () => {
    if (!onExtenderExcepcional) return;
    if (!extFecha || !extMotivo.trim()) return;
    setIsExtendiendoExc(true);
    setErrorAccion(null);
    try {
      await onExtenderExcepcional({
        contratacion,
        nuevaFechaFin: extFecha,
        motivo: extMotivo.trim(),
      });
      setExtFecha("");
      setExtMotivo("");
    } catch (e) {
      setErrorAccion(e instanceof Error ? e.message : "No se pudo completar la acción. Intenta de nuevo.");
    } finally {
      setIsExtendiendoExc(false);
    }
  };

  const handleClonar = async () => {
    setIsCloning(true);
    setErrorAccion(null);
    try {
      await onClonarUltimaRutina(alumno.id);
    } catch (e) {
      setErrorAccion(e instanceof Error ? e.message : "No se pudo completar la acción. Intenta de nuevo.");
    } finally {
      setIsCloning(false);
    }
  };

  const cuotaScore =
    alumno.estado_membresia === "ACTIVA"
      ? 100
      : alumno.estado_membresia === "PENDIENTE"
      ? 50
      : 15;
  const healthScore = calculateStudentHealthScore({
    adherencia: rutinaActiva ? 90 : 35,
    frecuencia: rutinaActiva ? 85 : 40,
    interaccionChat: 75,
    estadoCuota: cuotaScore,
  });

  const whatsappUrl = generateWhatsAppReactivationUrl({
    phone: alumno.telefono,
    studentName: alumno.nombre_completo,
    daysInactive: rutinaActiva ? 4 : 8,
    routineName: rutinaActiva?.nombre,
  });

  const currentPlanDias = rutinaActiva
    ? dias.filter((d) => d.plan_id === rutinaActiva.id)
    : [];


  // Canvas State & Persistence v2 (GOZS-395 / Issue #355 / Página 5 PDF)
  const coachId = (alumno as any).entrenador_id || (alumno as any).coach_id || "default";
  const storageKey = `gozster_canvas_layout_${coachId}`;
  const storageKeyV1 = `gozster_canvas_layout_${coachId}`;
  const storageKeyV2 = `gozster_canvas_layout_v2_${coachId}`;

  const [isPersonalizing, setIsPersonalizing] = React.useState(false);
  const isCanvasMode = isPersonalizing;
  const setIsCanvasMode = setIsPersonalizing;

  const [liveAnnouncement, setLiveAnnouncement] = React.useState("");
  const announce = React.useCallback((message: string) => {
    setLiveAnnouncement(message);
  }, []);

  interface LayoutColumns {
    left: string[];
    right: string[];
  }

  const DEFAULT_LAYOUT_COLUMNS_V2: LayoutColumns = {
    left: ["routine_workbench", "metricas_1rm"],
    right: ["salud_anamnesis", "activity_feed", "administracion"],
  };

  const DEFAULT_ISLAND_ORDER = [
    "timeline",
    "routine_workbench",
    "metricas_1rm",
    "salud_anamnesis",
    "activity_feed",
    "administracion",
  ];

  interface CanvasRow {
    id: string;
    items: string[];
    widths?: Record<string, number>;
  }

  const DEFAULT_CANVAS_ROWS: CanvasRow[] = [
    { id: "row-timeline", items: ["timeline"] },
    { id: "row-left", items: ["routine_workbench", "metricas_1rm"] },
    { id: "row-right", items: ["salud_anamnesis", "activity_feed", "administracion"] },
  ];

  const [layoutColumns, setLayoutColumns] = React.useState<LayoutColumns>(DEFAULT_LAYOUT_COLUMNS_V2);

  const canvasRows = React.useMemo<CanvasRow[]>(() => [
    { id: "row-timeline", items: ["timeline"] },
    { id: "row-left", items: layoutColumns.left },
    { id: "row-right", items: layoutColumns.right },
  ], [layoutColumns]);

  const setCanvasRows = React.useCallback((rowsOrUpdater: CanvasRow[] | ((prev: CanvasRow[]) => CanvasRow[])) => {
    if (typeof rowsOrUpdater === "function") {
      const nextRows = rowsOrUpdater(canvasRows);
      const leftRow = nextRows.find((r) => r.id === "row-left" || r.id.includes("left"));
      const rightRow = nextRows.find((r) => r.id === "row-right" || r.id.includes("right"));
      setLayoutColumns({
        left: leftRow ? leftRow.items : DEFAULT_LAYOUT_COLUMNS_V2.left,
        right: rightRow ? rightRow.items : DEFAULT_LAYOUT_COLUMNS_V2.right,
      });
    } else {
      const leftRow = rowsOrUpdater.find((r) => r.id === "row-left" || r.id.includes("left"));
      const rightRow = rowsOrUpdater.find((r) => r.id === "row-right" || r.id.includes("right"));
      setLayoutColumns({
        left: leftRow ? leftRow.items : DEFAULT_LAYOUT_COLUMNS_V2.left,
        right: rightRow ? rightRow.items : DEFAULT_LAYOUT_COLUMNS_V2.right,
      });
    }
  }, [canvasRows]);

  const islandOrder = React.useMemo(
    () => ["timeline", ...layoutColumns.left, ...layoutColumns.right],
    [layoutColumns]
  );


  const [collapsedIslands, setCollapsedIslands] = React.useState<Record<string, boolean>>({
    timeline: false,
    activity_feed: false,
    routine_workbench: false,
    metricas_1rm: false,
    salud_anamnesis: false,
    administracion: false,
  });
  const [visibleIslands, setVisibleIslands] = React.useState<Record<string, boolean>>({
    timeline: true,
    activity_feed: true,
    routine_workbench: true,
    metricas_1rm: true,
    salud_anamnesis: true,
    administracion: true,
  });
  const [isConfigModalOpen, setIsConfigModalOpen] = React.useState(false);
  const [filtroRutinaRegistros, setFiltroRutinaRegistros] = React.useState<"TODAS" | "ACTUAL" | "PASADAS">("TODAS");

  // GOZS-1590: el layout persiste por entrenador en la DB (debounce); localStorage es solo caché.
  const guardadoPendienteRef = React.useRef<CanvasLayoutV2 | null>(null);
  const guardadoTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const layoutTocadoRef = React.useRef(false);
  const enviarGuardadoPendiente = React.useCallback(() => {
    if (guardadoTimerRef.current) clearTimeout(guardadoTimerRef.current);
    guardadoTimerRef.current = null;
    const pendiente = guardadoPendienteRef.current;
    guardadoPendienteRef.current = null;
    if (pendiente) void guardarCanvasLayoutEntrenador(pendiente);
  }, []);
  const programarGuardadoRemoto = React.useCallback(
    (payload: CanvasLayoutV2) => {
      layoutTocadoRef.current = true;
      guardadoPendienteRef.current = payload;
      if (guardadoTimerRef.current) clearTimeout(guardadoTimerRef.current);
      guardadoTimerRef.current = setTimeout(enviarGuardadoPendiente, CANVAS_LAYOUT_DEBOUNCE_MS);
    },
    [enviarGuardadoPendiente]
  );
  // Al salir de la ficha, lo pendiente se envía en el momento.
  React.useEffect(() => enviarGuardadoPendiente, [enviarGuardadoPendiente]);

  const saveLayoutToStorage = React.useCallback(
    (
      columnsOrRows: LayoutColumns | CanvasRow[],
      collapsed: Record<string, boolean>,
      feedRail: boolean,
      visible?: Record<string, boolean>
    ) => {
      const cols: LayoutColumns = Array.isArray(columnsOrRows)
        ? {
            left: columnsOrRows.find((r) => r.id === "row-left")?.items ?? DEFAULT_LAYOUT_COLUMNS_V2.left,
            right: columnsOrRows.find((r) => r.id === "row-right")?.items ?? DEFAULT_LAYOUT_COLUMNS_V2.right,
          }
        : columnsOrRows;
      const payload: CanvasLayoutV2 = {
        version: 2,
        leftColumn: cols.left,
        rightColumn: cols.right,
        order: ["timeline", ...cols.left, ...cols.right],
        collapsed,
        feedRail,
        visible: visible ?? visibleIslands,
      };
      if (typeof window !== "undefined" && window.localStorage) {
        try {
          localStorage.setItem(storageKeyV2, JSON.stringify(payload));
        } catch {
          // Fallback silencioso
        }
      }
      programarGuardadoRemoto(payload);
    },
    [storageKeyV2, visibleIslands, programarGuardadoRemoto]
  );

  const resetLayout = () => {
    setLayoutColumns(DEFAULT_LAYOUT_COLUMNS_V2);
    setCollapsedIslands({
      timeline: false,
      activity_feed: false,
      routine_workbench: false,
      metricas_1rm: false,
      salud_anamnesis: false,
      administracion: false,
    });
    setVisibleIslands({
      timeline: true,
      activity_feed: true,
      routine_workbench: true,
      metricas_1rm: true,
      salud_anamnesis: true,
      administracion: true,
    });
    setIsFeedRailCollapsed(false);
    if (typeof window !== "undefined" && window.localStorage) {
      try {
        localStorage.removeItem(storageKeyV2);
        localStorage.removeItem(storageKeyV1);
      } catch {}
    }
    // GOZS-1590: el default también se guarda en la DB; si no, la próxima carga traería el anterior.
    programarGuardadoRemoto({
      version: 2,
      leftColumn: DEFAULT_LAYOUT_COLUMNS_V2.left,
      rightColumn: DEFAULT_LAYOUT_COLUMNS_V2.right,
      order: DEFAULT_ISLAND_ORDER,
      collapsed: Object.fromEntries(DEFAULT_ISLAND_ORDER.map((id) => [id, false])),
      visible: Object.fromEntries(DEFAULT_ISLAND_ORDER.map((id) => [id, true])),
      feedRail: false,
    });
    announce("Disposición de islas restablecida al layout v2 predeterminado");
  };

  const [isFeedRailCollapsed, setIsFeedRailCollapsed] = React.useState(false);
  const [draggedIslandId, setDraggedIslandId] = React.useState<string | null>(null);
  const [dropTargetIslandId, setDropTargetIslandId] = React.useState<string | null>(null);

  // Carga inicial y migración v1 -> v2 (GOZS-395)
  React.useEffect(() => {
    if (typeof window === "undefined" || !window.localStorage) return;

    try {
      // 1. Intentar cargar versión v2
      const savedV2 = localStorage.getItem(storageKeyV2);
      if (savedV2) {
        const parsed = JSON.parse(savedV2);
        if (parsed && typeof parsed === "object") {
          if (Array.isArray(parsed.leftColumn) && Array.isArray(parsed.rightColumn)) {
            setLayoutColumns({
              left: parsed.leftColumn,
              right: parsed.rightColumn,
            });
          }
          if (parsed.collapsed && typeof parsed.collapsed === "object") {
            setCollapsedIslands((prev) => ({ ...prev, ...parsed.collapsed }));
          }
          if (parsed.visible && typeof parsed.visible === "object") {
            setVisibleIslands((prev) => ({ ...prev, ...parsed.visible }));
          }
          if (typeof parsed.feedRail === "boolean") {
            setIsFeedRailCollapsed(parsed.feedRail);
          }
          return;
        }
      }

      // 2. Si no hay v2, verificar si existe clave previa v1 en localStorage
      const savedV1 = localStorage.getItem(storageKeyV1);
      if (savedV1) {
        // Descartar de forma segura la configuración v1 y aplicar layout default v2
        try {
          localStorage.removeItem(storageKeyV1);
        } catch {}
        setLayoutColumns(DEFAULT_LAYOUT_COLUMNS_V2);
        try {
          localStorage.setItem(
            storageKeyV2,
            JSON.stringify({
              version: 2,
              leftColumn: DEFAULT_LAYOUT_COLUMNS_V2.left,
              rightColumn: DEFAULT_LAYOUT_COLUMNS_V2.right,
              order: DEFAULT_ISLAND_ORDER,
              collapsed: {
                timeline: false,
                activity_feed: false,
                routine_workbench: false,
                metricas_1rm: false,
                salud_anamnesis: false,
                administracion: false,
              },
              visible: {
                timeline: true,
                activity_feed: true,
                routine_workbench: true,
                metricas_1rm: true,
                salud_anamnesis: true,
                administracion: true,
              },
              feedRail: false,
            })
          );
        } catch {}
      } else {
        // Inicialización fresca default v2
        setLayoutColumns(DEFAULT_LAYOUT_COLUMNS_V2);
      }
    } catch {
      // Fallback seguro ante fallos de parseo
      setLayoutColumns(DEFAULT_LAYOUT_COLUMNS_V2);
    }
  }, [storageKeyV1, storageKeyV2]);

  // GOZS-1590: el layout del entrenador en la DB gana sobre la caché local. Si la DB no tiene fila
  // y hay caché v2, se sube esa para que nadie pierda su canvas. Sin red o sin sesión, queda la caché.
  React.useEffect(() => {
    let cancelado = false;
    void leerCanvasLayoutEntrenador().then((lectura) => {
      if (cancelado || lectura.estado !== "ok" || layoutTocadoRef.current) return;
      const remoto = lectura.layout;
      if (remoto) {
        setLayoutColumns({ left: remoto.leftColumn, right: remoto.rightColumn });
        if (remoto.collapsed) setCollapsedIslands((prev) => ({ ...prev, ...remoto.collapsed }));
        if (remoto.visible) setVisibleIslands((prev) => ({ ...prev, ...remoto.visible }));
        if (typeof remoto.feedRail === "boolean") setIsFeedRailCollapsed(remoto.feedRail);
        try {
          localStorage.setItem(storageKeyV2, JSON.stringify(remoto));
        } catch {}
        return;
      }
      let local: CanvasLayoutV2 | null = null;
      try {
        local = parsearCanvasLayout(JSON.parse(localStorage.getItem(storageKeyV2) ?? "null"));
      } catch {}
      if (local) void guardarCanvasLayoutEntrenador(local);
    });
    return () => {
      cancelado = true;
    };
  }, [storageKeyV2]);

  const moveIslandUp = (id: string) => {
    if (id === "timeline") return;
    setLayoutColumns((prev) => {
      if (prev.left.includes(id)) {
        const idx = prev.left.indexOf(id);
        if (idx > 0) {
          const nextLeft = [...prev.left];
          const temp = nextLeft[idx - 1]!;
          nextLeft[idx - 1] = nextLeft[idx]!;
          nextLeft[idx] = temp;
          const next = { ...prev, left: nextLeft };
          saveLayoutToStorage(next, collapsedIslands, isFeedRailCollapsed);
          announce(`Isla ${id} movida hacia arriba`);
          return next;
        }
        return prev;
      }
      if (prev.right.includes(id)) {
        const idx = prev.right.indexOf(id);
        if (idx > 0) {
          const nextRight = [...prev.right];
          const temp = nextRight[idx - 1]!;
          nextRight[idx - 1] = nextRight[idx]!;
          nextRight[idx] = temp;
          const next = { ...prev, right: nextRight };
          saveLayoutToStorage(next, collapsedIslands, isFeedRailCollapsed);
          announce(`Isla ${id} movida hacia arriba`);
          return next;
        }
        return prev;
      }
      return prev;
    });
  };

  const moveIslandDown = (id: string) => {
    setLayoutColumns((prev) => {
      if (prev.left.includes(id)) {
        const idx = prev.left.indexOf(id);
        if (idx < prev.left.length - 1) {
          const nextLeft = [...prev.left];
          const temp = nextLeft[idx + 1]!;
          nextLeft[idx + 1] = nextLeft[idx]!;
          nextLeft[idx] = temp;
          const next = { ...prev, left: nextLeft };
          saveLayoutToStorage(next, collapsedIslands, isFeedRailCollapsed);
          announce(`Isla ${id} movida hacia abajo`);
          return next;
        }
        return prev;
      }
      if (prev.right.includes(id)) {
        const idx = prev.right.indexOf(id);
        if (idx < prev.right.length - 1) {
          const nextRight = [...prev.right];
          const temp = nextRight[idx + 1]!;
          nextRight[idx + 1] = nextRight[idx]!;
          nextRight[idx] = temp;
          const next = { ...prev, right: nextRight };
          saveLayoutToStorage(next, collapsedIslands, isFeedRailCollapsed);
          announce(`Isla ${id} movida hacia abajo`);
          return next;
        }
        return prev;
      }
      return prev;
    });
  };

  const moveIslandLeft = (id: string) => {
    setLayoutColumns((prev) => {
      if (prev.right.includes(id)) {
        const nextRight = prev.right.filter((it) => it !== id);
        const nextLeft = [...prev.left, id];
        const next = { left: nextLeft, right: nextRight };
        saveLayoutToStorage(next, collapsedIslands, isFeedRailCollapsed);
        announce(`Isla ${id} movida a la columna izquierda`);
        return next;
      }
      return prev;
    });
  };

  const moveIslandRight = (id: string) => {
    setLayoutColumns((prev) => {
      if (prev.left.includes(id)) {
        const nextLeft = prev.left.filter((it) => it !== id);
        const nextRight = [...prev.right, id];
        const next = { left: nextLeft, right: nextRight };
        saveLayoutToStorage(next, collapsedIslands, isFeedRailCollapsed);
        announce(`Isla ${id} movida a la columna derecha`);
        return next;
      }
      return prev;
    });
  };

  const separateIslandToOwnRow = (id: string) => {
    announce(`Isla ${id} expandida a ancho completo`);
  };

  const resizeIslandWidth = (id: string, delta: number) => {
    // Soporte para fractional units / minmax en filas adaptables
  };

  const toggleIslandVisibility = (id: string) => {
    setVisibleIslands((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      saveLayoutToStorage(layoutColumns, collapsedIslands, isFeedRailCollapsed, next);
      announce(`Isla ${id} ${next[id] ? "visible" : "oculta"}`);
      return next;
    });
  };

  const toggleCollapseIsland = (id: string) => {
    setCollapsedIslands((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      saveLayoutToStorage(layoutColumns, next, isFeedRailCollapsed);
      announce(`Isla ${id} ${next[id] ? "colapsada" : "expandida"}`);
      return next;
    });
  };

  const toggleFeedRail = () => {
    setIsFeedRailCollapsed((prev) => {
      const next = !prev;
      saveLayoutToStorage(layoutColumns, collapsedIslands, next);
      announce(`Riel lateral de bitácora ${next ? "colapsado" : "expandido"}`);
      return next;
    });
  };

  const handleDragStart = (id: string) => (e: React.DragEvent) => {
    setDraggedIslandId(id);
    e.dataTransfer.setData("text/plain", id);
    e.dataTransfer.effectAllowed = "move";
  };

  const handleDragOver = (id: string) => (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (dropTargetIslandId !== id) {
      setDropTargetIslandId(id);
    }
  };

  const handleDragLeave = (id: string) => () => {
    if (dropTargetIslandId === id) {
      setDropTargetIslandId(null);
    }
  };

  const handleDrop = (targetId: string) => (e: React.DragEvent) => {
    e.preventDefault();
    const sourceId = draggedIslandId || e.dataTransfer.getData("text/plain");
    if (!sourceId || sourceId === targetId) {
      setDraggedIslandId(null);
      setDropTargetIslandId(null);
      return;
    }

    setLayoutColumns((prev) => {
      const cleanLeft = prev.left.filter((it) => it !== sourceId);
      const cleanRight = prev.right.filter((it) => it !== sourceId);

      if (cleanLeft.includes(targetId)) {
        const tIdx = cleanLeft.indexOf(targetId);
        const nextLeft = [...cleanLeft];
        nextLeft.splice(tIdx + 1, 0, sourceId);
        const next = { left: nextLeft, right: cleanRight };
        saveLayoutToStorage(next, collapsedIslands, isFeedRailCollapsed);
        announce(`Isla ${sourceId} reubicada en columna izquierda`);
        return next;
      }

      if (cleanRight.includes(targetId)) {
        const tIdx = cleanRight.indexOf(targetId);
        const nextRight = [...cleanRight];
        nextRight.splice(tIdx + 1, 0, sourceId);
        const next = { left: cleanLeft, right: nextRight };
        saveLayoutToStorage(next, collapsedIslands, isFeedRailCollapsed);
        announce(`Isla ${sourceId} reubicada en columna derecha`);
        return next;
      }

      return prev;
    });

    setDraggedIslandId(null);
    setDropTargetIslandId(null);
  };

  // Nodos auxiliares para las Islas Modulares (Issue #355)
  const historialPagosNode = (
    <Card data-testid="historial-pagos-card">
        <CardHeader className="pb-3">
          <CardTitle>Historial de pagos</CardTitle>
        </CardHeader>
        <CardContent>
          {historialCobros.length === 0 ? (
            <p className="text-xs text-muted-foreground">Sin cuotas registradas.</p>
          ) : (
            <ul className="divide-y divide-border text-xs">
              {historialCobros.map((c) => (
                <li
                  key={c.id}
                  className="flex items-center justify-between gap-3 py-2"
                  data-testid="historial-pago-item"
                >
                  <span className="font-semibold">
                    {c.servicioNombre} · vence {formatFecha(c.fechaVencimiento)}
                  </span>
                  <span className="tabular-nums">
                    ${(c.ultimoPago?.monto ?? c.monto).toLocaleString("es-AR")} ·{" "}
                    {c.estado === "PAGADO" ? "Pagado" : c.estado === "VENCIDO" ? "Vencido" : "Pendiente"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
  );

  const adherenciaNode = (
    // GOZS-1375: esqueleto (alto reservado, h-44) → dato con `s-vt-revela` cuando llega en una Transition `revela`.
    <ViewTransition update="s-vt-revela" default="none">
      <AdherenciaCard
        estado={estadoAdherencia}
        data={adherencia}
        onReintentar={reintentarFicha}
      />
    </ViewTransition>
  );

  const cuestionarioNode = (
    <Card data-testid="coach-cuestionario-card">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ClipboardList className="s-ic s-ic-16" aria-hidden="true" />
              <CardTitle>
                Cuestionario Inicial del Alumno
              </CardTitle>
            </div>
            {cuestionarioError ? null : cuestionario?.completado_at ? (
              <Badge
                variant="success"
                className="text-xs font-bold inline-flex items-center gap-1"
                data-testid="coach-cuestionario-badge-completado"
              >
                <Check className="s-ic s-ic-16" aria-hidden="true" /> Completado ({formatFecha(cuestionario.completado_at)})
              </Badge>
            ) : (
              <Badge
                variant="outline"
                className="text-xs font-bold text-muted-foreground"
                data-testid="coach-cuestionario-badge-pendiente"
              >
                {cuestionarioRequerido ? "Pendiente (pedido en el alta)" : "Pendiente (Opcional)"}
              </Badge>
            )}
          </div>
          <CardDescription className="text-xs">
            {cuestionarioError
              ? "No se pudo verificar el estado del cuestionario."
              : cuestionario?.completado_at
                ? "Respuestas registradas por el alumno en su Athlete App."
                : cuestionarioRequerido
                  ? "Lo pediste en el alta: el alumno lo completa al entrar a su Athlete App."
                  : "El alumno aún no ha completado el cuestionario inicial opcional."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 p-4 pt-0 sm:p-6 sm:pt-0">
          {cuestionarioError ? (
            <div
              role="alert"
              data-testid="coach-cuestionario-error"
              className="flex flex-col gap-2 rounded-lg border border-danger-soft-border bg-danger-soft p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <p className="text-xs font-medium s-c-error">
                {cuestionarioError} Revisá tu conexión e intentá de nuevo.
              </p>
              <StudioButton
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0"
                onClick={reintentarFicha}
                data-testid="btn-reintentar-cuestionario"
              >
                Reintentar
              </StudioButton>
            </div>
          ) : cuestionario?.completado_at ? (
            (() => {
              const res = resumenCuestionario(cuestionario);
              const comentarios =
                cuestionario.respuestas_extra && typeof cuestionario.respuestas_extra === "object"
                  ? String((cuestionario.respuestas_extra as Record<string, unknown>).comentarios || "")
                  : "";
              const conLesiones =
                cuestionario.tiene_lesiones === true ||
                (cuestionario.tiene_lesiones === null &&
                  Boolean(cuestionario.molestias_o_lesiones_previas) &&
                  cuestionario.molestias_o_lesiones_previas !== "Ninguna reportada");
              const filas: Array<[string, string | null, string, boolean?]> = [
                ["Objetivo", res.objetivo, "objetivo"],
                ["Experiencia", res.experiencia ?? "Sin dato", "experiencia-entrenando"],
                ["Disponibilidad", res.disponibilidad, "dias"],
                ["Lesiones o molestias", res.lesiones, "molestias", conLesiones],
                ["Lugar", res.lugar, "lugar"],
              ];
              // Cuestionario opcional anterior (sin las preguntas de GOZS-1495).
              if (cuestionario.experiencia_previa) filas.push(["Experiencia previa", cuestionario.experiencia_previa, "experiencia"]);
              if (comentarios) filas.push(["Comentarios", comentarios, "comentarios"]);
              return (
                <div className="s-mosaico s-mosaico--3">
                  {filas.map(([titulo, valor, clave, alerta]) => (
                    <div key={clave} className="s-bloque">
                      <span className="s-t-label block">{titulo}</span>
                      <p
                        className={`mt-1 text-xs font-semibold ${alerta ? "text-warning-soft-foreground" : "text-foreground"}`}
                        data-testid={`coach-cuestionario-${clave}`}
                      >
                        {valor || "No especificado"}
                      </p>
                    </div>
                  ))}
                </div>
              );
            })()
          ) : (
            <div className="border border-dashed border-border p-4 text-center" data-testid="coach-cuestionario-empty">
              <p className="text-xs text-muted-foreground">
                {cuestionarioRequerido
                  ? "Todavía no lo envió. La app no lo deja avanzar hasta completarlo."
                  : "El alumno puede acceder a su rutina normalmente sin necesidad de completar este cuestionario."}
              </p>
            </div>
          )}
        </CardContent>
      </Card>
  );

  const chatPanelNode = (
    <Card data-testid="chat-responsable-panel">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <CardTitle className="flex items-center gap-2">
              <span>Atención y Chat GOZS (Equipo)</span>
              <Badge variant="neutral">Canal Institucional</Badge>
            </CardTitle>
            <div className="flex items-center gap-2">
              {chatActivePainAlert && (
                <Badge variant="destructive" data-testid="student-pain-alert-badge">
                  <AlertTriangle className="s-ic s-ic-16" aria-hidden="true" />
                  Molestia: {chatActivePainAlert.zona || "Articular"}
                </Badge>
              )}
              <Badge variant="secondary" data-testid="student-chat-estado">
                {chatConv.estado || "ABIERTA"}
              </Badge>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
          <div className="s-mosaico s-mosaico--3">
            <div className="s-bloque">
              <p className="s-t-label">
                Profesor Responsable
              </p>
              <p
                className="mt-1 text-sm font-bold text-foreground flex items-center gap-1.5"
                data-testid="student-chat-responsable"
              >
                <span>{chatConv.responsable_nombre || "Coach Principal"}</span>
              </p>
              <p className="text-xs text-muted-foreground mt-0.5" data-testid="student-vinculo-rls">
                {alumnoConApoyo.profesor_apoyo_id
                  ? "Responsable y entrenador de apoyo asignados"
                  : "Responsable asignado"}
              </p>
            </div>

            <div className="s-bloque">
              <p className="s-t-label">
                Mensajes en Hilo
              </p>
              <p className="mt-1 text-sm font-bold text-foreground">
                {chatConv.unreadCount > 0
                  ? `${chatConv.unreadCount} sin leer`
                  : "Al día"}
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                {chatConv.unreadCount > 0 ? (
                  <span className="text-warning-soft-foreground font-bold">
                    {chatConv.unreadCount} no leídos por el staff
                  </span>
                ) : (
                  "Hilo al día"
                )}
              </p>
            </div>

            <div className="s-bloque flex flex-col justify-between">
              <div>
                <p className="s-t-label">
                  Acceso a Chat
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  Interactuar en tiempo real con {alumno.nombre_completo}
                </p>
              </div>
              <StudioButton
                variant="outline"
                size="sm"
                className="mt-2 w-full"
                onClick={() => {
                  onOpenChat?.();
                  useCoachStudioStore.getState().setChatOpen(true);
                }}
                data-testid="open-student-chat-btn"
              >
                Abrir Chat en Vivo
              </StudioButton>
            </div>
          </div>

          {/* Formulario de Reasignación / Transferencia de Responsable */}
          <div
            className="rounded-lg border border-border bg-card p-3.5 space-y-3"
            data-testid="transferir-responsable-section"
          >
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-xs font-bold text-foreground">
                  Transferir responsable de conversación
                </h4>
                <p className="text-xs text-muted-foreground">
                  Reasigna el caso a otro profesor del staff y deja registrado el cambio en el historial.
                </p>
              </div>
            </div>

            <div className="s-form s-form--2">
              <Field label="Nuevo Responsable">
                <Select
                  value={transferTargetCoachId}
                  onChange={(e) => setTransferTargetCoachId(e.target.value)}
                  data-testid="student-transfer-target-select"
                >
                  {availableTransferCoaches.length === 0 ? (
                    <option value="">Sin entrenadores disponibles</option>
                  ) : (
                    availableTransferCoaches.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nombre} ({c.rol})
                      </option>
                    ))
                  )}
                </Select>
              </Field>

              <Field label="Motivo de la transferencia">
                <Input
                  type="text"
                  value={transferMotivo}
                  onChange={(e) => setTransferMotivo(e.target.value)}
                  placeholder="Ej.: Reasignación por rotación de pretemporada"
                  data-testid="student-transfer-motivo-input"
                />
              </Field>
            </div>

            <div className="flex items-center justify-between pt-1">
              <StudioButton
                variant="default"
                
                onClick={handleTransferirConversacion}
                disabled={isTransferring}
                data-testid="student-transfer-confirm-btn"
              >
                {isTransferring ? "Transfiriendo…" : "Transferir Responsable"}
              </StudioButton>

              {transferSuccess && (
                <span
                  className="text-xs font-semibold text-success-soft-foreground inline-flex items-center gap-1"
                  data-testid="student-transfer-success"
                >
                  <Check className="s-ic s-ic-16" aria-hidden="true" /> {transferSuccess}
                </span>
              )}
              {transferError && (
                <span
                  className="text-xs font-semibold s-c-error inline-flex items-center gap-1"
                  data-testid="student-transfer-error"
                >
                  <X className="s-ic s-ic-16" aria-hidden="true" /> {transferError}
                </span>
              )}
            </div>
          </div>
        </CardContent>
      </Card>
  );

  const routineTabsNode = (
    <div className="space-y-4">
      <StudioTabs
        value={activeTab}
        onChange={(value) => onTabChange(value as CoachStudioTab)}
        aria-label="Pestañas de la Ficha del Alumno"
        options={[
          { value: "rutina_actual", label: "Rutina Actual" },
          { value: "historial_rutinas", label: `Historial de Rutinas (${historialPlanes.length})` },
          {
            value: "registros_sesiones",
            label: `Registros (${totalSesionesFicha ?? effectiveHistorialCargas.length})`,
            testId: "tab-registros-sesiones",
          },
        ]}
      />

      {/* TAB 1: Rutina Actual */}
      {activeTab === "rutina_actual" && (
        <div className="space-y-4">
          {rutinaActiva ? (
            <Card>
              <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <CardTitle>
                      {rutinaActiva.nombre}
                    </CardTitle>
                    {getPlanBadge(rutinaActiva.estado, rutinaActiva.fecha_fin)}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Creado el{" "}
                    {new Date(rutinaActiva.created_at).toLocaleDateString(
                      "es-AR",
                      {
                        day: "numeric",
                        month: "long",
                        year: "numeric",
                      },
                    )}
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  <StudioButton
                    variant="outline"
                    size="sm"
                    onClick={onOpenHistoricalLoads}
                    
                  >
                    Ver Cargas &amp; RPE
                  </StudioButton>
                </div>
              </CardHeader>

              <CardContent className="space-y-4">
                {rutinaActiva.comentarios && (
                  <div className="rounded-md border border-border bg-muted p-3 text-xs text-muted-foreground">
                    <span className="font-semibold text-foreground">
                      Notas del Entrenador:{" "}
                    </span>
                    {rutinaActiva.comentarios}
                  </div>
                )}

                {/* Días y ejercicios */}
                <div className="space-y-3">
                  <h4 className="s-t-label">
                    Estructura del Plan ({currentPlanDias.length} Días)
                  </h4>

                  {currentPlanDias.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      Sin días cargados en este plan.
                    </p>
                  ) : (
                    currentPlanDias.map((dia) => {
                      const ejerciciosDelDia = ordenarPorPlan(
                        ejerciciosEnRutina.filter((er) => er.dia_id === dia.id),
                      );

                      return (
                        <div
                          key={dia.id}
                          className="rounded-lg border border-border bg-muted p-4"
                        >
                          <h5 className="text-sm font-semibold text-foreground">
                            {dia.nombre}
                          </h5>

                          <div className="mt-3 divide-y divide-border">
                            {ejerciciosDelDia.map((item) => {
                              const ejercicioInfo = ejerciciosCatalogo.find(
                                (e) => e.id === item.ejercicio_id,
                              );

                              return (
                                <div
                                  key={item.id}
                                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs first:pt-0 last:pb-0"
                                >
                                  <div>
                                    <div className="flex items-center gap-2">
                                      <span className="font-medium text-foreground">
                                        {ejercicioInfo?.nombre ??
                                          "Ejercicio personalizado"}
                                      </span>
                                      {item.es_superserie && (
                                        <Badge
                                          variant="warning"
                                          className="text-xs"
                                        >
                                          {etiquetaSuperserieDelDia(ejerciciosDelDia, item)}
                                        </Badge>
                                      )}
                                      {item.tempo_activo && item.tempo && (
                                        <Badge
                                          variant="outline"
                                          className="border-neutral-soft-border text-neutral-soft-foreground text-xs"
                                        >
                                          Tempo {item.tempo}
                                        </Badge>
                                      )}
                                      {item.force_rpe_required && (
                                        <Badge
                                          variant="outline"
                                          className="border-warning-soft-border text-warning-soft-foreground text-xs"
                                        >
                                          RPE Obligatorio
                                        </Badge>
                                      )}
                                    </div>
                                    {item.notas && (
                                      <p className="text-xs text-muted-foreground">
                                        {item.notas}
                                      </p>
                                    )}
                                  </div>

                                  <div className="flex items-center gap-3 font-mono text-xs">
                                    <span className="rounded bg-secondary px-2 py-1">
                                      {item.series} × {item.repeticiones}
                                    </span>
                                    {item.rpe_objetivo && (
                                      <span className="s-t-strong">
                                        RPE {item.rpe_objetivo}
                                      </span>
                                    )}
                                    <span className="text-muted-foreground">
                                      {item.descanso_segundos}s desc.
                                    </span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardContent className="p-8 text-center">
                <p className="text-sm text-muted-foreground">
                  El alumno no tiene una rutina activa actualmente.
                </p>
                <div className="mt-4">
                  <StudioButton
                    variant="default"
                    onClick={handleClonar}
                    disabled={isCloning}
                    
                  >
                    Clonar última rutina ahora
                  </StudioButton>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* TAB 2: Historial de Rutinas */}
      {activeTab === "historial_rutinas" && (
        <div className="space-y-4">
          {/* Quick Action Bar for Cloning and Extending */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-lg border border-border bg-card p-4">
            <div>
              <h3 className="text-sm font-bold text-foreground">
                Acciones rápidas de planificación
              </h3>
              <p className="text-xs text-muted-foreground">
                Se guarda en el plan del alumno.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <StudioButton
                variant="default"
                onClick={handleClonar}
                disabled={isCloning}
                className="flex-1 sm:flex-none"
                aria-label="Clonar última rutina"
              >
                {isCloning ? "Clonando..." : "Clonar última rutina"}
              </StudioButton>
            </div>
          </div>

          {errorAccion && (
            <p role="alert" className="rounded-md border border-danger-soft-border bg-danger-soft p-2.5 text-xs font-medium s-c-error" data-testid="error-accion-coach">
              {errorAccion}
            </p>
          )}

          {/* Registro Histórico de Sustituciones Trazables */}
          <div className="space-y-3" data-testid="routine-substitutions-history-section">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border pb-2">
              <div className="flex items-center gap-2">
                <ArrowRightLeft className="s-ic s-ic-16" aria-hidden="true" />
                <h3 className="text-sm font-bold text-foreground">
                  Registro de Sustituciones Trazables
                </h3>
                <Badge variant="outline" className="text-xs border-success-soft-border text-success-soft-foreground font-bold">
                  Inmutabilidad Garantizada
                </Badge>
              </div>
              <p
                className="text-xs text-muted-foreground"
                data-testid="aviso-inmutabilidad-sustituciones"
              >
                Sesiones y series completadas previamente permanecen 100% inmutables.
              </p>
            </div>

            {alumnoSustituciones.length === 0 ? (
              <Card>
                <CardContent className="p-4 text-center text-xs text-muted-foreground">
                  No se registran sustituciones de ejercicios en la rutina vigente. Las adaptaciones biomecánicas del profesor quedarán registradas aquí.
                </CardContent>
              </Card>
            ) : (
              <div className="space-y-2">
                {alumnoSustituciones.map((sust) => {
                  const ejOrigen =
                    ejerciciosCatalogo.find((e) => e.id === sust.ejercicio_original_id)?.nombre ||
                    catalogoCompleto.find((e) => e.id === sust.ejercicio_original_id)?.nombre ||
                    "Ejercicio Original";
                  const ejSustituto =
                    ejerciciosCatalogo.find((e) => e.id === sust.ejercicio_sustituto_id)?.nombre ||
                    catalogoCompleto.find((e) => e.id === sust.ejercicio_sustituto_id)?.nombre ||
                    "Ejercicio Sustituto";
                  const fechaSust = new Date(sust.created_at).toLocaleDateString("es-AR", {
                    day: "2-digit",
                    month: "short",
                    year: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  });

                  return (
                    <Card
                      key={sust.id}
                      className="border-border bg-muted hover:border-primary transition-colors"
                      data-testid={`substitution-record-${sust.id}`}
                    >
                      <CardContent className="p-3.5 sm:p-4 text-xs space-y-2">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="flex items-center gap-2 flex-wrap font-bold">
                            <span className="line-through text-muted-foreground">{ejOrigen}</span>
                            <ArrowRight className="s-ic s-ic-16" aria-hidden="true" />
                            <span className="text-sm font-bold text-success-soft-foreground">
                              {ejSustituto}
                            </span>
                            <Badge variant="outline">
                              Toda la Rutina Vigente
                            </Badge>
                          </div>
                          <span className="text-xs font-mono text-muted-foreground">
                            {fechaSust}
                          </span>
                        </div>

                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs pt-1 border-t border-border">
                          <div className="text-muted-foreground">
                            <strong className="text-foreground">Motivo:</strong>{" "}
                            {sust.motivo || "Sustitución biomecánica por molestia"}
                          </div>
                          <div className="text-muted-foreground font-medium">
                            <strong className="text-foreground">Profesor Responsable:</strong>{" "}
                            Coach Principal (Asignado)
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>

          {/* Chronological List of All Previous Plans */}
          <div className="space-y-3">
            {historialPlanes.length === 0 ? (
              <Card>
                <CardContent className="p-6 text-center text-sm text-muted-foreground">
                  No se encontraron planes anteriores registrados.
                </CardContent>
              </Card>
            ) : (
              historialPlanes.map((plan, index) => {
                const planDias = dias.filter((d) => d.plan_id === plan.id);
                const fechaCreacion = new Date(plan.created_at).toLocaleDateString(
                  "es-AR",
                  {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  },
                );

                return (
                  <Card
                    key={plan.id}
                    className="transition-colors hover:border-primary"
                  >
                    <CardContent className="p-4 sm:p-5">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="s-t-bs">
                              {plan.nombre}
                            </h4>
                            {getPlanBadge(plan.estado, plan.fecha_fin)}
                            {index === 0 && (
                              <Badge variant="outline" className="text-xs">
                                Más Reciente
                              </Badge>
                            )}
                          </div>
                          <p className="mt-1 text-xs text-muted-foreground">
                            Creado: {fechaCreacion} • {planDias.length} días
                            configurados
                          </p>
                        </div>

                        <div className="text-xs font-mono text-muted-foreground">
                          Plan #{plan.id.slice(0, 8)}
                        </div>
                      </div>

                      {plan.comentarios && (
                        <p className="mt-3 text-xs text-muted-foreground rounded bg-muted p-2.5">
                          {plan.comentarios}
                        </p>
                      )}
                    </CardContent>
                  </Card>
                );
              })
            )}
          </div>
        </div>
      )}
      {/* TAB 3: Registros de Sesiones y Cargas */}
      {activeTab === "registros_sesiones" && (
        <div className="space-y-4" data-testid="panel-registros-sesiones">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="s-t-label text-sm">
                Registros de Entrenamiento & Cargas
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Sesiones registradas y series ejecutadas con pesos y reps reales (sin sumatorias de tonelaje)
              </p>
            </div>
            <div className="flex items-center gap-2">
              <StudioButton
                type="button"
                variant="outline"
                size="sm"
                onClick={onOpenHistoricalLoads}
                className="gap-1.5"
              >
                <TrendingUp className="s-ic s-ic-16" />
                <span>Ver Gráficos 1RM</span>
              </StudioButton>
            </div>
          </div>

          {/* Filtro de Rutina para explorar sesiones de la rutina actual o pasadas */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
            <span className="s-t-label">
              Filtro de Rutina:
            </span>
            <StudioTabs
              value={filtroRutinaRegistros}
              onChange={(value) => setFiltroRutinaRegistros(value)}
              aria-label="Filtro de rutina"
              options={[
                { value: "TODAS", label: `Todas (${effectiveHistorialCargas.length})` },
                { value: "ACTUAL", label: "Rutina Activa" },
                { value: "PASADAS", label: "Rutinas Pasadas" },
              ]}
            />
          </div>

          {(() => {
            const displayed = effectiveHistorialCargas.filter((entry) => {
              if (filtroRutinaRegistros === "ACTUAL" && rutinaActiva) {
                return entry.plan?.id === rutinaActiva.id || entry.sesion.dia_id?.startsWith("d");
              }
              if (filtroRutinaRegistros === "PASADAS" && rutinaActiva) {
                return entry.plan?.id !== rutinaActiva.id && !entry.sesion.dia_id?.startsWith("d");
              }
              return true;
            });

            if (displayed.length === 0) {
              return (
                <Card>
                  <CardContent className="py-12 text-center text-muted-foreground text-sm">
                    No hay sesiones registradas para este filtro de rutina.
                  </CardContent>
                </Card>
              );
            }

            return (
              <div className="space-y-3">
                {displayed.map((entry, idx) => {
                  const fechaStr = new Date(entry.sesion.fecha).toLocaleDateString("es-AR", {
                    weekday: "short",
                    day: "2-digit",
                    month: "short",
                    year: "numeric",
                  });
                  return (
                    <Card key={entry.sesion.id || `ses-${idx}`} className="border-border">
                      <CardHeader className="py-3 px-4 border-b border-border bg-muted">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-sm text-foreground capitalize">{fechaStr}</span>
                            {entry.plan?.nombre && (
                              <Badge variant="outline" className="text-xs font-normal">
                                {entry.plan.nombre}
                              </Badge>
                            )}
                          </div>
                          <div className="flex items-center gap-3 text-xs text-muted-foreground font-mono">
                            {Boolean(entry.sesion.duracion_minutos && entry.sesion.duracion_minutos > 0) && (
                              <span>{entry.sesion.duracion_minutos} min</span>
                            )}
                            <span className="font-semibold text-foreground">
                              {entry.series.length} series registradas
                            </span>
                          </div>
                        </div>
                      </CardHeader>
                      <CardContent className="p-3 sm:p-4 space-y-2">
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                          {entry.series.map((s, sIdx) => (
                            <div
                              key={s.id || `ser-${sIdx}`}
                              className="flex items-center justify-between rounded-md bg-muted px-3 py-2 text-xs"
                            >
                              <span className="font-medium text-foreground truncate max-w-[160px]" title={s.ejercicioNombre}>
                                {s.ejercicioNombre}
                              </span>
                              <div className="flex items-center gap-1.5 font-mono text-muted-foreground shrink-0">
                                <span className="font-semibold text-foreground">
                                  {s.peso_kg} kg × {s.reps_hechas}
                                </span>
                                {s.rpe_real ? (
                                  <Badge variant="secondary" className="text-xs py-0 px-1">
                                    @{s.rpe_real}
                                  </Badge>
                                ) : null}
                              </div>
                            </div>
                          ))}
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );

  const suscripcionNode = (
    /* Resumen Comercial y Estado de Pago (GOZS-247) */
    <Card data-testid="ficha-suscripcion-resumen" className="border-primary bg-card ">
        <CardContent className="p-4 sm:p-5">
          <div className="s-cuota">
            <div className="s-cuota__datos">
              {/* 1. Actividad y frecuencia */}
              <div className="s-bloque.5 space-y-1">
                <p className="s-t-label">
                  Actividad y Frecuencia
                </p>
                <div className="flex items-center gap-2">
                  <span
                    className="text-sm font-bold text-foreground"
                    data-testid="ficha-actividad-frecuencia"
                  >
                    {actividadFrecuencia.etiqueta}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground" data-testid="ficha-actividad-detalle">
                  {actividadFrecuencia.detalle}
                </p>
              </div>

              {/* 2. Estado de pago (si pagó o no) */}
              <div className="s-bloque.5 space-y-1">
                <p className="s-t-label">
                  Estado de Pago
                </p>
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold border ${
                      estadoPagoInfo.pago
                        ? "bg-success-soft text-success-soft-foreground border-success-soft-border"
                        : estadoPagoInfo.estado === "VENCIDO"
                        ? "bg-danger-soft text-danger-soft-foreground border-danger-soft-border"
                        : "bg-warning-soft text-warning-soft-foreground border-warning-soft-border"
                    }`}
                    data-testid="ficha-estado-pago"
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        estadoPagoInfo.pago
                          ? "bg-success"
                          : estadoPagoInfo.estado === "VENCIDO"
                          ? "bg-destructive"
                          : "bg-warning"
                      }`}
                    />
                    {estadoPagoInfo.etiquetaPrincipal} • {estadoPagoInfo.etiquetaDetalle}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {estadoPagoInfo.pago
                    ? "Cuota vigente al día"
                    : estadoPagoInfo.estado === "VENCIDO"
                    ? "Cuota vencida impaga"
                    : "Esperando confirmación de cobro"}
                </p>
              </div>

              {/* 3. Monto de la suscripción */}
              <div className="s-bloque.5 space-y-1">
                <p className="s-t-label">
                  Monto de la Suscripción
                </p>
                <div className="flex items-baseline gap-1.5">
                  <span
                    className="s-t-metric-sm"
                    data-testid="ficha-monto-sub"
                  >
                    {montoSuscripcion.formateado}
                  </span>
                  <span className="text-xs text-muted-foreground font-semibold">/mes</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  Día {contratacion.dia_vencimiento} anclado • Vence {formatFecha(contratacion.fecha_fin)}
                </p>
              </div>
            </div>

            {/* 4. Botón para registrar el pago */}
            <div className="s-cuota__accion">
              <StudioButton
                variant={estadoPagoInfo.pago ? "outline" : "default"}
                onClick={handleAbrirDialogoPago}
                className="gap-2"
                data-testid="btn-registrar-pago"
                aria-label={`Registrar pago para ${alumno.nombre_completo}`}
              >
                <CreditCard className="s-ic s-ic-16" aria-hidden="true" />
                Registrar pago
              </StudioButton>
            </div>
          </div>

          {avisoPago && (
            <div
              className="mt-3 rounded-lg border border-success-soft-border bg-success-soft p-2.5 text-xs text-success-soft-foreground font-medium"
              data-testid="aviso-pago-exitoso"
            >
              <Check className="s-ic s-ic-16" aria-hidden="true" /> {avisoPago}
            </div>
          )}
        </CardContent>
      </Card>
  );

  const nivelVistaNode = (
    /* Configuración de Modo de Vista del Alumno (ADR-004: SIMPLE vs TECNICA) */
    <Card data-testid="coach-nivel-vista-card">
        <CardContent className="p-4 sm:p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-foreground">
                  Vista recomendada
                </h3>
                <Badge
                  variant={nivelVista === "SIMPLE" ? "secondary" : "default"}
                  className="text-xs font-bold"
                  data-testid="coach-nivel-vista-badge"
                >
                  {nivelVista === "SIMPLE" ? "SIMPLE (Minimalista)" : "TÉCNICA (Avanzada)"}
                </Badge>
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {nivelVista === "SIMPLE"
                  ? "Vista minimalista: El alumno visualiza únicamente Series × Reps × Peso + Video + Descanso (sin RPE ni 1RM)."
                  : "Vista técnica completa: Expone RPE objetivo/real, %1RM y fórmulas para atletas avanzados."}
              </p>
              {errorNivelVista && (
                <p
                  className="mt-1 text-xs font-semibold s-c-error"
                  data-testid="coach-nivel-vista-error"
                >
                  {errorNivelVista}
                </p>
              )}
            </div>

            <div
              role="group"
              aria-label="Vista recomendada"
              className="flex items-center gap-2"
              data-testid="coach-nivel-vista-switcher"
            >
              <StudioButton
                variant={nivelVista === "SIMPLE" ? "default" : "outline"}
                size="sm"
                aria-pressed={nivelVista === "SIMPLE"}
                onClick={() => handleToggleNivelVista("SIMPLE")}
                disabled={isUpdatingNivel}
                data-testid="coach-toggle-vista-simple"
              >
                Vista Simple (Minimalista)
              </StudioButton>
              <StudioButton
                variant={nivelVista === "TECNICA" ? "default" : "outline"}
                size="sm"
                aria-pressed={nivelVista === "TECNICA"}
                onClick={() => handleToggleNivelVista("TECNICA")}
                disabled={isUpdatingNivel}
                data-testid="coach-toggle-vista-tecnica"
              >
                Vista Técnica Avanzada
              </StudioButton>
            </div>
          </div>
        </CardContent>
      </Card>
  );

  const contratacionNode = (
    /* Estado Comercial y Contratación (ADR-001: entidades/estados separados) */
    <Card data-testid="contratacion-panel">
        <CardHeader className="pb-3">
          <CardTitle>
            Estado Comercial y Contratación
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-5 p-4 pt-0 sm:p-6 sm:pt-0">
          <div className="s-mosaico s-mosaico--4">
            <div className="s-bloque">
              <p className="s-t-label">
                Estado de Cuenta
              </p>
              <div className="mt-1.5" data-testid="estado-cuenta">
                {getCuentaBadge(estadoCuenta)}
              </div>
            </div>
            <div className="s-bloque">
              <p className="s-t-label">
                Estado de Contratación
              </p>
              <div className="mt-1.5" data-testid="estado-contratacion">
                {getContratacionBadge(contratacion.estado)}
              </div>
            </div>
            <div className="s-bloque">
              <p className="s-t-label">
                Vencimiento
              </p>
              <p
                className="mt-1 text-sm font-bold text-foreground"
                data-testid="fecha-vencimiento"
              >
                {formatFecha(contratacion.fecha_fin)}
              </p>
              <p className="text-xs text-muted-foreground">
                Día {contratacion.dia_vencimiento} anclado
              </p>
            </div>
            <div className="s-bloque">
              <p className="s-t-label">
                Estado de Rutina
              </p>
              <div className="mt-1.5" data-testid="estado-rutina">
                {rutinaActiva ? (
                  getPlanBadge(rutinaActiva.estado, rutinaActiva.fecha_fin)
                ) : (
                  <Badge variant="outline">Sin rutina</Badge>
                )}
              </div>
            </div>
          </div>

          {/* Cabecera y Acción Rápida de Asignación / Cambio de Plan */}
          <div className="flex items-center justify-between pt-2">
            <div>
              <h4 className="text-sm font-bold text-foreground flex items-center gap-2">
                Planes de Membresía & Multiactividad
                {todasContratacionesAlumno.length > 1 && (
                  <Badge variant="outline">
                    Multiactividad ({todasContratacionesAlumno.length} planes)
                  </Badge>
                )}
              </h4>
              <p className="text-xs text-muted-foreground">
                Membresías activas vinculadas al atleta.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <StudioButton
                size="sm"
                variant="outline"
                onClick={() => setModalAsignarPlanAbierto(true)}
                data-testid="btn-asignar-nuevo-plan"
                
              >
                <Plus className="s-ic s-ic-16" aria-hidden="true" />
                Asignar / Cambiar Plan
              </StudioButton>
              <StudioButton
                size="sm"
                variant="outline"
                onClick={() => setModalAsignarPlanAbierto(true)}
                data-testid="btn-asignar-plan"
                className="sr-only"
                aria-hidden="true"
                tabIndex={-1}
              >
                Asignar
              </StudioButton>
            </div>
          </div>

          {/* Plan de Membresía y Actividad Presencial (GH #122 / GOZS-362 / GOZS-642) */}
          <div className="space-y-3" data-testid="membresia-clases-panel">
            {todasContratacionesAlumno.length === 0 && !cobroItem ? (
              <div
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-border bg-muted p-4"
                data-testid="sin-plan-asignado-panel"
              >
                <div>
                  <p className="text-sm font-semibold text-foreground">Sin plan asignado</p>
                  <p className="text-xs text-muted-foreground">
                    Asigná un plan o actividad para registrar la suscripción y el cobro en Studio.
                  </p>
                </div>
                <StudioButton
                  size="sm"
                  variant="default"
                  onClick={() => setModalAsignarPlanAbierto(true)}
                  data-testid="btn-asignar-plan-sin-plan"
                  
                >
                  Asignar plan
                </StudioButton>
              </div>
            ) : null}
            {todasContratacionesAlumno.map((c, idx) => {
              const plan = planesCobros.find((p) => p.id === c.plan_membresia_id);
              const nombrePlan =
                plan?.nombre ??
                (!isLiveStudent && c.plan_membresia_id === "demo-plan-funcional-2x"
                  ? "Funcional 2x semana"
                  : !isLiveStudent && c.plan_membresia_id === "demo-plan-pase-libre"
                  ? "Pase libre Funcional + Boxeo"
                  : c.actividad === "BOXEO"
                  ? "Boxeo"
                  : c.actividad === "FUNCIONAL"
                  ? "Funcional"
                  : c.tipo_servicio === "ASESORIA_ONLINE"
                  ? "Rutinas Online"
                  : c.plan_membresia_id ?? "Plan Presencial");

              const esGratis = c.precio_pactado === 0 || plan?.precio === 0;

              return (
                <div
                  key={c.id || idx}
                  className="grid grid-cols-1 sm:grid-cols-2 gap-3 s-bloque"
                  data-testid="item-plan-desglose"
                >
                  <div className="s-bloque">
                    <div className="flex items-center justify-between">
                      <p className="s-t-label">
                        Plan {todasContratacionesAlumno.length > 1 ? `#${idx + 1}` : "de Membresía"}
                      </p>
                      {esGratis ? (
                        <Badge
                          variant="default"
                          className="bg-neutral-soft text-neutral-soft-foreground border-neutral-soft-border text-xs font-bold"
                          data-testid="badge-corpo-0"
                        >
                          CORPO $0
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-xs font-bold">
                          {c.precio_pactado ? formatearDinero(c.precio_pactado) : "Membresía"}
                        </Badge>
                      )}
                    </div>
                    <p className="mt-1 text-sm font-bold text-foreground" data-testid="plan-membresia-nombre">
                      {nombrePlan}
                    </p>
                    <p className="text-xs text-muted-foreground" data-testid="plan-membresia-detalle">
                      {c.tipo_servicio === "ASESORIA_ONLINE" || plan?.actividad_tipo === "RUTINAS"
                        ? "Asesoría Online · Sin límite de clases"
                        : !isLiveStudent && c.plan_membresia_id === "demo-plan-funcional-2x"
                        ? "Límite: 2 clases por semana · $25.000/mes"
                        : !isLiveStudent && c.plan_membresia_id === "demo-plan-pase-libre"
                        ? "Pase libre sin límite semanal · $40.000/mes"
                        : plan?.limite_semanal
                        ? `Límite: ${plan.limite_semanal} clases/sem`
                        : "Pase libre sin límite semanal"}
                    </p>
                    {plan?.notas && (
                      <p className="mt-1 s-t-sec" data-testid="plan-membresia-notas">
                        <FileText className="s-ic s-ic-16" aria-hidden="true" /> {plan.notas}
                      </p>
                    )}
                  </div>

                  <div className="s-bloque">
                    <p className="s-t-label">
                      Actividad de la Contratación
                    </p>
                    <p className="mt-1 text-sm font-bold text-foreground" data-testid="actividad-contratacion">
                      {c.actividad
                        ? c.actividad === "FUNCIONAL"
                          ? "Funcional"
                          : c.actividad === "BOXEO"
                          ? "Boxeo"
                          : c.actividad
                        : c.tipo_servicio === "ASESORIA_ONLINE" || plan?.actividad_tipo === "RUTINAS"
                        ? "Rutinas Online (Asesoría)"
                        : "Funcional + Boxeo (Pase libre)"}
                    </p>
                    <p className="text-xs text-muted-foreground" data-testid="tipo-servicio-contratacion">
                      {c.tipo_servicio === "ASESORIA_ONLINE" || plan?.actividad_tipo === "RUTINAS"
                        ? "Modalidad Online"
                        : "Modalidad Presencial"}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="s-form s-form--2">
            {/* Renovación manual (Transferencia / Efectivo) */}
            <div
              className="space-y-3 rounded-lg border border-border p-3.5"
              data-testid="renovacion-manual"
            >
              <div>
                <h4 className="text-sm font-semibold text-foreground">
                  Renovación manual
                </h4>
                <p className="text-xs text-muted-foreground">
                  No se corre la fecha: el próximo corte queda el{" "}
                  <strong className="text-foreground">
                    {formatFecha(proximaFechaAnclada)}
                  </strong>{" "}
                  (día {contratacion.dia_vencimiento}).
                </p>
              </div>
              <div className="s-form s-form--2">
                <Field label="Medio de pago">
                  <Select
                    value={renovMedio}
                    onChange={(e) => setRenovMedio(e.target.value as MedioPago)}
                    data-testid="renovacion-medio"
                  >
                    <option value="TRANSFERENCIA">Transferencia</option>
                    <option value="EFECTIVO">Efectivo</option>
                  </Select>
                </Field>
                <Field label="Monto">
                  <Input
                    type="number"
                    inputMode="decimal"
                    min={0}
                    value={renovMonto}
                    onChange={(e) => setRenovMonto(e.target.value)}
                    placeholder="0"
                    data-testid="renovacion-monto"
                  />
                </Field>
              </div>
              <StudioButton
                className="w-full"
                onClick={handleRegistrarRenovacion}
                disabled={isRenovando || !onRegistrarRenovacion}
                data-testid="renovacion-confirmar"
              >
                {isRenovando
                  ? "Confirmando…"
                  : "Confirmar renovación y pago"}
              </StudioButton>
            </div>

            {/* Extensión excepcional (motivo obligatorio) */}
            <div
              className="space-y-3 rounded-lg border border-warning-soft-border bg-warning-soft p-3.5"
              data-testid="extension-excepcional"
            >
              <div>
                <h4 className="text-sm font-semibold text-foreground">
                  Extensión excepcional
                </h4>
                <p className="text-xs text-muted-foreground">
                  Fuera de ciclo. Requiere motivo obligatorio para auditoría.
                </p>
              </div>
              <Field label="Nueva fecha de vencimiento">
                <Input
                  type="date"
                  value={extFecha}
                  onChange={(e) => setExtFecha(e.target.value)}
                  data-testid="extension-fecha"
                />
              </Field>
              <Field label="Motivo (obligatorio)" required>
                <Textarea
                  value={extMotivo}
                  onChange={(e) => setExtMotivo(e.target.value)}
                  rows={2}
                  placeholder="Ej.: compensación por lesión / viaje coordinado con el equipo."
                  data-testid="extension-motivo"
                />
              </Field>
              <StudioButton
                variant="outline"
                className="w-full"
                onClick={handleExtenderExcepcional}
                disabled={
                  isExtendiendoExc ||
                  !onExtenderExcepcional ||
                  !extFecha ||
                  !extMotivo.trim()
                }
                data-testid="extension-confirmar"
              >
                {isExtendiendoExc
                  ? "Aplicando…"
                  : "Aplicar extensión excepcional"}
              </StudioButton>
              {errorAccion && (
                <p role="alert" className="rounded-md border border-danger-soft-border bg-danger-soft p-2.5 text-xs font-medium s-c-error" data-testid="error-accion-coach">
                  {errorAccion}
                </p>
              )}
            </div>
          </div>
        </CardContent>
      </Card>
  );

  const renderIsland = (islandId: string, index = 0, total = 6) => {
    const isTarget = dropTargetIslandId === islandId && draggedIslandId !== islandId;
    const isCollapsed = !!collapsedIslands[islandId];

    const isTimeline = islandId === "timeline";
    const isLeft = layoutColumns.left.includes(islandId);
    const isRight = layoutColumns.right.includes(islandId);
    const colList = isLeft ? layoutColumns.left : isRight ? layoutColumns.right : ["timeline"];
    const colIndex = colList.indexOf(islandId);

    const isSharedRow = false;
    const currentWidth = isLeft ? 67 : isRight ? 33 : 100;

    const canMoveUp = isTimeline ? false : true;
    const canMoveDown = isTimeline ? true : islandId === "administracion" ? false : true;
    const canMoveLeft = isRight;
    const canMoveRight = isLeft;

    const onMoveUp = () => moveIslandUp(islandId);
    const onMoveDown = () => moveIslandDown(islandId);
    const onMoveLeft = () => moveIslandLeft(islandId);
    const onMoveRight = () => moveIslandRight(islandId);
    const onSeparateRow = () => separateIslandToOwnRow(islandId);
    const onResizeWidth = (delta: number) => resizeIslandWidth(islandId, delta);
    const onHide = () => toggleIslandVisibility(islandId);

    switch (islandId) {
      case "timeline":
        return (
          <IslaTimelineRibbon
            key="timeline"
            historialCargas={effectiveHistorialCargas}
            totalSesiones={totalSesionesFicha}
            primeraSesionFecha={adherenciaFicha?.primera ?? null}
            prsServidor={marcasFicha?.prs}
            mejorPesoGlobal={mejorPesoGlobalFicha}
            isCollapsed={isCollapsed}
            onToggleCollapse={() => toggleCollapseIsland("timeline")}
            isCanvasMode={isCanvasMode}
            isDragTarget={isTarget}
            onDragStart={handleDragStart("timeline")}
            onDragOver={handleDragOver("timeline")}
            onDragLeave={handleDragLeave("timeline")}
            onDrop={handleDrop("timeline")}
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
          />
        );

      case "activity_feed":
        return (
          <IslaActivityFeed
            key="activity_feed"
            isCollapsed={isCollapsed}
            onToggleCollapse={() => toggleCollapseIsland("activity_feed")}
            isRailCollapsed={isFeedRailCollapsed}
            onToggleRail={toggleFeedRail}
            items={activityFeedItems}
            isCanvasMode={isCanvasMode}
            isDragTarget={isTarget}
            onDragStart={handleDragStart("activity_feed")}
            onDragOver={handleDragOver("activity_feed")}
            onDragLeave={handleDragLeave("activity_feed")}
            onDrop={handleDrop("activity_feed")}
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
          />
        );

      case "routine_workbench":
        return (
          <IslaRoutineWorkbench
            key="routine_workbench"
            totalRegistros={totalSesionesFicha}
            rutinaActiva={rutinaActiva}
            dias={dias}
            ejerciciosEnRutina={ejerciciosEnRutina}
            ejerciciosCatalogo={ejerciciosCatalogo}
            isCollapsed={isCollapsed}
            onToggleCollapse={() => toggleCollapseIsland("routine_workbench")}
            isCanvasMode={isCanvasMode}
            isDragTarget={isTarget}
            onDragStart={handleDragStart("routine_workbench")}
            onDragOver={handleDragOver("routine_workbench")}
            onDragLeave={handleDragLeave("routine_workbench")}
            onDrop={handleDrop("routine_workbench")}
            onQuickSwap={
              onQuickSwap && chatActivePainAlert
                ? () => onQuickSwap(chatActivePainAlert)
                : undefined
            }
            activeTab={activeTab}
            onTabChange={onTabChange}
            alumno={alumno}
            alumnoId={alumno.id}
            alumnoNombre={alumno.nombre_completo}
            alertasDolor={chatActivePainAlert ? [chatActivePainAlert] : []}
            historialCargas={effectiveHistorialCargas}
            historialPlanes={historialPlanes}
            onOpenHistoricalLoads={onOpenHistoricalLoads}
            childrenTabs={routineTabsNode}
            registrosNode={
              <div className="space-y-4">
                {/* P06: el heatmap de adherencia vive arriba de la pestaña Registros */}
                {adherenciaNode}
                {routineTabsNode}
              </div>
            }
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
          />
        );

      case "metricas_1rm":
        return (
          <IslaMetricas1RM
            key="metricas_1rm"
            historialCargas={effectiveHistorialCargas}
            mejoresServidor={marcasFicha?.mejores}
            pesoCorporalActual={(alumno as any).peso_corporal_kg ?? null}
            isCollapsed={isCollapsed}
            onToggleCollapse={() => toggleCollapseIsland("metricas_1rm")}
            isCanvasMode={isCanvasMode}
            isDragTarget={isTarget}
            onDragStart={handleDragStart("metricas_1rm")}
            onDragOver={handleDragOver("metricas_1rm")}
            onDragLeave={handleDragLeave("metricas_1rm")}
            onDrop={handleDrop("metricas_1rm")}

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
          />
        );

      case "salud_anamnesis":
        return (
          <IslaSaludAnamnesis
            key="salud_anamnesis"
            alumnoId={alumno.id}
            isCollapsed={isCollapsed}
            onToggleCollapse={() => toggleCollapseIsland("salud_anamnesis")}
            isCanvasMode={isCanvasMode}
            isDragTarget={isTarget}
            onDragStart={handleDragStart("salud_anamnesis")}
            onDragOver={handleDragOver("salud_anamnesis")}
            onDragLeave={handleDragLeave("salud_anamnesis")}
            onDrop={handleDrop("salud_anamnesis")}
            cuestionarioNode={cuestionarioNode}
            painAlertsNode={<StudentPainAlerts alumnoId={alumno.id} onQuickSwap={onQuickSwap} />}
            dolorActivo={dolorLocal}
            evaDolorActual={dolorLocal?.eva ?? 0}
            zonaDolorActual={dolorLocal?.zona_articular || "Ninguna"}
            reporteId={dolorLocal?.id}
            ejercicioNombre={dolorLocal?.ejercicio_nombre ?? undefined}
            fechaReporte={dolorLocal?.fecha_reporte ?? undefined}
            onEstadoChange={
              dolorLocal
                ? (nuevoEstado) => handleDolorEstadoChange(dolorLocal.id, nuevoEstado)
                : undefined
            }
            onQuickSwap={
              onQuickSwap && chatActivePainAlert
                ? () => onQuickSwap(chatActivePainAlert)
                : undefined
            }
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
          />
        );

      case "administracion": {
        const primeraContratacion = todasContratacionesAlumno[0];
        const planPrincipal = primeraContratacion?.plan_membresia_id
          ? planesCobros.find((p) => p.id === primeraContratacion.plan_membresia_id)
          : undefined;
        const nombrePlanReal =
          cobroItem?.servicioNombre ||
          planPrincipal?.nombre ||
          (primeraContratacion?.actividad === "BOXEO"
            ? "Boxeo"
            : primeraContratacion?.actividad === "FUNCIONAL"
            ? "Funcional"
            : primeraContratacion?.tipo_servicio === "ASESORIA_ONLINE"
            ? "Rutinas Online"
            : undefined);
        // GOZS-1423: una cuota pagada vence cuando termina la vigencia persistida de su contratación.
        const fechaFinReal = (cobroItem ? vencimientoVisible(cobroItem) : null) ?? primeraContratacion?.fecha_fin ?? null;
        const montoReal = cobroItem
          ? montoSuscripcion.formateado
          : primeraContratacion?.precio_pactado != null
          ? formatearDinero(primeraContratacion.precio_pactado)
          : undefined;

        const entrenadorApoyoNode = (
          <>
            {gestionaPermisoMontos && (
              <PermisoMontosPanel
                nombre={alumno.nombre_completo || "Este entrenador"}
                permitido={permisoMontos}
                onCambiar={handleCambiarPermisoMontos}
                initialConfirmDialogOpen={initialConfirmFinancieroOpen}
              />
            )}
            <EntrenadorApoyoPanel
              alumno={alumnoConApoyo}
              coaches={availableTransferCoaches}
              puedeGestionar={puedeGestionarApoyo}
              esViewerApoyo={esApoyoViewer}
              onAsignarApoyo={handleAsignarEntrenadorApoyo}
              onQuitarApoyo={handleQuitarEntrenadorApoyo}
            />
          </>
        );

        return (
          <IslaAdministrativa
            key="administracion"
            isCollapsed={isCollapsed}
            onToggleCollapse={() => toggleCollapseIsland("administracion")}
            isCanvasMode={isCanvasMode}
            isDragTarget={isTarget}
            onDragStart={handleDragStart("administracion")}
            onDragOver={handleDragOver("administracion")}
            onDragLeave={handleDragLeave("administracion")}
            onDrop={handleDrop("administracion")}
            ocultarFinanzas={!puedeVerFinanzas}
            suscripcionNode={puedeVerFinanzas ? suscripcionNode : undefined}
            historialPagosNode={puedeVerFinanzas ? historialPagosNode : undefined}
            contratacionNode={puedeVerFinanzas ? contratacionNode : undefined}
            clasesFijasNode={
              isLiveStudent ? (
                <>
                  {/* Se vuelve a pedir el cupo cuando cambian las actividades (p. ej. al editar «Sin días fijos»). */}
                  <ClasesFijasPanel
                    alumnoId={alumno.id}
                    claveCupo={alumnoActividadesStudio
                      .filter((a) => a.alumno_id === alumno.id)
                      .map((a) => `${a.actividad}:${a.veces_por_semana}:${a.pase_libre}:${a.sin_dias_fijos}`)
                      .join("|")}
                  />
                  <SparringAlumnoPanel
                    alumnoId={alumno.id}
                    tieneBoxeo={alumnoActividadesStudio.some((a) => a.alumno_id === alumno.id && a.actividad === "BOXEO")}
                  />
                </>
              ) : undefined
            }
            chatResponsableNode={chatPanelNode}
            entrenadorApoyoNode={entrenadorApoyoNode}
            nivelVistaNode={nivelVistaNode}
            cuestionarioNode={cuestionarioNode}
            accesoNode={
              isLiveStudent ? (
                <ResetPasswordAlumno alumnoId={alumno.id} nombre={alumno.nombre_completo} />
              ) : undefined
            }
            planActivo={puedeVerFinanzas && tienePlanComercialReal ? nombrePlanReal : undefined}
            monto={puedeVerFinanzas && tienePlanComercialReal ? montoReal : undefined}
            fechaVencimiento={puedeVerFinanzas && fechaFinReal ? formatFecha(fechaFinReal) : undefined}
            estadoCobro={puedeVerFinanzas && tienePlanComercialReal ? estadoPagoInfo.estado : undefined}
            detalleCobro={
              !puedeVerFinanzas
                ? undefined
                : !tienePlanComercialReal
                ? "Sin cobros ni suscripción activa"
                : estadoPagoInfo.pago
                ? fechaFinReal
                  ? `Pagado · vence ${formatFecha(fechaFinReal)}`
                  : "Pagado"
                : estadoPagoInfo.estado === "VENCIDO"
                ? fechaFinReal
                  ? `Cuota vencida · venció ${formatFecha(fechaFinReal)}`
                  : "Cuota vencida"
                : fechaFinReal
                ? `Pendiente de cobro · vence ${formatFecha(fechaFinReal)}`
                : "Pendiente de cobro"
            }
            onRegistrarPago={puedeVerFinanzas ? handleAbrirDialogoPago : undefined}
            onAsignarPlan={puedeVerFinanzas ? () => setModalAsignarPlanAbierto(true) : undefined}
            actividadesMembresia={
              puedeVerFinanzas
                ? membresiaPorActividad.map((m) => ({
                    id: m.id,
                    actividad: m.actividad,
                    nombre: m.nombre,
                    vencimiento: m.vencimientoIso ? formatFecha(m.vencimientoIso) : null,
                  }))
                : undefined
            }
            onAgregarActividad={puedeVerFinanzas ? () => setModalAgregarActividadAbierto(true) : undefined}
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
          />
        );
      }

      default:
        return null;
    }
  };

  return (
    <div className="space-y-4">
      {/* 1. Cabecera de la ficha (objetivo Ficha.html): avatar 48 px, nombre, estado en badges con texto
             y tres acciones (Personalizar · Asignar rutina · Enviar mensaje) + menú «Más» con lo secundario */}
      <div
        data-testid="student-detail-header"
        className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-5"
        {...bloqueCascada("cabecera", 0)}
      >
        <div className="flex min-w-0 items-center gap-4">
          {/* GOZS-1490: «Volver» visible en todos los anchos; lleva a la pantalla de origen. */}
          <StudioButton
            variant="outline"
            size="sm"
            onClick={onBack}
            className="gap-1.5"
            data-testid="ficha-volver-btn"
          >
            <ArrowLeft className="s-ic s-ic-16" aria-hidden="true" />
            <span>Volver</span>
          </StudioButton>

          {/* GOZS-1297: mismo `name` que el avatar de la fila del directorio (coach-studio-view.tsx): viaja al abrir. */}
          <ViewTransition name={`alumno-avatar-${alumno.id}`} share="s-vt-compartido" default="none">
            <Avatar className="h-12 w-12 shrink-0" data-testid="student-avatar">
              <AvatarFallback
                className="bg-muted text-foreground font-semibold text-sm"
                aria-label={alumno.nombre_completo}
              >
                {alumno.nombre_completo
                  .split(" ")
                  .map((p) => p[0])
                  .slice(0, 2)
                  .join("")}
              </AvatarFallback>
            </Avatar>
          </ViewTransition>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {/* GOZS-1375: mismo `name` que el nombre de la fila del directorio: viaja al abrir. */}
              <ViewTransition name={`alumno-nombre-${alumno.id}`} share="s-vt-compartido" default="none">
                <h1 className="s-t-d m-0">
                  {alumno.nombre_completo}
                </h1>
              </ViewTransition>
              <ActivityLabels labels={labelsActividad} />
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-sm text-neutral-soft-foreground">
              {puedeVerFinanzas ? (
                headerPaymentBadge
              ) : esApoyoViewer ? (
                <Badge variant="secondary" data-testid="badge-entrenador-apoyo">
                  Entrenador de apoyo
                </Badge>
              ) : null}
              {chatActivePainAlert && (
                <Badge variant="warning">Dolor en {(chatActivePainAlert.zona || "articulación").toLowerCase()}</Badge>
              )}
              {isOffline && <Badge variant="warning">Offline</Badge>}
              <span className="truncate">
                {alumno.email ?? "Sin email"}
                {alumno.telefono && <span data-testid="ficha-telefono"> · {alumno.telefono}</span>} · alumno desde{" "}
                {new Date(alumno.created_at).toLocaleDateString("es-AR", {
                  month: "short",
                  year: "numeric",
                  timeZone: ZONA_GIMNASIO,
                })}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Personalizar layout (Modo Canvas) como botón de ícono (D3) */}
          <StudioButton
            type="button"
            variant="outline"
            size="icon"
            onClick={() => {
              const next = !isPersonalizing;
              setIsPersonalizing(next);
              announce(next ? "Modo Personalizar activado" : "Modo Personalizar desactivado");
            }}
            className={`h-9 w-9 ${isPersonalizing ? "bg-muted" : ""}`}
            data-testid="btn-modo-canvas"
            data-personalizar="true"
            aria-pressed={isPersonalizing}
            aria-label="Personalizar el orden de las islas"
            title="Personalizar"
          >
            <LayoutGrid className="s-ic s-ic-16" aria-hidden="true" />
          </StudioButton>

          <StudioButton
            type="button"
            variant="outline"
            size="sm"
            onClick={handleAsignarRutina}
            
            data-testid="btn-asignar-rutina"
            aria-label={`Asignar rutina a ${alumno.nombre_completo}`}
          >
            Asignar rutina
          </StudioButton>

          {/* Acción primaria única de la vista */}
          <StudioButton
            type="button"
            variant="default"
            size="sm"
            onClick={() => {
              onOpenChat?.();
              openChatForAlumno(alumno.id);
            }}
            className="gap-2"
            data-testid="enviar-mensaje-btn"
            aria-label={`Enviar mensaje a ${alumno.nombre_completo}`}
          >
            <MessageSquare className="s-ic s-ic-16" aria-hidden="true" />
            Enviar mensaje
          </StudioButton>

          {/* Acciones complementarias (menú Más) */}
          <StudioMenu
            open={headerMenuOpen}
            onOpenChange={onHeaderMenuOpenChange}
          >
            <StudioMenuTrigger
              forma="icono"
              claseClasica="inline-flex h-9 w-9 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 items-center justify-center rounded-lg border border-[color:var(--s-line-control,hsl(var(--border)))] bg-transparent text-foreground hover:bg-muted cursor-pointer"
              aria-label={`Más acciones para ${alumno.nombre_completo}`}
              data-testid="student-header-menu-trigger"
            >
              <MoreHorizontal className="s-ic s-ic-20" aria-hidden="true" />
            </StudioMenuTrigger>
            <StudioMenuContent align="end" className="w-56">
              <StudioMenuItem
                onSelect={handleEditarPerfil}
                data-testid="student-menu-editar-perfil"
                className="cursor-pointer"
              >
                <span>Editar perfil</span>
              </StudioMenuItem>
              {puedeVerFinanzas && (
                <StudioMenuItem
                  onSelect={handleRegistrarPago}
                  data-testid="student-menu-registrar-pago"
                  className="cursor-pointer"
                >
                  <span>Registrar pago</span>
                </StudioMenuItem>
              )}
              <StudioMenuItem
                onSelect={() => onOpenHistoricalLoads?.()}
                data-testid="student-menu-cargas-historicas"
                className="cursor-pointer"
              >
                <span>Cargas históricas</span>
              </StudioMenuItem>
              {onPreviewAthlete && (
                <StudioMenuItem
                  onSelect={() => onPreviewAthlete(alumno)}
                  data-testid="detail-preview-athlete-btn"
                  className="cursor-pointer"
                >
                  <span>Ver como alumno</span>
                </StudioMenuItem>
              )}
              <StudioMenuItem
                onSelect={() => setIsConfigModalOpen(true)}
                data-testid="btn-configurar-islas"
                className="cursor-pointer"
              >
                <span>
                  Configurar islas ({Object.values(visibleIslands).filter(Boolean).length}/6)
                </span>
              </StudioMenuItem>
              <StudioMenuItem
                onSelect={() => {
                  if (typeof window !== "undefined") window.open(whatsappUrl, "_blank", "noopener,noreferrer");
                }}
                data-testid="whatsapp-direct-btn"
                className="cursor-pointer"
              >
                <span>Escribir por WhatsApp</span>
              </StudioMenuItem>
              <StudioMenuItem
                onSelect={handleExportarFicha}
                data-testid="student-menu-exportar-ficha"
                className="cursor-pointer"
              >
                <span>Exportar ficha</span>
              </StudioMenuItem>
              {/* GOZS-1374: ya de baja, la acción es «Reactivar» del aviso. GOZS-1412: el permiso
                  financiero controla visibilidad, no operación; cualquier entrenador del alumno da de baja. */}
              {puedeOperarCuenta && !alumnoDeBaja && (
                <>
                  <StudioMenuSeparator />
                  <StudioMenuItem
                    onSelect={() => setDarDeBajaAbierto(true)}
                    data-testid="student-menu-dar-de-baja"
                    className="cursor-pointer text-danger-soft-foreground focus:bg-danger-soft focus:text-danger-soft-foreground"
                  >
                    <span>Dar de baja</span>
                  </StudioMenuItem>
                </>
              )}
            </StudioMenuContent>
          </StudioMenu>
        </div>
      </div>

      {alumnoDeBaja && (
        <AvisoBaja
          nombre={alumno.nombre_completo}
          fechaBaja={alumno.fecha_baja}
          onReactivar={
            puedeOperarCuenta ? () => cambiarEstadoCuentaAlumno(alumno.id, "ACTIVO") : undefined
          }
        />
      )}

      <EditarPerfilHoja
        open={editarPerfilAbierto}
        onOpenChange={setEditarPerfilAbierto}
        alumno={alumno}
        actividades={alumnoActividadesStudio.filter((a) => a.alumno_id === alumno.id)}
        puedeVerFinanzas={puedeVerFinanzas}
        contratacionArancel={
          contratacionesRealesAlumno.length === 1 ? contratacionesRealesAlumno[0]! : null
        }
        onGuardar={(cambios) => actualizarPerfilAlumno(alumno.id, cambios)}
      />

      <DarDeBajaDialog
        open={darDeBajaAbierto}
        onOpenChange={setDarDeBajaAbierto}
        nombre={alumno.nombre_completo}
        onConfirmar={() => cambiarEstadoCuentaAlumno(alumno.id, "BAJA_ADMINISTRATIVA")}
      />

      {/* Región accesible aria-live para anunciar reordenamiento y cambios de personalización */}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
        data-testid="student-detail-live-announcer"
      >
        {liveAnnouncement}
      </div>

      {/* Banner de Modo Canvas / Personalizar */}
      {isPersonalizing && (
        <div
          data-testid="banner-modo-canvas"
          className="flex items-center justify-between s-bloque border border-primary bg-accent s-t-sec"
        >
          <div className="flex items-center gap-2">
            <Settings className="s-ic s-ic-16" aria-hidden="true" />
            <span>
              <strong>Modo Personalizar Activo:</strong> Arrastrá los paneles desde su asa para reordenarlos o usá [-] para colapsarlos. La disposición se guarda automáticamente en este dispositivo.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <StudioButton
              type="button"
              variant="outline"
              size="sm"
              onClick={resetLayout}
              
            >
              Restablecer
            </StudioButton>
            <StudioButton
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setIsPersonalizing(false);
                announce("Modo Personalizar desactivado");
              }}
              
            >
              Listo
            </StudioButton>
          </div>
        </div>
      )}

      {/* Canvas Modular de Islas Autónomas y Colapsables con Layout en 2 Columnas Balanceado (GOZS-395) */}
      <div
        data-testid="student-detail-modular-canvas"
        className="space-y-4 pt-2 max-w-full overflow-x-hidden"
      >
        {/* Upper Timeline Ribbon (Sesiones) */}
        {visibleIslands["timeline"] !== false && (
          <div data-testid="canvas-row-timeline" className="w-full min-w-0" {...bloqueCascada("timeline", 1)}>
            {renderIsland("timeline", 0, 1)}
          </div>
        )}

        {/* Grilla balanceada en 2 columnas en desktop (≥ 960px) y 1 columna en < 960px */}
        <div
          data-testid="student-detail-grid-columns"
          className="grid grid-cols-1 min-[960px]:grid-cols-12 gap-4 items-start w-full max-w-full overflow-x-hidden"
        >
          {/* Columna Izquierda (≥ 960px: 8 cols): Rutina y Fuerza */}
          <div
            data-testid="canvas-column-left"
            className="space-y-4 w-full min-w-0 col-span-1 min-[960px]:col-span-8"
          >
            {layoutColumns.left
              .filter((id) => visibleIslands[id] !== false)
              .map((id, index, arr) => (
                <div key={id} className="w-full min-w-0" {...bloqueCascada(id, index === 0 ? 2 : 4)}>
                  {renderIsland(id, index, arr.length)}
                </div>
              ))}
          </div>

          {/* Columna Derecha (≥ 960px: 4 cols): Salud, Actividad y Membresía */}
          <div
            data-testid="canvas-column-right"
            className="space-y-4 w-full min-w-0 col-span-1 min-[960px]:col-span-4"
          >
            {layoutColumns.right
              .filter((id) => visibleIslands[id] !== false)
              .map((id, index, arr) => (
                <div key={id} className="w-full min-w-0" {...bloqueCascada(id, index === 0 ? 3 : 4)}>
                  {renderIsland(id, index, arr.length)}
                </div>
              ))}
          </div>
        </div>
      </div>

      {/* Diálogo de Configuración de Visibilidad de Islas en el Canvas */}
      <Dialog open={isConfigModalOpen} onOpenChange={setIsConfigModalOpen}>
        <DialogContent
          layout="sections"
          size="sm"
          fullOnMobile
          aria-labelledby="dialog-configurar-islas-titulo"
          data-testid="dialog-configurar-islas"
        >
          <DialogHeader>
            <DialogTitle id="dialog-configurar-islas-titulo" className="inline-flex items-center gap-2">
              <Settings className="s-ic s-ic-20" aria-hidden="true" />
              Personalizar Islas del Canvas
            </DialogTitle>
            <DialogDescription>
              Elegí qué componentes ver u ocultar en la vista del alumno.
            </DialogDescription>
          </DialogHeader>

          <DialogBody>
            {[
              { id: "timeline", title: "Sesiones", desc: "Cronología de sesiones y cargas pico", icon: Timer },
              { id: "activity_feed", title: "Bitácora Omnicanal (Feed)", desc: "Eventos, cobros y mensajes en vivo", icon: ClipboardList },
              { id: "routine_workbench", title: "Workbench de Rutinas", desc: "Rutina activa, pasadas y registros", icon: Dumbbell },
              { id: "metricas_1rm", title: "Telemetría de Cargas & 1RM", desc: "Sobrecarga progresiva y peso corporal", icon: TrendingUp },
              { id: "salud_anamnesis", title: "Clínica & Dolor", desc: "Anamnesis, molestias y bitácora del coach", icon: Activity },
              { id: "administracion", title: "Gestión Administrativa", desc: "Cuotas, historial de pagos y staff", icon: CreditCard },
            ].map((item) => (
              <SettingRow
                key={item.id}
                icon={item.icon}
                title={item.title}
                description={item.desc}
                control="checkbox"
                checked={visibleIslands[item.id] !== false}
                onChange={() => toggleIslandVisibility(item.id)}
              />
            ))}
          </DialogBody>

          <DialogFooter>
            <StudioButton
              type="button"
              variant="ghost"
              onClick={() => {
                const allVisible = {
                  timeline: true,
                  activity_feed: true,
                  routine_workbench: true,
                  metricas_1rm: true,
                  salud_anamnesis: true,
                  administracion: true,
                };
                setVisibleIslands(allVisible);
                saveLayoutToStorage(canvasRows, collapsedIslands, isFeedRailCollapsed, allVisible);
              }}
            >
              Mostrar Todas
            </StudioButton>
            <StudioButton type="button" variant="default" onClick={() => setIsConfigModalOpen(false)}>
              Listo
            </StudioButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* DIÁLOGO ACCESIBLE PARA REGISTRAR PAGO (GOZS-247) */}
      {puedeVerFinanzas && (
      <dialog
        ref={dialogoPagoRef}
        className="s-dialogo s-dialogo--chico"
        aria-labelledby="dialog-registrar-pago-titulo"
        data-testid="dialog-registrar-pago"
      >
        <form onSubmit={handleConfirmarRegistroPago} className="s-dialogo__form">
          <div className="s-dialogo__cab">
            <h3 id="dialog-registrar-pago-titulo" className="s-dialogo__titulo">
              Registrar Pago de Cuota
            </h3>
            <IconButton
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleCerrarDialogoPago}
              aria-label="Cerrar diálogo"
            >
              <X className="s-ic s-ic-16" aria-hidden="true" />
            </IconButton>
          </div>

          <div className="s-dialogo__cuerpo space-y-4">
            <div className="s-bloque space-y-1">
              <p>
                <span className="s-t-strong">Alumno:</span> {alumno.nombre_completo}
              </p>
              <p>
                <span className="s-t-strong">Actividad:</span> {actividadFrecuencia.etiqueta}
              </p>
              <p className="s-t-sec">
                Ciclo anclado al día {contratacion.dia_vencimiento} de cada mes.
              </p>
            </div>

            <Field label="Monto a abonar ($ ARS)">
              <Input
                type="number"
                inputMode="decimal"
                required
                min="0"
                step="100"
                value={modalMonto}
                onChange={(e) => setModalMonto(Number(e.target.value) || 0)}
                data-testid="input-monto-pago"
              />
            </Field>

            <OptionCardGroup type="radio" columns={2} aria-label="Medio de Pago">
              <OptionCard
                name="medio-pago"
                title="Transferencia"
                description="CBU / MP"
                checked={modalMedio === "TRANSFERENCIA"}
                onChange={() => setModalMedio("TRANSFERENCIA")}
                data-testid="btn-medio-transferencia"
              />
              <OptionCard
                name="medio-pago"
                title="Efectivo"
                description="En gimnasio"
                checked={modalMedio === "EFECTIVO"}
                onChange={() => setModalMedio("EFECTIVO")}
                data-testid="btn-medio-efectivo"
              />
            </OptionCardGroup>

            <Field label="Nota de pago o descuento" optional>
              <Input
                type="text"
                value={modalNota}
                onChange={(e) => setModalNota(e.target.value)}
                placeholder="Ej: Descuento 20% acordado"
                data-testid="input-nota-pago"
              />
            </Field>
          </div>

          <div className="s-dialogo__pie">
            <StudioButton
              type="button"
              variant="outline"
              onClick={handleCerrarDialogoPago}
              data-testid="btn-cancelar-pago"
            >
              Cancelar
            </StudioButton>
            <StudioButton
              type="submit"
              variant="default"
              disabled={isRegistrandoPago}
              data-testid="btn-confirmar-pago"
            >
              {isRegistrandoPago ? "Guardando…" : "Confirmar pago"}
            </StudioButton>
          </div>
        </form>
      </dialog>
      )}

      {/* Modal Asignar / Cambiar Plan de Membresía (Multiactividad GOZS-362 / GOZS-642) */}
      {puedeVerFinanzas && (
      <ModalAsignarPlan
        abierto={modalAsignarPlanAbierto}
        onCerrar={() => setModalAsignarPlanAbierto(false)}
        alumnoId={alumno.id}
        alumnoNombre={alumno.nombre_completo}
        planesDisponibles={planesCobros.filter((p) => p.activo !== false)}
        tienePlanesActivos={todasContratacionesAlumno.length > 0}
        onConfirmar={async ({ alumnoId, planId, actividad, esAdicional, monto, pagado, medioPago, concepto, notas }) => {
          await vincularPlanMembresiaAlumno({
            alumnoId,
            planId: planId || null,
            actividad,
            monto,
            pagado,
            medioPago,
            esAdicional,
            concepto,
            notas,
          });
          setModalAsignarPlanAbierto(false);
        }}
      />
      )}
      {/* GOZS-1586: sumar una actividad en paralelo, con el selector y el plan sugerido del alta. */}
      {puedeVerFinanzas && (
      <AgregarActividadModal
        abierto={modalAgregarActividadAbierto}
        onCerrar={() => setModalAgregarActividadAbierto(false)}
        alumnoNombre={alumno.nombre_completo}
        planes={planesCobros}
        actividadesActuales={actividadesContratadas}
        onConfirmar={async (nuevas) => {
          for (const n of nuevas) {
            await vincularPlanMembresiaAlumno({
              alumnoId: alumno.id,
              planId: n.planId,
              actividad: n.actividad,
              monto: n.monto,
              esAdicional: true,
              concepto: n.planNombre ?? undefined,
              vecesPorSemana: n.vecesPorSemana,
              paseLibre: n.paseLibre,
            });
          }
        }}
      />
      )}
    </div>
  );
}
