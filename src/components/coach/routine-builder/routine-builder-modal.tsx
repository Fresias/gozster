"use client";

import * as React from "react";
import { supabase } from "@/lib/supabase/client";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Chip, ChipButton } from "@/components/ui/chip";
import { DraftNumberInput } from "@/components/ui/draft-number-input";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { NumberField } from "@/components/ui/number-field";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ActionBar } from "@/components/ui/action-bar";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRightLeft,
  Calendar,
  Check,
  CheckCircle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Dumbbell,
  Lightbulb,
  LinkIcon,
  Plus,
  Trash2,
  Video,
  Wrench,
  X,
} from "@/components/ui/icons";
import { Segmented } from "@/components/ui/segmented";
import { StudioButton, StudioIconButton, StudioTabs } from "@/components/coach/glass";
import { useVolverFoco } from "../use-volver-foco";
import { nombreUnico } from "@/lib/rutinas-biblioteca";
import { copiarDiaARutina, guardarRutinaConArbol, type RutinaGuardada } from "@/services/rutinas-service";
import { validarRutina, claveRutina, claveDia, claveEjercicio, pistaRangoReps } from "@/lib/validar-rutina";
import { formatRangoSegundos, leerRangoSegundos, pistaRangoSegundos } from "@/lib/rango-segundos";
import { RangoSegundosInput } from "@/components/ui/rango-segundos-input";
import {
  asignarGrupo,
  igualarSeriesAlPrimero,
  moverEjercicio,
  normalizarSuperseries,
  numerosSuperserieDelDia,
} from "@/lib/superseries";
import { duplicarDia } from "@/lib/copiar-dia";
import {
  EQUIPAMIENTO_TAGS_V12,
  esEjercicioArchivado,
  esEjercicioPropio,
  filtrarCatalogoEjercicios,
  GRUPOS_MUSCULARES_MACRO_V12,
  MOLESTIAS_EXCLUSION_V12,
  NIVELES_CATALOGO_V12,
  obtenerEjerciciosArchivadosEnRutina,
  obtenerFamiliasDisponibles,
  TEXTO_EJERCICIO_PROPIO,
  TEXTO_RUTINA_CON_ARCHIVADOS,
} from "@/lib/catalogo-ejercicios-v12";
import { ordenarPorRelevanciaBusqueda } from "@/lib/buscar-ejercicio";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { CatalogoEjerciciosLista } from "./catalogo-ejercicios-lista";
import { ConfirmarBorrarDia } from "./confirmar-borrar-dia";
import { FiltrosPrincipalesEjercicios } from "@/components/coach/filtros-principales-ejercicios";
import {
  coincideFiltrosPrincipales,
  facetasDesdeCatalogo,
  FILTROS_PRINCIPALES_VACIOS,
  type FiltrosPrincipales,
} from "@/lib/filtros-ejercicios";
import { parsePyramidSeriesCount } from "@/lib/routine-helpers";
import { ExercisePreviewModal, type ExercisePreviewData } from "./exercise-preview-modal";
import { QuickSwapModal } from "../quick-swap-modal";
import { SustituirEjercicioModal } from "./sustituir-ejercicio-modal";
import { sustituirEjercicioEnDias } from "@/lib/sugerir-sustitutos";
import { RoutineBuilderWeeklyBoard } from "./routine-builder-weekly-board";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { Ejercicio, DiaRutina, EjercicioEnRutina, PlanEntrenamiento } from "@/types/database.types";
import { useCatalogoBajoDemanda } from "@/lib/studio-hidratacion";
import { useArbolDePlan } from "@/lib/arbol-de-plan";
import { idUsuarioValidado } from "@/lib/identidad-alumno";

export const TAGS_RUTINA_PREDEFINIDAS = [
  "Fuerza",
  "Hipertrofia",
  "Rehabilitación",
  "Potencia",
  "Peso Corporal",
] as const;

export type TagRutina = typeof TAGS_RUTINA_PREDEFINIDAS[number];

export interface BuilderExercise {
  id: string;
  ejercicio_id: string;
  nombre: string;
  series: number | null;
  repeticiones: string;
  descanso_segundos: number | null;
  /** GOZS-1499: tope del rango de descanso ("60/90" → 60 y 90); null = descanso fijo. */
  descanso_max_segundos?: number | null;
  rpe_objetivo: number | string | null;
  tempo: string;
  tempo_activo: boolean;
  force_rpe_required: boolean;
  notas: string;
  es_superserie: boolean;
  grupo_superserie: number | null;
  tipo_serie: "NORMAL" | "WARMUP" | "DROPSET";
  url_video?: string | null;
  tipo_medicion?: "REPS" | "TIEMPO";
  tiempo_objetivo_segundos?: number | null;
  es_unilateral?: boolean;
}

export interface BuilderDay {
  id: string;
  nombre: string;
  orden: number;
  ejercicios: BuilderExercise[];
}

interface RoutineBuilderModalProps {
  isOpen: boolean;
  onClose: () => void;
  alumnoId?: string;
  alumnoNombre?: string;
  planInicial?: PlanEntrenamiento | null;
  /** Nombres ya usados: "Guardar como rutina nueva" los evita con sufijo "(copia N)". */
  nombresExistentes?: string[];
  diasIniciales?: DiaRutina[];
  ejerciciosEnRutinaIniciales?: EjercicioEnRutina[];
  catalogoEjercicios: Ejercicio[];
  /** OPT-07: plan guardado con su árbol y los otros planes que tocó la RPC (sin relecturas). */
  onRoutineSaved?: (guardada: RutinaGuardada) => void;
  /** Plan archivado con versión sucesora: se consulta, no se guarda. */
  soloLectura?: boolean;
  /** Modo incrustado a pantalla completa sin backdrop fijo (GOZS-345) */
  embedded?: boolean;
  /** Modo inicial del constructor: "modal" (clásico por pasos) o "tablero" (planner semanal) */
  initialMode?: "modal" | "tablero";
}

export const DEFAULT_BUILDER_DAYS: BuilderDay[] = [];

export type SaveMode = "guardar" | "version" | "nueva" | "plantilla";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Solo los IDs persistidos (UUID) viajan a la RPC: los sintéticos locales ("builder-day-…", "be-…") se insertan como nuevos
const idPersistido = (id: string) => (UUID_RE.test(id) ? { id } : {});

const GENERIC_SAVE_ERROR = "No se pudo guardar la rutina. Intenta de nuevo.";
const OFFLINE_SAVE_ERROR = "Sin conexión: tus cambios siguen acá y se guardan cuando vuelva la red";

// Error de red (no de negocio): sin conexión o fetch caído
export function esErrorDeRed(err: any) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  return err instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(String(err?.message ?? err));
}

export function buildGuardarRutinaPayload(input: {
  planId?: string;
  version?: string;
  comoNueva: boolean;
  /** Copia independiente en "Mis plantillas" (alumno_id NULL) sin tocar el plan origen. */
  comoPlantilla?: boolean;
  nombre: string;
  comentarios: string;
  alumnoId?: string;
  estado?: "BORRADOR" | "ACTIVO";
  tags?: string[];
  days: BuilderDay[];
}) {
  const comoPlantilla = Boolean(input.comoPlantilla);
  // Edición in-place: conservar dias_rutina.id / ejercicios_en_rutina.id para no romper el historial
  const enSitio = Boolean(input.planId) && !input.comoNueva && !comoPlantilla;
  return {
    ...(input.planId ? { plan_id: input.planId } : {}),
    ...(input.planId && input.version ? { version: input.version } : {}),
    ...(input.comoNueva && !comoPlantilla ? { como_nueva: true } : {}),
    ...(comoPlantilla ? { como_plantilla: true } : {}),
    nombre: input.nombre,
    comentarios: input.comentarios,
    ...(input.tags ? { tags: input.tags } : {}),
    ...(input.alumnoId && !comoPlantilla ? { alumno_id: input.alumnoId } : {}),
    ...(input.estado ? { estado: input.estado } : {}),
    dias: input.days.map((d) => ({
      ...(enSitio ? idPersistido(d.id) : {}),
      nombre: d.nombre,
      ejercicios: d.ejercicios.map((e, idx, arr) => {
        const esSuperserie = e.grupo_superserie !== null;
        const esUltimoDeSuperserie =
          esSuperserie &&
          !arr
            .slice(idx + 1)
            .some((other) => other.grupo_superserie !== null && other.grupo_superserie === e.grupo_superserie);
        const esIntermedioSuperserie = esSuperserie && !esUltimoDeSuperserie;
        const sinDescanso = esIntermedioSuperserie || e.tipo_serie === "DROPSET";
        const descanso_segundos = sinDescanso ? 0 : e.descanso_segundos;
        const descanso_max_segundos = sinDescanso ? null : (e.descanso_max_segundos ?? null);
        // TIEMPO: "30/45" viaja normalizado en repeticiones y el mínimo en tiempo_objetivo_segundos (temporizador)
        const tiempo = e.tipo_medicion === "TIEMPO" ? leerRangoSegundos(e.repeticiones) : null;
        const tiempoMin = tiempo !== null && Number.isInteger(tiempo.min) ? tiempo.min! : null;

        return {
          ...(enSitio ? idPersistido(e.id) : {}),
          ejercicio_id: e.ejercicio_id,
          nombre: e.nombre,
          series: e.series,
          repeticiones: tiempoMin !== null ? formatRangoSegundos(tiempoMin, tiempo!.max) : e.repeticiones,
          descanso_segundos,
          descanso_max_segundos,
          rpe_objetivo: e.rpe_objetivo,
          notas: e.notas || null,
          es_superserie: e.es_superserie,
          grupo_superserie: e.grupo_superserie,
          tempo: e.tempo,
          tempo_activo: e.tempo_activo,
          tipo_serie: e.tipo_serie,
          force_rpe_required: e.force_rpe_required,
          tipo_medicion: e.tipo_medicion ?? "REPS",
          tiempo_objetivo_segundos: tiempoMin ?? e.tiempo_objetivo_segundos ?? null,
          es_unilateral: Boolean(e.es_unilateral),
        };
      }),
    })),
  };
}

// GZ010/GZ011 (conflicto de versión) = error de negocio con mensaje ya humano; cualquier otro se oculta tras el genérico
export function clasificarErrorGuardado(err: any, modo: SaveMode) {
  const esNegocio = err?.code === "GZ010" || err?.code === "GZ011";
  const sinRed = !esNegocio && esErrorDeRed(err);
  const mensaje = esNegocio ? String(err.message) : sinRed ? OFFLINE_SAVE_ERROR : GENERIC_SAVE_ERROR;
  return {
    mensaje,
    needsNewVersion: esNegocio && modo === "guardar" && /sesiones registradas/i.test(mensaje),
    detalle: [err?.code, err?.message, err?.details].filter(Boolean).join(" | ") || String(err),
  };
}

// Resumen para errores_app: nunca el payload completo
export function resumenPayload(p: ReturnType<typeof buildGuardarRutinaPayload>) {
  return {
    nombre: p.nombre,
    dias: p.dias.length,
    ejercicios: p.dias.reduce((n, d) => n + d.ejercicios.length, 0),
  };
}

export function mapPlanToBuilderDays(
  planId: string,
  dias: DiaRutina[],
  ejerciciosEnRutina: EjercicioEnRutina[],
  catalogo: Ejercicio[],
): BuilderDay[] {
  const planDias = dias
    .filter((d) => d.plan_id === planId)
    .sort((a, b) => a.orden - b.orden);

  if (planDias.length === 0) return DEFAULT_BUILDER_DAYS;

  return planDias.map((d) => {
    const dEjercicios = ejerciciosEnRutina
      .filter((er) => er.dia_id === d.id)
      .sort((a, b) => a.orden - b.orden)
      .map((er) => {
        const ej = catalogo.find((e) => e.id === er.ejercicio_id);
        const grupoNum =
          typeof er.grupo_superserie === "number"
            ? er.grupo_superserie
            : typeof er.grupo_superserie === "string"
            ? parseInt((er.grupo_superserie as string).replace(/\D/g, ""), 10) || null
            : null;
        return {
          id: er.id,
          ejercicio_id: er.ejercicio_id ?? "",
          nombre: (er as any).nombre_ejercicio_custom || ej?.nombre || "Ejercicio",
          series: er.series,
          repeticiones: er.repeticiones,
          descanso_segundos: er.descanso_segundos,
          descanso_max_segundos: er.descanso_max_segundos ?? null,
          rpe_objetivo: er.rpe_objetivo ?? null,
          tempo: er.tempo ?? "2-0-1-0",
          tempo_activo: Boolean((er as any).tempo_activo),
          force_rpe_required: Boolean((er as any).force_rpe_required),
          notas: er.notas ?? "",
          es_superserie: Boolean(er.es_superserie),
          grupo_superserie: grupoNum,
          tipo_serie: er.tipo_serie ?? "NORMAL",
          url_video: ej?.url_video ?? null,
          tipo_medicion: (er as any).tipo_medicion ?? "REPS",
          tiempo_objetivo_segundos:
            typeof (er as any).tiempo_objetivo_segundos === "number"
              ? (er as any).tiempo_objetivo_segundos
              : null,
          es_unilateral: Boolean((er as any).es_unilateral),
        };
      });

    return {
      id: d.id,
      nombre: d.nombre,
      orden: d.orden,
      ejercicios: dEjercicios,
    };
  });
}

/** K11 · Ayuda de un control: reemplaza al `title` nativo. Sin texto, deja pasar el hijo tal cual. */
function Ayuda({ texto, children }: { texto?: string; children: React.ReactElement }) {
  if (!texto) return children;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{texto}</TooltipContent>
    </Tooltip>
  );
}

/**
 * OPT-15 (GOZS-1667): el árbol de cada plan se pide al abrirlo. El editor se monta recién cuando el árbol
 * de `planInicial` está en el store: abrirlo antes lo mostraría vacío y guardar borraría los días.
 */
export function RoutineBuilderModal(props: RoutineBuilderModalProps) {
  const { isOpen, embedded = false, onClose, planInicial } = props;
  const arbol = useArbolDePlan(isOpen && planInicial ? planInicial.id : null);
  if (!isOpen || arbol.listo) return <RoutineBuilderEditor {...props} />;

  const contenido = (
    <div
      className="flex flex-col items-center gap-3 py-10 text-center"
      data-testid="routine-builder-cargando-arbol"
      role="status"
      aria-live="polite"
    >
      {arbol.error ? (
        <>
          <p className="text-sm text-muted-foreground">No pudimos cargar los días de esta rutina.</p>
          <StudioButton variant="secondary" size="sm" onClick={arbol.reintentar} data-testid="routine-builder-reintentar-arbol">
            Reintentar
          </StudioButton>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">Cargando la rutina…</p>
      )}
    </div>
  );

  if (embedded) {
    return (
      <Card className="flex w-full flex-col p-4 lg:p-5" data-testid="routine-builder-modal" data-constructor-rutina="">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{planInicial?.nombre}</h2>
          <StudioButton variant="ghost" size="sm" onClick={onClose} data-testid="routine-builder-back-btn">
            <ArrowLeft className="s-ic s-ic-16" aria-hidden="true" />
            Volver a Biblioteca
          </StudioButton>
        </div>
        {contenido}
      </Card>
    );
  }

  return (
    <Dialog open onOpenChange={(abierto) => !abierto && onClose()}>
      <DialogContent layout="sections" size="xl" fullOnMobile aria-labelledby="routine-builder-titulo" data-testid="routine-builder-modal">
        <DialogHeader>
          <DialogTitle id="routine-builder-titulo">{planInicial?.nombre}</DialogTitle>
        </DialogHeader>
        <DialogBody>{contenido}</DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function RoutineBuilderEditor({
  isOpen,
  onClose,
  alumnoId,
  alumnoNombre = "Plantilla Maestra",
  planInicial,
  nombresExistentes,
  soloLectura = false,
  diasIniciales,
  ejerciciosEnRutinaIniciales,
  catalogoEjercicios,
  onRoutineSaved,
  embedded = false,
  initialMode = "modal",
}: RoutineBuilderModalProps) {
  // ADR-007 T07 (GOZS-1545): el catálogo de ejercicios se pide al abrir esto, no en el arranque.
  useCatalogoBajoDemanda();
  const studioBuilderMode = useCoachStudioStore((s) => s.routineBuilderMode);
  const setStudioBuilderMode = useCoachStudioStore((s) => s.setRoutineBuilderMode);
  const [viewMode, setViewMode] = React.useState<"modal" | "tablero">(
    () => initialMode ?? studioBuilderMode ?? "modal"
  );

  const handleSetViewMode = (mode: "modal" | "tablero") => {
    setViewMode(mode);
    setStudioBuilderMode(mode);
  };

  const [planName, setPlanName] = React.useState(() => planInicial?.nombre ?? "");
  const [comentarios, setComentarios] = React.useState(() => planInicial?.comentarios ?? "");
  const [selectedTags, setSelectedTags] = React.useState<string[]>(() => (planInicial as any)?.tags ?? []);
  const [days, setDays] = React.useState<BuilderDay[]>(() => {
    if (planInicial) {
      return mapPlanToBuilderDays(
        planInicial.id,
        diasIniciales ?? [],
        ejerciciosEnRutinaIniciales ?? [],
        catalogoEjercicios
      );
    }
    return DEFAULT_BUILDER_DAYS;
  });
  const baselineRef = React.useRef("");
  // Hasta que el efecto de abajo fija la línea base, el estado puede ser el de la apertura anterior
  const [baselineLista, setBaselineLista] = React.useState(false);

  // Candado síncrono (el estado llega tarde al 2º/3er clic) que se mantiene hasta cerrar el modal
  const lockRef = React.useRef(false);
  // Guardado pendiente por falta de red: se reintenta una sola vez al volver `online`
  const pendienteRef = React.useRef<SaveMode | null>(null);
  const guardarRef = React.useRef<(modo: SaveMode) => Promise<void>>(async () => {});
  const [estado, setEstado] = React.useState<"BORRADOR" | "ACTIVO">("BORRADOR");
  // El selector de estado solo aplica a plantillas (sin alumno): en planes de alumno la RPC lo ignora
  const esPlantilla = planInicial ? !planInicial.alumno_id : !alumnoId;

  // updated_at que leyó este cliente; se refresca tras cada guardado (GOZS-318)
  const versionRef = React.useRef<string | undefined>(planInicial?.updated_at);

  React.useEffect(() => {
    if (!isOpen) {
      setBaselineLista(false);
      lockRef.current = false;
      pendienteRef.current = null;
      return;
    }
    if (lockRef.current) return; // guardando o ya guardado: no pisar lo que hay en pantalla
    versionRef.current = planInicial?.updated_at;
    setNeedsNewVersion(false);
    setAsignarAlumno(false);
    setTambienPlantilla(false);
    setErrorMessage(null);
    setTocados(new Set());
    setVerErrores(false);
    if (planInicial) {
      setPlanName(planInicial.nombre);
      setComentarios(planInicial.comentarios ?? "");
      setEstado(planInicial.estado === "ACTIVO" ? "ACTIVO" : "BORRADOR");
      const initTags = Array.isArray((planInicial as any).tags) ? (planInicial as any).tags : [];
      setSelectedTags(initTags);
      const mapped = mapPlanToBuilderDays(
        planInicial.id,
        diasIniciales ?? [],
        ejerciciosEnRutinaIniciales ?? [],
        catalogoEjercicios,
      );
      setDays(mapped);
      baselineRef.current = JSON.stringify([planInicial.nombre, planInicial.comentarios ?? "", initTags, mapped]);
    } else {
      setPlanName("");
      setComentarios("");
      setSelectedTags([]);
      setEstado("BORRADOR");
      setDays(DEFAULT_BUILDER_DAYS);
      baselineRef.current = JSON.stringify([
        "",
        "",
        [],
        DEFAULT_BUILDER_DAYS,
      ]);
    }
    setBaselineLista(true);
  }, [isOpen, planInicial, diasIniciales, ejerciciosEnRutinaIniciales, catalogoEjercicios]);

  const handleToggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const [selectedDayIdx, setSelectedDayIdx] = React.useState(0);
  // Grupo del circuito de superserie abierto: los ejercicios nuevos entran hasta cerrarlo
  const [openCircuit, setOpenCircuit] = React.useState<number | null>(null);
  const [showCatalogModal, setShowCatalogModal] = React.useState(false);
  const [catalogSearch, setCatalogSearch] = React.useState("");
  // GOZS-1501: mismos filtros principales que la pestaña Ejercicios (patrón → sub-patrón, enfoque).
  const [catalogPrincipales, setCatalogPrincipales] = React.useState<FiltrosPrincipales>(FILTROS_PRINCIPALES_VACIOS);
  const catalogBloque = catalogPrincipales.bloque === null ? "" : String(catalogPrincipales.bloque);
  const [catalogFamilia, setCatalogFamilia] = React.useState("");
  const [catalogEquipamiento, setCatalogEquipamiento] = React.useState("");
  const [catalogGrupoMacro, setCatalogGrupoMacro] = React.useState("");
  const [catalogNivel, setCatalogNivel] = React.useState("");
  const [catalogMolestiaExcluida, setCatalogMolestiaExcluida] = React.useState("");
  const [catalogSoloUnilateral, setCatalogSoloUnilateral] = React.useState(false);
  const [catalogSoloAltoRendimiento, setCatalogSoloAltoRendimiento] = React.useState(false);
  const [swapTarget, setSwapTarget] = React.useState<BuilderExercise | null>(null);
  // GOZS-1500: sustitución general (sin molestia) conservando la prescripción
  const [sustituirTarget, setSustituirTarget] = React.useState<BuilderExercise | null>(null);
  const [previewEjercicio, setPreviewEjercicio] = React.useState<{
    data: ExercisePreviewData;
    catalogo: Ejercicio | null;
    builderEx?: BuilderExercise | null;
  } | null>(null);
  const abrirPreviewRutina = (ej: BuilderExercise) => {
    const cat = catalogoEjercicios.find((c) => c.id === ej.ejercicio_id);
    setPreviewEjercicio({
      data: {
        ...(cat ?? {}),
        id: ej.ejercicio_id,
        nombre: ej.nombre,
        musculos_principales: cat?.musculos_principales ?? [],
        musculos_secundarios: cat?.musculos_secundarios ?? [],
        url_video: ej.url_video ?? cat?.url_video ?? null,
        url_video_2: cat?.url_video_2 ?? null,
        comentario: cat?.comentario ?? null,
        notas: ej.notas || null,
      },
      catalogo: null,
      builderEx: ej,
    });
  };
  const [isSaving, setIsSaving] = React.useState(false);
  const [saveSuccess, setSaveSuccess] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [needsNewVersion, setNeedsNewVersion] = React.useState(false);
  const [asignarAlumno, setAsignarAlumno] = React.useState(false);
  // Nombre con el que quedó la copia en "Mis plantillas" (modo "plantilla")
  const [plantillaGuardada, setPlantillaGuardada] = React.useState<string | null>(null);
  // GOZS-1498: "Copiar día a otra rutina" (null = ventana cerrada)
  const [copiaDia, setCopiaDia] = React.useState<{
    destino: string;
    copiando: boolean;
    error: string | null;
    hecho: string | null;
  } | null>(null);
  const planesCoach = useCoachStudioStore((s) => s.planes) ?? [];
  const alumnosCoach = useCoachStudioStore((s) => s.alumnos) ?? [];
  const coachId = useCoachStudioStore((s) => s.currentUserId);
  // GOZS-1497: rutina nueva para un alumno + copia independiente en Plantillas
  const [tambienPlantilla, setTambienPlantilla] = React.useState(false);
  const [copiaPlantilla, setCopiaPlantilla] = React.useState<string | null>(null);
  const ofreceTambienPlantilla = Boolean(alumnoId) && !planInicial && !soloLectura;
  // Editando el plan asignado de un alumno: los cambios aplican solo a ese plan
  const esEdicionAlumno = Boolean(planInicial?.alumno_id) && !soloLectura;
  // Errores visibles: por campo al salir de él (blur) y todos tras intentar guardar
  const [tocados, setTocados] = React.useState<Set<string>>(new Set());
  const [verErrores, setVerErrores] = React.useState(false);
  const daysParaValidar = React.useMemo(() => {
    return days.map((d) => ({
      ...d,
      ejercicios: d.ejercicios.map((e, idx, arr) => {
        const esSuperserie = e.grupo_superserie !== null;
        const esUltimo =
          esSuperserie &&
          !arr
            .slice(idx + 1)
            .some((other) => other.grupo_superserie !== null && other.grupo_superserie === e.grupo_superserie);
        const esIntermedio = esSuperserie && !esUltimo;
        return esIntermedio || e.tipo_serie === "DROPSET"
          ? { ...e, descanso_segundos: 0, descanso_max_segundos: null }
          : e;
      }),
    }));
  }, [days]);
  const { errores, avisos } = validarRutina({ nombre: planName, days: daysParaValidar });
  const errorDe = (clave: string) => (verErrores || tocados.has(clave) ? errores[clave] : undefined);
  const tocar = (clave: string) => setTocados((prev) => (prev.has(clave) ? prev : new Set(prev).add(clave)));
  // Studio v3: `Field` pone `id`, `aria-describedby` y `aria-invalid` (K3); acá solo queda lo propio del campo
  const propsCampo = (clave: string) => ({
    required: true,
    onBlur: () => tocar(clave),
  });

  React.useEffect(() => {
    if (!isOpen) return;
    const alVolverRed = () => {
      const modo = pendienteRef.current;
      pendienteRef.current = null;
      if (modo) void guardarRef.current(modo);
    };
    window.addEventListener("online", alVolverRed);
    return () => window.removeEventListener("online", alVolverRed);
  }, [isOpen]);

  const isDirty =
    isOpen &&
    baselineLista &&
    !saveSuccess &&
    JSON.stringify([planName, comentarios, selectedTags, days]) !== baselineRef.current;

  useVolverFoco(isOpen && !embedded);
  const onCloseRef = React.useRef(onClose);
  onCloseRef.current = onClose;

  // Confirmaciones propias (`ConfirmDialog`), en lugar de las ventanas nativas del navegador.
  const [confirmacion, setConfirmacion] = React.useState<
    { tipo: "salir"; desdeAtras: boolean } | { tipo: "borrar-dia"; index: number } | null
  >(null);
  /** Salir por «atrás»: retira la entrada centinela y vuelve a la página anterior, la que pidió el coach. */
  const salirPorAtrasRef = React.useRef<(() => void) | null>(null);

  // Con cambios sin guardar: aviso nativo al recargar/cerrar la pestaña y, al volver atrás, la misma
  // confirmación que "Cancelar". El modal no vive en la URL, así que se empuja una entrada centinela
  // (conservando el state de Next) para poder interceptar el "atrás" sin salir de la página.
  React.useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    const empujarCentinela = () =>
      window.history.pushState({ ...window.history.state, constructorSinGuardar: true }, "");
    let centinela = true;
    empujarCentinela();
    // `ConfirmDialog` no frena el código como la ventana nativa: la centinela se repone enseguida (un
    // segundo «atrás» vuelve a caer acá) y, si el coach descarta, se retroceden las dos entradas juntas.
    const onPopState = () => {
      empujarCentinela();
      setConfirmacion({ tipo: "salir", desdeAtras: true });
    };
    salirPorAtrasRef.current = () => {
      centinela = false;
      onCloseRef.current();
      window.history.go(-2);
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("popstate", onPopState);
      salirPorAtrasRef.current = null;
      if (centinela) window.history.back(); // se cerró por otra vía (guardar/cancelar): no dejar la entrada
    };
  }, [isDirty]);

  if (!isOpen && embedded) return null;

  const currentDay = days[selectedDayIdx] || days[0];
  const diaId = currentDay?.id ?? "";

  // Toda acción sobre el día actual termina normalizando: ningún grupo queda de 1 ni partido,
  // y cada superserie toma las series de su primer ejercicio (sumar, unir, mover o quitar)
  const actualizarDiaActual = (fn: (lista: BuilderExercise[]) => BuilderExercise[]) => {
    setDays((prev) =>
      normalizarSuperseries(
        prev.map((d, idx) => (idx === selectedDayIdx ? { ...d, ejercicios: fn(d.ejercicios) } : d)),
        openCircuit
      ).map((d, idx) => (idx === selectedDayIdx ? { ...d, ejercicios: igualarSeriesAlPrimero(d.ejercicios) } : d))
    );
  };

  // Cambiar de día cierra el circuito abierto (no puede cruzar días)
  const irADia = (idx: number) => {
    setOpenCircuit(null);
    setDays((prev) => normalizarSuperseries(prev, null));
    setSelectedDayIdx(idx);
  };

  const handleClose = () => {
    const dirty = JSON.stringify([planName, comentarios, selectedTags, days]) !== baselineRef.current;
    if (dirty) {
      setConfirmacion({ tipo: "salir", desdeAtras: false });
      return;
    }
    onClose();
  };

  const handleAddDay = () => {
    const nextOrder = days.length + 1;
    const newDay: BuilderDay = {
      id: `builder-day-${Date.now()}`,
      nombre: `Día ${nextOrder}`,
      orden: nextOrder,
      ejercicios: [],
    };
    setOpenCircuit(null);
    setDays(normalizarSuperseries([...days, newDay], null));
    setSelectedDayIdx(days.length);
  };

  const handleMoveDay = (index: number, direction: "UP" | "DOWN") => {
    const targetIdx = direction === "UP" ? index - 1 : index + 1;
    if (targetIdx < 0 || targetIdx >= days.length) return;
    const list = [...days];
    const [moved] = list.splice(index, 1);
    if (!moved) return;
    list.splice(targetIdx, 0, moved);
    setDays(list.map((d, i) => ({ ...d, orden: i + 1 })));
    setSelectedDayIdx(targetIdx);
  };

  const handleRemoveDay = (index: number = selectedDayIdx) => {
    const dia = days[index];
    if (!dia || days.length <= 1) return;
    if (dia.ejercicios.length > 0) {
      setConfirmacion({ tipo: "borrar-dia", index });
      return;
    }
    borrarDia(index);
  };

  const borrarDia = (index: number) => {
    setOpenCircuit(null);
    setDays(days.filter((_, i) => i !== index).map((d, i) => ({ ...d, orden: i + 1 })));
    setSelectedDayIdx(Math.min(selectedDayIdx > index ? selectedDayIdx - 1 : selectedDayIdx, days.length - 2));
  };

  // GOZS-1498: la copia (IDs y superseries propias) entra a continuación del día y queda seleccionada
  const handleDuplicateDay = (index: number = selectedDayIdx) => {
    if (!days[index]) return;
    setOpenCircuit(null);
    setDays(normalizarSuperseries(duplicarDia(days, index), null));
    setSelectedDayIdx(index + 1);
  };

  // Rutinas propias donde se puede pegar el día: ni esta, ni las archivadas (INACTIVO)
  const rutinasDestino = planesCoach
    .filter((p) => p.id !== planInicial?.id && p.estado !== "INACTIVO" && (!coachId || p.profesor_id === coachId))
    .map((p) => {
      const alumno = p.alumno_id ? alumnosCoach.find((a) => a.id === p.alumno_id) : null;
      const duenio = p.alumno_id ? alumno?.nombre_completo ?? "Alumno" : "Plantilla";
      return { value: p.id, label: `${p.nombre} · ${duenio}` };
    })
    .sort((a, b) => a.label.localeCompare(b.label, "es"));

  // GOZS-1498 + OPT-07: un solo viaje. La RPC agrega el día al final de la rutina destino (con superseries
  // propias), chequea la versión que conoce este Studio (GZ011 si cambió en otra pestaña) y devuelve el árbol.
  const handleCopyDayToRoutine = async () => {
    const dia = currentDay;
    if (!copiaDia?.destino || !dia || copiaDia.copiando) return;
    setCopiaDia({ ...copiaDia, copiando: true, error: null, hecho: null });
    try {
      const [diaLimpio] = normalizarSuperseries([dia], null, true);
      const [diaPayload] = buildGuardarRutinaPayload({
        comoNueva: true,
        nombre: "",
        comentarios: "",
        days: [diaLimpio!],
      }).dias;
      const version = planesCoach.find((p) => p.id === copiaDia.destino)?.updated_at ?? null;
      const destino = await copiarDiaARutina(copiaDia.destino, diaPayload!, version, supabase);
      void useCoachStudioStore.getState().aplicarRutinaGuardada?.(destino);
      setCopiaDia({ destino: copiaDia.destino, copiando: false, error: null, hecho: destino.plan.nombre });
    } catch (err: any) {
      setCopiaDia({
        destino: copiaDia.destino,
        copiando: false,
        error: clasificarErrorGuardado(err, "nueva").mensaje,
        hecho: null,
      });
    }
  };

  const handleAddExerciseToCurrentDay = (ej: Ejercicio) => {
    if (!currentDay) return;
    const newExercise: BuilderExercise = {
      id: `be-${Date.now()}`,
      ejercicio_id: ej.id,
      nombre: ej.nombre,
      series: openCircuit !== null ? 0 : null,
      repeticiones: "",
      descanso_segundos: 90,
      rpe_objetivo: null,
      tempo: "0",
      tempo_activo: false,
      force_rpe_required: false,
      notas: "",
      es_superserie: openCircuit !== null,
      grupo_superserie: openCircuit,
      tipo_serie: "NORMAL",
      url_video: ej.url_video,
      tipo_medicion: "REPS",
      tiempo_objetivo_segundos: null,
      es_unilateral: false,
    };

    // Entra al final del día; con un circuito abierto queda en él y se acomoda con ▲/▼ o al guardar
    actualizarDiaActual((lista) => [...lista, newExercise]);
    // GOZS-1486: la próxima búsqueda arranca vacía (el campo toma el foco al reabrir el catálogo).
    setCatalogSearch("");
    setShowCatalogModal(false);
  };

  const handleUpdateExercise = (
    exId: string,
    field: keyof BuilderExercise,
    value: any
  ) => {
    setDays((prev) =>
      prev.map((d, idx) =>
        idx === selectedDayIdx
          ? {
              ...d,
              ejercicios: d.ejercicios.map((e) =>
                e.id === exId ? { ...e, [field]: value } : e
              ),
            }
          : d
      )
    );
  };

  // GOZS-1499: campos que cambian juntos (mínimo y tope de un rango) en una sola actualización
  const handleUpdateCampos = (exId: string, campos: Partial<BuilderExercise>) => {
    setDays((prev) =>
      prev.map((d, idx) =>
        idx === selectedDayIdx
          ? { ...d, ejercicios: d.ejercicios.map((e) => (e.id === exId ? { ...e, ...campos } : e)) }
          : d
      )
    );
  };

  const handleUpdateSeries = (exId: string, value: number | null) => {
    setDays((prev) =>
      prev.map((d, idx) => {
        if (idx !== selectedDayIdx) return d;
        const targetEx = d.ejercicios.find((e) => e.id === exId);
        if (!targetEx) return d;

        // Propagación en superseries: si es el primer ejercicio del circuito, propaga a todos los demás del grupo
        if (targetEx.es_superserie && targetEx.grupo_superserie !== null) {
          const circuito = d.ejercicios.filter(
            (e) => e.es_superserie && e.grupo_superserie === targetEx.grupo_superserie
          );
          const esPrimero = circuito.length > 0 && circuito[0]!.id === exId;
          if (esPrimero) {
            return {
              ...d,
              ejercicios: d.ejercicios.map((e) =>
                e.es_superserie && e.grupo_superserie === targetEx.grupo_superserie
                  ? { ...e, series: value }
                  : e
              ),
            };
          }
        }

        return {
          ...d,
          ejercicios: d.ejercicios.map((e) => (e.id === exId ? { ...e, series: value } : e)),
        };
      })
    );
  };

  const handleUpdateReps = (exId: string, value: string) => {
    const pyramidCount = parsePyramidSeriesCount(value);

    setDays((prev) =>
      prev.map((d, idx) => {
        if (idx !== selectedDayIdx) return d;
        const targetEx = d.ejercicios.find((e) => e.id === exId);
        if (!targetEx) return d;

        const nuevoSeries = pyramidCount !== null ? pyramidCount : targetEx.series;

        if (
          pyramidCount !== null &&
          targetEx.es_superserie &&
          targetEx.grupo_superserie !== null
        ) {
          const circuito = d.ejercicios.filter(
            (e) => e.es_superserie && e.grupo_superserie === targetEx.grupo_superserie
          );
          const esPrimero = circuito.length > 0 && circuito[0]!.id === exId;
          if (esPrimero) {
            return {
              ...d,
              ejercicios: d.ejercicios.map((e) => {
                if (e.id === exId) {
                  return { ...e, repeticiones: value, series: nuevoSeries };
                }
                if (e.es_superserie && e.grupo_superserie === targetEx.grupo_superserie) {
                  return { ...e, series: nuevoSeries };
                }
                return e;
              }),
            };
          }
        }

        return {
          ...d,
          ejercicios: d.ejercicios.map((e) =>
            e.id === exId
              ? {
                  ...e,
                  repeticiones: value,
                  ...(pyramidCount !== null ? { series: pyramidCount } : {}),
                }
              : e
          ),
        };
      })
    );
  };

  const handleUpdateMedicion = (exId: string, tipo: "REPS" | "TIEMPO") => {
    setDays((prev) =>
      prev.map((d, idx) =>
        idx === selectedDayIdx
          ? {
              ...d,
              ejercicios: d.ejercicios.map((e) => {
                if (e.id !== exId) return e;
                if (tipo === "TIEMPO") {
                  const seg = e.tiempo_objetivo_segundos ?? 30;
                  return {
                    ...e,
                    tipo_medicion: "TIEMPO",
                    tiempo_objetivo_segundos: seg,
                    repeticiones: String(seg),
                  };
                } else {
                  return {
                    ...e,
                    tipo_medicion: "REPS",
                    tiempo_objetivo_segundos: null,
                    repeticiones:
                      e.repeticiones && !isNaN(Number(e.repeticiones))
                        ? e.repeticiones
                        : "10",
                  };
                }
              }),
            }
          : d
      )
    );
  };

  const handleRemoveExercise = (exId: string) => {
    actualizarDiaActual((lista) => lista.filter((e) => e.id !== exId));
  };

  const handleMoveExercise = (index: number, direction: "UP" | "DOWN") => {
    actualizarDiaActual((lista) => moverEjercicio(lista, index, direction));
  };

  // Superserie como circuito: tocar abre uno nuevo, tocar de nuevo lo cierra
  const handleToggleSuperset = (exId: string) => {
    if (!currentDay) return;
    const ex = currentDay.ejercicios.find((e) => e.id === exId);
    if (!ex) return;

    if (openCircuit !== null) {
      if (ex.grupo_superserie === openCircuit) {
        // Cerrar circuito: si quedó de 1 pasa a ser normal
        setOpenCircuit(null);
        setDays((prev) => normalizarSuperseries(prev, null));
      } else {
        // Un ejercicio existente (suelto o de otra superserie) se une al circuito abierto
        actualizarDiaActual((lista) => asignarGrupo(lista, exId, openCircuit));
      }
      return;
    }
    if (ex.es_superserie) {
      actualizarDiaActual((lista) => asignarGrupo(lista, exId, null));
      return;
    }
    const group = Math.max(0, ...days.flatMap((d) => d.ejercicios.map((e) => e.grupo_superserie ?? 0))) + 1;
    setOpenCircuit(group);
    setDays((prev) =>
      normalizarSuperseries(
        prev.map((d, idx) =>
          idx === selectedDayIdx
            ? {
                ...d,
                ejercicios: d.ejercicios.map((e) =>
                  e.id === exId
                    ? {
                        ...e,
                        es_superserie: true,
                        grupo_superserie: group,
                        series: e.series ?? 0,
                      }
                    : e
                ),
              }
            : d
        ),
        group
      )
    );
  };

  // Mover a otra superserie del mismo día (select nativo)
  const handleMoveToGroup = (exId: string, value: string) => {
    actualizarDiaActual((lista) => asignarGrupo(lista, exId, value === "" ? null : Number(value)));
  };

  const handleToggleTipoSerie = (exId: string, tipo: "WARMUP" | "DROPSET") => {
    const ex = currentDay?.ejercicios.find((e) => e.id === exId);
    if (!ex) return;
    const nuevoTipo = ex.tipo_serie === tipo ? "NORMAL" : tipo;
    const esSuperserieWarmup =
      tipo === "WARMUP" && Boolean(ex.es_superserie && ex.grupo_superserie !== null);

    setDays((prev) =>
      prev.map((d, idx) =>
        idx === selectedDayIdx
          ? {
              ...d,
              ejercicios: d.ejercicios.map((e) => {
                const esAfectado =
                  e.id === exId ||
                  (esSuperserieWarmup &&
                    Boolean(e.es_superserie && e.grupo_superserie === ex.grupo_superserie));

                if (!esAfectado) return e;

                if (nuevoTipo === "DROPSET") {
                  return {
                    ...e,
                    tipo_serie: "DROPSET",
                    repeticiones: "AL FALLO",
                    descanso_segundos: 0,
                  };
                }
                if (e.tipo_serie === "DROPSET") {
                  return {
                    ...e,
                    tipo_serie: nuevoTipo,
                    repeticiones: e.repeticiones === "AL FALLO" ? "10" : e.repeticiones,
                    descanso_segundos: e.descanso_segundos === 0 ? 90 : e.descanso_segundos,
                  };
                }
                return { ...e, tipo_serie: nuevoTipo };
              }),
            }
          : d
      )
    );
  };

  // Guardado transaccional vía RPC guardar_rutina; los errores se registran en errores_app
  const handleSaveToSupabase = async (modo: SaveMode = "guardar") => {
    if (lockRef.current) return;
    lockRef.current = true;
    pendienteRef.current = null;
    let liberar = true;
    setIsSaving(true);
    setErrorMessage(null);
    setPlantillaGuardada(null);
    setCopiaPlantilla(null);
    const comoPlantilla = modo === "plantilla";
    const payload = buildGuardarRutinaPayload({
      planId: planInicial?.id,
      version: versionRef.current,
      comoNueva: modo !== "guardar" && !comoPlantilla,
      comoPlantilla,
      nombre: (modo === "nueva" || comoPlantilla) && nombresExistentes ? nombreUnico(planName, nombresExistentes) : planName,
      comentarios,
      tags: selectedTags,
      alumnoId: comoPlantilla || (modo === "nueva" && !asignarAlumno) ? undefined : alumnoId,
      // guardar_rutina solo aplica payload.estado a plantillas; INACTIVO se conserva y una versión nueva no cambia el estado
      estado: comoPlantilla
        ? "ACTIVO"
        : modo === "version" || !esPlantilla || planInicial?.estado === "INACTIVO" ? undefined : estado,
      days: normalizarSuperseries(days, null, true),
    });

    let planesPreviosOptimista: PlanEntrenamiento[] | null = null;
    try {
      // Un campo inválido se rechaza acá, sin llamar a la RPC, y deja su fila en errores_app (catch)
      const claves = Object.keys(errores);
      if (claves.length > 0) {
        setVerErrores(true);
        // Llevar al coach al primer día con un error
        const diaIdx = days.findIndex((d) => errores[claveDia(d.id)] || d.ejercicios.some((e) => claves.some((c) => c.startsWith(`ej.${e.id}.`))));
        if (diaIdx >= 0 && diaIdx !== selectedDayIdx) irADia(diaIdx);
        throw { code: "GZ010", message: `Revisá los campos marcados en rojo (${claves.length}).`, details: claves.join(", ") };
      }
      // ADR-007 T06: actualización optimista in-place del plan antes de la RPC con rollback en catch.
      if (modo === "guardar" && planInicial?.id) {
        const actuales = useCoachStudioStore.getState().planes;
        if (actuales.some((p) => p.id === planInicial.id)) {
          planesPreviosOptimista = actuales;
          useCoachStudioStore.setState({
            planes: actuales.map((p) =>
              p.id === planInicial.id
                ? {
                    ...p,
                    nombre: payload.nombre,
                    comentarios: payload.comentarios ?? p.comentarios,
                    ...(payload.estado ? { estado: payload.estado } : {}),
                  }
                : p,
            ),
          });
        }
      }
      // GOZS-1497: la plantilla es un clon del plan recién guardado (otra fila, otros días): editar
      // una no cambia la otra. OPT-07: viaja en el mismo pedido; si falla, la rutina del alumno ya quedó
      // guardada, vuelve plantillaError y se avisa sin cerrar.
      const nombrePlantilla =
        ofreceTambienPlantilla && tambienPlantilla && "alumno_id" in payload
          ? nombreUnico(payload.nombre, nombresExistentes ?? [])
          : null;
      const guardada = await guardarRutinaConArbol(
        payload,
        nombrePlantilla ? { nombre: nombrePlantilla, estado: "ACTIVO" } : undefined,
        supabase,
      );

      // La plantilla es otro plan: la versión leída del plan del alumno no cambia
      if (comoPlantilla) setPlantillaGuardada(payload.nombre);
      else if (guardada.plan.updated_at) versionRef.current = guardada.plan.updated_at;
      setNeedsNewVersion(false);
      setSaveSuccess(true);
      liberar = false; // tras éxito el candado sigue hasta cerrar: ningún clic re-guarda
      onRoutineSaved?.(guardada);

      let plantillaFallo = false;
      if (nombrePlantilla) {
        if (guardada.plantilla) {
          setCopiaPlantilla(nombrePlantilla);
          onRoutineSaved?.({ ...guardada.plantilla, otrosPlanes: [] });
        } else {
          plantillaFallo = true;
          setErrorMessage(
            `La rutina de ${alumnoNombre ?? "el alumno"} se guardó, pero no pudimos crear la plantilla. Podés crearla desde Rutinas › De alumnos con «Guardar como plantilla».`,
          );
        }
      }
      if (!plantillaFallo) {
        setTimeout(() => {
          setSaveSuccess(false);
          onClose();
        }, 1500);
      }
    } catch (err: any) {
      if (planesPreviosOptimista) {
        useCoachStudioStore.setState({ planes: planesPreviosOptimista });
      }
      const { mensaje, detalle, needsNewVersion: nueva } = clasificarErrorGuardado(err, modo);
      if (err?.code !== "GZ010" && esErrorDeRed(err)) pendienteRef.current = modo;
      setErrorMessage(mensaje);
      setNeedsNewVersion(nueva);
      try {
        // OPT-11 (c): identidad ya validada en esta carga, sin otro `GET /auth/v1/user`.
        const usuarioId = await idUsuarioValidado(supabase);
        if (usuarioId) {
          await supabase.from("errores_app").insert({
            usuario_id: usuarioId,
            contexto: "guardar_rutina",
            mensaje_humano: mensaje,
            detalle_tecnico: detalle,
            payload_resumen: resumenPayload(payload),
          });
        }
      } catch {
        // el registro de errores nunca debe tapar el error original
      }
    } finally {
      if (liberar) lockRef.current = false;
      setIsSaving(false);
    }
  };
  guardarRef.current = handleSaveToSupabase;

  const catalogActivosCount = React.useMemo(
    () => catalogoEjercicios.filter((e) => !esEjercicioArchivado(e)).length,
    [catalogoEjercicios],
  );

  const catalogFamilias = React.useMemo(
    () => obtenerFamiliasDisponibles(catalogoEjercicios, catalogBloque || null),
    [catalogoEjercicios, catalogBloque],
  );

  const catalogFacetas = React.useMemo(() => facetasDesdeCatalogo(catalogoEjercicios), [catalogoEjercicios]);

  const filteredCatalog = React.useMemo(
    () =>
      ordenarPorRelevanciaBusqueda(filtrarCatalogoEjercicios(catalogoEjercicios, {
        busqueda: catalogSearch,
        bloque: catalogBloque || null,
        familia: catalogFamilia || null,
        equipamiento: catalogEquipamiento || null,
        grupoMuscular: catalogGrupoMacro || null,
        nivel: catalogNivel || null,
        excluirMolestia: catalogMolestiaExcluida || null,
        soloUnilateral: catalogSoloUnilateral,
        soloAltoRendimiento: catalogSoloAltoRendimiento,
        incluirArchivados: false,
      }).filter((ej) => coincideFiltrosPrincipales(ej, catalogPrincipales)), catalogSearch),
    [
      catalogoEjercicios,
      catalogSearch,
      catalogBloque,
      catalogPrincipales,
      catalogFamilia,
      catalogEquipamiento,
      catalogGrupoMacro,
      catalogNivel,
      catalogMolestiaExcluida,
      catalogSoloUnilateral,
      catalogSoloAltoRendimiento,
    ],
  );

  const catalogoPorId = React.useMemo(
    () => new Map(catalogoEjercicios.map((c) => [c.id, c])),
    [catalogoEjercicios],
  );

  const ejerciciosArchivadosEnRutina = React.useMemo(
    () =>
      obtenerEjerciciosArchivadosEnRutina(
        days.flatMap((d) => d.ejercicios.map((e) => e.ejercicio_id)),
        catalogoEjercicios,
      ),
    [days, catalogoEjercicios],
  );

  const handleReplaceExerciseFromSwap = (builderExId: string, nuevo: Ejercicio) => {
    setDays((prev) => sustituirEjercicioEnDias(prev, builderExId, nuevo));
  };

  // GOZS-1488: la misma tarjeta (y los mismos handlers) en la vista diaria y en el Tablero Semanal
  const renderTarjetaEjercicio = (ej: BuilderExercise, index: number) => {
    const isSuperset = ej.es_superserie;
    const groupLabel = isSuperset ? `Superserie A${numerosSuperserie.get(ej.grupo_superserie ?? -1) ?? 1}` : null;
    const esSuperserie = ej.grupo_superserie !== null;
    const esUltimoDeSuperserie =
      esSuperserie &&
      !currentDay!.ejercicios
        .slice(index + 1)
        .some((e) => e.grupo_superserie !== null && e.grupo_superserie === ej.grupo_superserie);
    const esIntermedioSuperserie = esSuperserie && !esUltimoDeSuperserie;
    const isRestDisabled = ej.tipo_serie === "DROPSET" || esIntermedioSuperserie;
    const ayudaWarmup =
      "Calentamiento / Aproximación: no computa para el tonelaje acumulado ni récords 1RM";
    const claveSeries = claveEjercicio(ej.id, "series");
    const claveReps = claveEjercicio(ej.id, "reps");
    const claveDescanso = claveEjercicio(ej.id, "descanso");
    const claveRpe = claveEjercicio(ej.id, "rpe");
    const pistaReps =
      ej.tipo_medicion === "TIEMPO"
        ? pistaRangoSegundos(leerRangoSegundos(ej.repeticiones), 1)
        : pistaRangoReps(ej.repeticiones);
    const descansoLeido = { min: ej.descanso_segundos, max: ej.descanso_max_segundos ?? null };
    const pistaDescanso = isRestDisabled ? null : pistaRangoSegundos(descansoLeido, 0);
    const otros = [
      ...new Set(
        currentDay!.ejercicios
          .map((e) => e.grupo_superserie)
          .filter((g): g is number => g !== null && g !== ej.grupo_superserie)
      ),
    ];

    const ejCatalogo = catalogoPorId.get(ej.ejercicio_id);
    const esArchivado = ejCatalogo ? esEjercicioArchivado(ejCatalogo) : false;
    const esPropio = ejCatalogo ? esEjercicioPropio(ejCatalogo) : false;

    return (
      <Card key={ej.id} selected={isSuperset} className="flex flex-col gap-3 p-4 lg:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="s-t-num grid size-6 shrink-0 place-items-center rounded-full bg-muted text-foreground">
              #{index + 1}
            </span>
            <h4 className="s-t-bs text-foreground">
              <Button
                variant="link"
                onClick={() => abrirPreviewRutina(ej)}
                data-testid={`preview-ejercicio-${ej.id}`}
              >
                {ej.nombre}
              </Button>
            </h4>
            {esArchivado && (
              <Chip variant="warning" data-testid={`badge-archivado-${ej.id}`}>
                Archivado
              </Chip>
            )}
            {esPropio && (
              <Chip
                variant="warning"
                icon={<AlertCircle className="s-ic s-ic-16" aria-hidden="true" />}
                title={TEXTO_EJERCICIO_PROPIO}
                data-testid={`indicador-propio-${ej.id}`}
              >
                (!) {TEXTO_EJERCICIO_PROPIO}
              </Chip>
            )}
            {isSuperset && <Chip variant="ink">{groupLabel}</Chip>}
            {ej.tipo_serie !== "NORMAL" &&
              (ej.tipo_serie === "WARMUP" ? (
                <Ayuda texto={ayudaWarmup}>
                  <Chip
                    variant="warning"
                    tabIndex={0}
                    data-testid={`badge-tipo-serie-${ej.id}`}
                  >
                    Warmup
                  </Chip>
                </Ayuda>
              ) : (
                <Chip variant="error" data-testid={`badge-tipo-serie-${ej.id}`}>
                  Dropset
                </Chip>
              ))}
            {ej.tempo_activo && (
              <Chip data-testid={`tempo-badge-${ej.id}`}>
                Tempo <span className="tabular-nums">{ej.tempo || "3-0-1-0"}</span>
              </Chip>
            )}
            {ej.force_rpe_required && (
              <Chip variant="warning" data-testid={`rpe-badge-${ej.id}`}>
                RPE Obligatorio
              </Chip>
            )}
            <Button
              variant="link"
              size="sm"
              onClick={() => abrirPreviewRutina(ej)}
              aria-label={`Ver técnica de ${ej.nombre}`}
              data-testid={`preview-btn-${ej.id}`}
            >
              <Video className="s-ic s-ic-16" aria-hidden="true" />
              Ver Técnica
            </Button>
            {!soloLectura && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setSustituirTarget(ej)}
                aria-label={`Sustituir ${ej.nombre}`}
                data-testid={`builder-sustituir-btn-${ej.id}`}
              >
                <ArrowRightLeft className="s-ic s-ic-16" aria-hidden="true" />
                Sustituir
              </Button>
            )}
            {!soloLectura && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setSwapTarget(ej)}
                aria-label={`Sustituir ${ej.nombre} por molestia`}
                data-testid={`builder-quick-swap-btn-${ej.id}`}
              >
                <AlertCircle className="s-ic s-ic-16" aria-hidden="true" />
                Por molestia
              </Button>
            )}
            <Ayuda texto="Indicar si el ejercicio se realiza de forma unilateral (ambos lados se registrarán unificados en la app)">
              <ChipButton
                pressed={Boolean(ej.es_unilateral)}
                icon={
                  ej.es_unilateral ? <Check className="s-ic s-ic-16" aria-hidden="true" /> : undefined
                }
                onClick={() => handleUpdateExercise(ej.id, "es_unilateral", !ej.es_unilateral)}
                data-testid={`unilateral-toggle-${ej.id}`}
              >
                {ej.es_unilateral ? "Unilateral" : "Bilateral"}
              </ChipButton>
            </Ayuda>
          </div>

          {/* Ordenar y borrar: 48 px con dedo (R3) */}
          <div className="ml-auto flex items-center gap-1">
            <IconButton
              variant="outline"
              disabled={index === 0}
              onClick={() => handleMoveExercise(index, "UP")}
              aria-label={`Subir orden de ${ej.nombre}`}
            >
              <ChevronUp className="s-ic s-ic-20" aria-hidden="true" />
            </IconButton>
            <IconButton
              variant="outline"
              disabled={index === currentDay!.ejercicios.length - 1}
              onClick={() => handleMoveExercise(index, "DOWN")}
              aria-label={`Bajar orden de ${ej.nombre}`}
            >
              <ChevronDown className="s-ic s-ic-20" aria-hidden="true" />
            </IconButton>
            {!soloLectura && (
              <IconButton
                variant="outline"
                onClick={() => handleRemoveExercise(ej.id)}
                aria-label={`Eliminar ${ej.nombre}`}
              >
                <Trash2 className="s-ic s-ic-20 text-danger-soft-foreground" aria-hidden="true" />
              </IconButton>
            )}
          </div>
        </div>

        {/* Avisos de la superserie */}
        {isSuperset && (
          <div className="space-y-2">
            <div className="s-bloque s-t-sec flex items-center gap-2 text-muted-foreground">
              <LinkIcon className="s-ic s-ic-16 shrink-0" aria-hidden="true" />
              <span>
                Bloque de Superserie A{numerosSuperserie.get(ej.grupo_superserie ?? -1) ?? 1} • Ejecutar consecutivamente sin descanso previo
              </span>
            </div>
            <div
              className="s-bloque s-t-sec flex items-center gap-2 text-muted-foreground"
              data-testid="superserie-hint"
            >
              <Lightbulb className="s-ic s-ic-16 shrink-0" aria-hidden="true" />
              <span>
                <strong>Recomendación:</strong> Agregá todos los ejercicios a la superserie antes de fijar las series; al definir el valor en el primero se propagará automáticamente a todo el circuito.
              </span>
            </div>
          </div>
        )}

        {/* Parámetros de entrenamiento: 2 columnas, 3 desde 768 y 6 desde 1024 */}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
          <Field label="Series:" error={errorDe(claveSeries)}>
            {(control) => (
              <NumberField
                invalid={Boolean(errorDe(claveSeries))}
                control={
                  <DraftNumberInput
                    min="1"
                    max="20"
                    step="1"
                    value={ej.series}
                    onValue={(n) => handleUpdateSeries(ej.id, n)}
                    data-testid="exercise-series-input"
                    {...propsCampo(claveSeries)}
                    {...control}
                  />
                }
              />
            )}
          </Field>

          <div className="space-y-1">
            <Field
              label={ej.tipo_medicion === "TIEMPO" ? "Tiempo (s):" : "Reps:"}
              error={errorDe(claveReps)}
              labelAccessory={
                <Segmented
                  size="sm"
                  value={ej.tipo_medicion === "TIEMPO" ? "TIEMPO" : "REPS"}
                  onChange={(tipo) => handleUpdateMedicion(ej.id, tipo)}
                  aria-label="Unidad de medición"
                  options={[
                    { value: "REPS", label: "Reps", testId: `medicion-reps-${ej.id}` },
                    { value: "TIEMPO", label: "Tiempo", testId: `medicion-tiempo-${ej.id}` },
                  ]}
                />
              }
            >
              {(control) =>
                ej.tipo_medicion === "TIEMPO" ? (
                  <NumberField
                    invalid={Boolean(errorDe(claveReps))}
                    control={
                      <RangoSegundosInput
                        value={leerRangoSegundos(ej.repeticiones)}
                        onValue={({ min }, texto) =>
                          handleUpdateCampos(ej.id, {
                            tiempo_objetivo_segundos: Number.isInteger(min) ? min : null,
                            repeticiones: texto,
                          })
                        }
                        data-testid="exercise-time-input"
                        placeholder="30 · 30/45"
                        {...propsCampo(claveReps)}
                        {...control}
                      />
                    }
                  />
                ) : (
                  <Input
                    type="text"
                    className="s-t-num"
                    value={ej.repeticiones}
                    readOnly={ej.tipo_serie === "DROPSET"}
                    onChange={(e) => handleUpdateReps(ej.id, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === " " && ej.tipo_serie !== "DROPSET") {
                        e.preventDefault();
                      }
                    }}
                    placeholder="10 · 10-8-6 · 8/12"
                    maxLength={20}
                    pattern="^\d{1,3}(-\d{1,3})*$|^\d{1,2}x\d{1,3}$|^\d{1,3}\/\d{1,3}$|^AL FALLO$|^al fallo$"
                    data-testid="exercise-reps-input"
                    {...propsCampo(claveReps)}
                    {...control}
                  />
                )
              }
            </Field>
            {!errorDe(claveReps) && pistaReps && (
              <p className="s-t-sec text-subtle-foreground" data-testid="exercise-reps-range-hint">
                {pistaReps}
              </p>
            )}
          </div>

          <div className="space-y-1">
          <Field
            label={esSuperserie && esUltimoDeSuperserie ? "Descanso de ronda (s):" : "Descanso (s):"}
            error={errorDe(claveDescanso)}
            labelAccessory={
              esIntermedioSuperserie ? (
                <span className="s-t-sec text-subtle-foreground" data-testid="superserie-descanso-inmediato">
                  0s (inmediato: superserie)
                </span>
              ) : ej.tipo_serie === "DROPSET" ? (
                <span className="s-t-sec text-subtle-foreground">0s (bloqueado)</span>
              ) : undefined
            }
          >
            {(control) => (
              <NumberField
                disabled={isRestDisabled}
                invalid={Boolean(errorDe(claveDescanso))}
                control={
                  <RangoSegundosInput
                    disabled={isRestDisabled}
                    value={isRestDisabled ? { min: 0, max: null } : descansoLeido}
                    onValue={({ min, max }) =>
                      handleUpdateCampos(ej.id, { descanso_segundos: min, descanso_max_segundos: max })
                    }
                    placeholder="90 · 60/90"
                    data-testid="exercise-rest-input"
                    {...propsCampo(claveDescanso)}
                    {...control}
                  />
                }
              />
            )}
          </Field>
          {!errorDe(claveDescanso) && pistaDescanso && (
            <p className="s-t-sec text-subtle-foreground" data-testid="exercise-rest-range-hint">
              {pistaDescanso}
            </p>
          )}
          </div>

          <Field label="RPE Objetivo:" error={errorDe(claveRpe)}>
            <Input
              type="text"
              className="s-t-num"
              value={ej.rpe_objetivo === null ? "" : String(ej.rpe_objetivo)}
              onChange={(e) => {
                const raw = e.target.value;
                handleUpdateExercise(ej.id, "rpe_objetivo", raw === "" ? null : raw);
              }}
              onKeyDown={(e) => {
                if (e.key === " ") {
                  e.preventDefault();
                }
              }}
              placeholder="8 · 6-7-8-9"
              maxLength={30}
              data-testid="exercise-rpe-input"
              {...propsCampo(claveRpe)}
            />
          </Field>

          <Field
            label="Tempo:"
            labelAccessory={
              <Switch
                label="On"
                checked={ej.tempo_activo}
                onChange={(e) => handleUpdateExercise(ej.id, "tempo_activo", e.target.checked)}
                data-testid={`tempo-active-checkbox-${ej.id}`}
                aria-label={`Activar tempo para ${ej.nombre}`}
              />
            }
          >
            <Input
              type="text"
              className="s-t-num"
              placeholder="0"
              value={ej.tempo}
              disabled={!ej.tempo_activo}
              onChange={(e) => handleUpdateExercise(ej.id, "tempo", e.target.value)}
              data-testid={`tempo-input-${ej.id}`}
            />
          </Field>

          <div className="flex flex-col justify-end gap-2">
            <Button
              variant={isSuperset ? "default" : "outline"}
              block
              aria-pressed={isSuperset}
              onClick={() => handleToggleSuperset(ej.id)}
              data-testid={`superserie-toggle-${ej.id}`}
            >
              {openCircuit !== null && openCircuit === ej.grupo_superserie ? (
                "Cerrar circuito"
              ) : isSuperset ? (
                <>
                  <Check className="s-ic s-ic-16" aria-hidden="true" />
                  Superserie A
                </>
              ) : (
                <>
                  <Plus className="s-ic s-ic-16" aria-hidden="true" />
                  Superserie
                </>
              )}
            </Button>
            {openCircuit === null && otros.length > 0 && (
              <Select
                size="sm"
                aria-label="Mover a otra superserie"
                value=""
                onChange={(ev) => handleMoveToGroup(ej.id, ev.target.value)}
                placeholder="Mover a…"
                options={otros.map((g) => ({ value: String(g), label: `Superserie A${numerosSuperserie.get(g) ?? g}` }))}
              />
            )}
            <div className="flex flex-wrap gap-2">
              {(["WARMUP", "DROPSET"] as const).map((tipo) => {
                const isWarmup = tipo === "WARMUP";
                const isSelected = ej.tipo_serie === tipo;
                const ficha = (
                  <ChipButton
                    pressed={isSelected}
                    tone={isSelected ? (tipo === "DROPSET" ? "error" : "warning") : undefined}
                    onClick={() => handleToggleTipoSerie(ej.id, tipo)}
                    aria-label={isWarmup ? `Warmup: ${ayudaWarmup}` : "Dropset"}
                    data-testid={`btn-tipo-serie-${tipo.toLowerCase()}-${ej.id}`}
                    className="min-w-0 flex-1 justify-center"
                  >
                    {tipo === "DROPSET" ? "Dropset" : "Warmup"}
                  </ChipButton>
                );
                return isWarmup ? (
                  <Ayuda key={tipo} texto={ayudaWarmup}>
                    {ficha}
                  </Ayuda>
                ) : (
                  <React.Fragment key={tipo}>{ficha}</React.Fragment>
                );
              })}
            </div>
          </div>
        </div>

        {/* Fila inferior: notas del coach, tempo y RPE obligatorio */}
        <div className="flex flex-col gap-3 border-t border-border pt-3 md:flex-row md:items-center">
          <div className="w-full md:flex-1">
            <Input
              type="text"
              placeholder="Notas técnicas del coach para el atleta..."
              aria-label={`Notas de ${ej.nombre}`}
              value={ej.notas}
              onChange={(e) => handleUpdateExercise(ej.id, "notas", e.target.value)}
            />
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <Checkbox
              label="Activar Tempo"
              checked={ej.tempo_activo}
              onChange={(e) => handleUpdateExercise(ej.id, "tempo_activo", e.target.checked)}
              data-testid={`tempo-toggle-${ej.id}`}
            />
            <Checkbox
              label="RPE obligatorio"
              checked={ej.force_rpe_required}
              onChange={(e) => handleUpdateExercise(ej.id, "force_rpe_required", e.target.checked)}
              data-testid={`force-rpe-checkbox-${ej.id}`}
            />
          </div>
        </div>
      </Card>
    );
  };

  // GOZS-1488: comentarios, etiquetas y orden de días, compartidos con el Tablero Semanal
  const comentariosYEtiquetas = (
    <>
      <Field label="Comentarios Globales / Recomendaciones:">
        <Input
          type="text"
          value={comentarios}
          onChange={(e) => setComentarios(e.target.value)}
          placeholder="Ej. Enfocarse en sobrecarga progresiva y control excéntrico"
        />
      </Field>
      {/* Selector de etiquetas del plan (GOZS-360) */}
      <div className="space-y-2 md:col-span-2">
        <p id="routine-tags-rotulo" className="s-t-strong text-foreground">
          Etiquetas del plan:
        </p>
        <div
          className="flex flex-wrap items-center gap-2"
          role="group"
          aria-labelledby="routine-tags-rotulo"
          data-testid="routine-tags-selector"
        >
          {TAGS_RUTINA_PREDEFINIDAS.map((tag) => {
            const isSelected = selectedTags.includes(tag);
            return (
              <ChipButton
                key={tag}
                pressed={isSelected}
                icon={
                  isSelected ? (
                    <Check className="s-ic s-ic-16" aria-hidden="true" />
                  ) : (
                    <Plus className="s-ic s-ic-16" aria-hidden="true" />
                  )
                }
                onClick={() => handleToggleTag(tag)}
                data-testid={`tag-${tag.toLowerCase().replace(/\s+/g, "-")}`}
              >
                {tag}
              </ChipButton>
            );
          })}
        </div>
      </div>
    </>
  );

  const moverDia = (
    <>
      <StudioIconButton
        variant="outline"
        disabled={selectedDayIdx === 0}
        onClick={() => handleMoveDay(selectedDayIdx, "UP")}
        aria-label="Mover día a la izquierda"
        data-testid="move-day-up"
      >
        <ChevronLeft className="s-ic s-ic-20" aria-hidden="true" />
      </StudioIconButton>
      <StudioIconButton
        variant="outline"
        disabled={selectedDayIdx >= days.length - 1}
        onClick={() => handleMoveDay(selectedDayIdx, "DOWN")}
        aria-label="Mover día a la derecha"
        data-testid="move-day-down"
      >
        <ChevronRight className="s-ic s-ic-20" aria-hidden="true" />
      </StudioIconButton>
      {!soloLectura && currentDay && (
        <>
          <Ayuda texto="Duplicar día">
            <StudioIconButton
              variant="outline"
              onClick={() => handleDuplicateDay(selectedDayIdx)}
              aria-label="Duplicar día"
              data-testid="duplicate-day"
            >
              <Copy className="s-ic s-ic-20" aria-hidden="true" />
            </StudioIconButton>
          </Ayuda>
          <Ayuda texto="Copiar día a otra rutina">
            <StudioIconButton
              variant="outline"
              onClick={() => setCopiaDia({ destino: "", copiando: false, error: null, hecho: null })}
              aria-label="Copiar día a otra rutina"
              data-testid="copy-day-to-routine"
            >
              <ArrowRightLeft className="s-ic s-ic-20" aria-hidden="true" />
            </StudioIconButton>
          </Ayuda>
        </>
      )}
    </>
  );

  // Studio v3 (L08): las fichas del mismo grupo de superserie comparten un riel de tinta (K46)
  // Etiqueta visible por día (A1, A2…): cada día reinicia aunque el número interno del grupo sea global
  const numerosSuperserie = numerosSuperserieDelDia(currentDay?.ejercicios ?? []);
  const bloquesDelDia: Array<{ grupo: number | null; items: Array<{ ej: BuilderExercise; index: number }> }> = [];
  (currentDay?.ejercicios ?? []).forEach((ej, index) => {
    const ultimo = bloquesDelDia[bloquesDelDia.length - 1];
    if (ej.grupo_superserie !== null && ultimo && ultimo.grupo === ej.grupo_superserie) {
      ultimo.items.push({ ej, index });
    } else {
      bloquesDelDia.push({ grupo: ej.grupo_superserie, items: [{ ej, index }] });
    }
  });

  const tituloConstructor = "Constructor visual de rutinas";

  const alcance = esEdicionAlumno ? (
    <p className="s-t-sec text-muted-foreground" data-testid="builder-scope-alumno">
      Editando la rutina de <span className="s-t-strong text-foreground">{alumnoNombre}</span>
      {" · "}los cambios aplican solo a este plan asignado
    </p>
  ) : (
    <p className="s-t-sec text-muted-foreground">
      Asignando a: <span className="s-t-strong text-foreground">{alumnoNombre}</span>
    </p>
  );

  const conmutadorDeVista = (
    <StudioTabs
      size="sm"
      value="modal"
      onChange={(modo) => handleSetViewMode(modo as "modal" | "tablero")}
      aria-label="Modo de vista del constructor"
      data-testid="routine-builder-view-switcher"
      options={[
        { value: "modal", label: "Constructor Clásico", testId: "view-mode-classic-btn" },
        { value: "tablero", label: "Tablero Semanal", testId: "view-mode-board-btn" },
      ]}
    />
  );

  const cabecera = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
      <div className="order-1 flex min-w-0 flex-1 items-center gap-3">
        <span className="hidden size-9 shrink-0 place-items-center rounded-full bg-muted text-foreground md:grid">
          <Wrench className="s-ic s-ic-20" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          {embedded ? (
            <h2 id="routine-builder-titulo" className="s-t-title text-foreground">
              {tituloConstructor}
            </h2>
          ) : (
            <DialogTitle id="routine-builder-titulo">{tituloConstructor}</DialogTitle>
          )}
          {alcance}
        </div>
      </div>
      <div className="order-3 flex w-full flex-wrap items-center gap-2 md:order-2 md:w-auto">
        {conmutadorDeVista}
        {embedded && (
          <StudioButton variant="ghost" size="sm" onClick={handleClose} data-testid="routine-builder-back-btn">
            <ArrowLeft className="s-ic s-ic-16" aria-hidden="true" />
            Volver a Biblioteca
          </StudioButton>
        )}
      </div>
      {embedded && (
        <IconButton aria-label="Cerrar constructor" onClick={handleClose} className="order-2 md:order-3">
          <X className="s-ic s-ic-20" aria-hidden="true" />
        </IconButton>
      )}
    </div>
  );

  const cuerpo = (
    <div className="space-y-5">
      {ejerciciosArchivadosEnRutina.length > 0 && (
        <Alert
          variant="warning"
          icon={<AlertTriangle className="s-ic s-ic-16" aria-hidden="true" />}
          data-testid="alerta-rutina-ejercicios-archivados"
        >
          <AlertTitle>{TEXTO_RUTINA_CON_ARCHIVADOS}</AlertTitle>
          <AlertDescription>
            {ejerciciosArchivadosEnRutina.map((e) => e.nombre).join(", ")}. Podés conservarlos para mantener el historial o reemplazarlos por un ejercicio vigente de la biblioteca oficial.
          </AlertDescription>
        </Alert>
      )}

      {/* Formulario de metadatos del plan */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Field label="Nombre de la Rutina:" error={errorDe(claveRutina)}>
          <Input
            type="text"
            value={planName}
            onChange={(e) => setPlanName(e.target.value)}
            placeholder="Ej. Bloque de Hipertrofia y Fuerza"
            data-testid="plan-name-input"
            {...propsCampo(claveRutina)}
          />
        </Field>
        {comentariosYEtiquetas}
      </div>

      {/* Tira de días: las pestañas se desplazan solas; las acciones quedan fijas a la derecha (R6) */}
      <div className="flex items-center gap-3 border-b border-border pb-3">
        <div className="s-desplaza flex min-w-0 flex-1 items-center gap-2">
          {days.map((d, idx) => (
            <ChipButton
              key={d.id}
              pressed={idx === selectedDayIdx}
              onClick={() => irADia(idx)}
              className="shrink-0"
            >
              {d.nombre.trim() || "Sin nombre"} ({d.ejercicios.length})
            </ChipButton>
          ))}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {moverDia}
          <Ayuda texto={days.length <= 1 ? "Una rutina necesita al menos un día" : undefined}>
            <span className="inline-flex">
              <StudioIconButton
                variant="outline"
                disabled={days.length <= 1}
                onClick={() => handleRemoveDay(selectedDayIdx)}
                aria-label="Borrar día"
                data-testid="remove-day"
              >
                <Trash2 className="s-ic s-ic-20 text-danger-soft-foreground" aria-hidden="true" />
              </StudioIconButton>
            </span>
          </Ayuda>
          <StudioButton size="sm" variant="outline" onClick={handleAddDay} data-testid="add-day-btn">
            <Plus className="s-ic s-ic-16" aria-hidden="true" />
            Agregar Día
          </StudioButton>
        </div>
      </div>

      {/* Contenido del día seleccionado */}
      <div className="space-y-4">
        {days.length === 0 ? (
          <EmptyState
            icon={<Calendar className="s-ic s-ic-24" aria-hidden="true" />}
            title="No hay días precargados en la rutina."
            description="Crea un día para comenzar a diseñar las sesiones de entrenamiento."
            data-testid="no-days-message"
            action={
              <StudioButton onClick={handleAddDay} data-testid="add-first-day-btn">
                <Plus className="s-ic s-ic-16" aria-hidden="true" />
                Agregar Día
              </StudioButton>
            }
          />
        ) : (
          <>
            {/* Fija al hacer scroll (md+): el acceso a la búsqueda de ejercicios queda a mano (GOZS-1489) */}
            <div
              className={`flex flex-wrap items-end justify-between gap-3 md:sticky md:top-0 md:z-10 md:py-2 ${
                embedded ? "bg-card" : "bg-background"
              }`}
              data-testid="builder-exercise-search-bar"
            >
              <Field
                label="Nombre del día:"
                className="w-full md:max-w-sm md:flex-1"
                error={errorDe(claveDia(diaId))}
              >
                <Input
                  id="day-name-input"
                  type="text"
                  value={currentDay?.nombre || ""}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDays((prev) =>
                      prev.map((d, idx) => (idx === selectedDayIdx ? { ...d, nombre: val } : d))
                    );
                  }}
                  placeholder="Ej. Día 1 - Torso"
                  data-testid="day-name-input"
                  aria-label="Nombre del día"
                  {...propsCampo(claveDia(diaId))}
                />
              </Field>
              <div className="w-full md:w-auto">
                <StudioButton block onClick={() => setShowCatalogModal(true)} data-testid="open-exercise-catalog-btn">
                  <Plus className="s-ic s-ic-16" aria-hidden="true" />
                  Añadir Ejercicio del Catálogo
                </StudioButton>
              </div>
            </div>

            {currentDay?.ejercicios.length === 0 ? (
              <EmptyState
                size="compact"
                icon={<Dumbbell className="s-ic s-ic-24" aria-hidden="true" />}
                title="Día sin ejercicios"
                description={'No hay ejercicios cargados en este día. Haz clic en "Añadir Ejercicio" para armar la estación.'}
              >
                <p className="s-t-sec text-warning-soft-foreground" data-testid="dia-vacio-aviso">
                  {avisos[claveDia(diaId)]}.{" "}
                  <StudioButton variant="link" size="sm" onClick={() => handleRemoveDay()} data-testid="quitar-dia-btn">
                    Quitar este día
                  </StudioButton>
                </p>
              </EmptyState>
            ) : (
              <div className="space-y-3">
                {bloquesDelDia.map((bloque) => {
                  const tarjetas = bloque.items.map(({ ej, index }) => renderTarjetaEjercicio(ej, index));

                  return bloque.grupo !== null ? (
                    <div
                      key={bloque.items[0]!.ej.id}
                      className="s-ss"
                      data-abierto={openCircuit !== null && openCircuit === bloque.grupo ? "true" : undefined}
                    >
                      {tarjetas}
                    </div>
                  ) : (
                    tarjetas
                  );
                })}

                <StudioButton
                  variant="outline"
                  size="lg"
                  block
                  onClick={() => setShowCatalogModal(true)}
                  data-testid="add-another-exercise-btn"
                >
                  <Plus className="s-ic s-ic-16" aria-hidden="true" />
                  Añadir otro ejercicio
                </StudioButton>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );

  const pie = (
    <ActionBar
      message={
        errorMessage ? (
          <span className="s-c-error" data-testid="save-routine-error">
            <AlertCircle className="s-ic s-ic-16 inline-block align-text-bottom" aria-hidden="true" /> {errorMessage}
          </span>
        ) : saveSuccess ? (
          <span className="text-success-soft-foreground" data-testid="save-routine-success">
            <CheckCircle className="s-ic s-ic-16 inline-block align-text-bottom" aria-hidden="true" />{" "}
            {plantillaGuardada
              ? `Guardada como plantilla “${plantillaGuardada}” en Mis plantillas. El plan del alumno no cambió.`
              : copiaPlantilla
              ? `¡Rutina guardada! También quedó la plantilla “${copiaPlantilla}” en Plantillas: son independientes.`
              : "¡Rutina guardada con éxito!"}
          </span>
        ) : undefined
      }
    >
      <StudioButton variant="outline" onClick={handleClose} disabled={isSaving}>
        Cancelar
      </StudioButton>
      {!soloLectura && (
        <>
          {esPlantilla && (
            <Field label="Estado" className="w-44">
              <Select
                value={estado}
                onChange={(e) => setEstado(e.target.value as "BORRADOR" | "ACTIVO")}
                disabled={isSaving || planInicial?.estado === "INACTIVO"}
                data-testid="routine-estado-select"
                options={[
                  { value: "BORRADOR", label: "Borrador" },
                  { value: "ACTIVO", label: "Activo" },
                ]}
              />
            </Field>
          )}
          {alumnoId && !planInicial && (
            <Checkbox
              label={`Nueva para ${alumnoNombre}`}
              checked={asignarAlumno}
              onChange={(e) => setAsignarAlumno(e.target.checked)}
              disabled={isSaving}
            />
          )}
          {ofreceTambienPlantilla && (
            <Checkbox
              label={
                <>
                  Guardar también como plantilla{" "}
                  <span className="s-t-sec text-muted-foreground">(copia aparte: editar una no cambia la otra)</span>
                </>
              }
              checked={tambienPlantilla}
              onChange={(e) => setTambienPlantilla(e.target.checked)}
              disabled={isSaving || saveSuccess}
              data-testid="save-routine-also-template-checkbox"
            />
          )}
          {esEdicionAlumno && (
            <StudioButton
              variant="outline"
              onClick={() => handleSaveToSupabase("plantilla")}
              disabled={isSaving || saveSuccess}
              data-testid="save-routine-as-template-btn"
            >
              Guardar como plantilla
            </StudioButton>
          )}
          <StudioButton
            variant="outline"
            onClick={() => handleSaveToSupabase("nueva")}
            disabled={isSaving || saveSuccess}
            data-testid="save-routine-as-new-btn"
          >
            Guardar como rutina nueva
          </StudioButton>
          {needsNewVersion && (
            <StudioButton
              variant="outline"
              onClick={() => handleSaveToSupabase("version")}
              disabled={isSaving || saveSuccess}
              data-testid="save-routine-new-version-btn"
            >
              Guardar como nueva versión
            </StudioButton>
          )}
          <StudioButton
            loading={isSaving}
            done={saveSuccess}
            onClick={() => handleSaveToSupabase()}
            disabled={isSaving || saveSuccess}
            data-testid="save-routine-to-supabase-btn"
          >
            {isSaving || saveSuccess ? (
              "Guardando…"
            ) : (
              <>
                <Check className="s-ic s-ic-16" aria-hidden="true" />
                Guardar
              </>
            )}
          </StudioButton>
        </>
      )}
    </ActionBar>
  );

  const ventanas = (
    <>
      {/* Catálogo de ejercicios */}
      <Dialog open={showCatalogModal} onOpenChange={(abierto) => !abierto && setShowCatalogModal(false)}>
        <DialogContent layout="sections" size="lg" fullOnMobile aria-labelledby="catalogo-maestro-titulo">
          <DialogHeader>
            <DialogTitle id="catalogo-maestro-titulo">
              Catálogo Maestro de Ejercicios ({catalogActivosCount})
            </DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-3">
            <SearchInput
              placeholder="Buscar ejercicio por nombre, alias o código..."
              aria-label="Buscar ejercicio por nombre, alias o código"
              autoFocus
              value={catalogSearch}
              onChange={(e) => setCatalogSearch(e.target.value)}
              onClear={() => setCatalogSearch("")}
              data-testid="catalog-search-input"
            />
            <FiltrosPrincipalesEjercicios
              facetas={catalogFacetas}
              valor={catalogPrincipales}
              onChange={(v) => {
                if (v.bloque !== catalogPrincipales.bloque) setCatalogFamilia("");
                setCatalogPrincipales(v);
              }}
              testIdPrefix="catalog"
            />
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3" data-testid="catalog-filtros-v12">
              <Select
                size="sm"
                aria-label="Filtrar catálogo por familia"
                value={catalogFamilia}
                onChange={(e) => setCatalogFamilia(e.target.value)}
                placeholder="Todas las familias"
                options={catalogFamilias}
                data-testid="catalog-filtro-familia"
              />
              <Select
                size="sm"
                aria-label="Filtrar catálogo por equipamiento"
                value={catalogEquipamiento}
                onChange={(e) => setCatalogEquipamiento(e.target.value)}
                placeholder="Todo el equipamiento (12)"
                options={EQUIPAMIENTO_TAGS_V12}
                data-testid="catalog-filtro-equipamiento"
              />
              <Select
                size="sm"
                aria-label="Filtrar catálogo por grupo muscular"
                value={catalogGrupoMacro}
                onChange={(e) => setCatalogGrupoMacro(e.target.value)}
                placeholder="Todos los grupos (12)"
                options={GRUPOS_MUSCULARES_MACRO_V12}
                data-testid="catalog-filtro-grupo"
              />
              <Select
                size="sm"
                aria-label="Filtrar catálogo por nivel"
                value={catalogNivel}
                onChange={(e) => setCatalogNivel(e.target.value)}
                placeholder="Todos los niveles"
                options={NIVELES_CATALOGO_V12}
                data-testid="catalog-filtro-nivel"
              />
              <Select
                size="sm"
                aria-label="Excluir ejercicios por molestia"
                value={catalogMolestiaExcluida}
                onChange={(e) => setCatalogMolestiaExcluida(e.target.value)}
                placeholder="Sin exclusión por molestia"
                options={MOLESTIAS_EXCLUSION_V12.map((m) => ({
                  value: m,
                  label: `Excluir: ${m}`,
                }))}
                data-testid="catalog-filtro-excluir-molestia"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <ChipButton
                pressed={catalogSoloUnilateral}
                onClick={() => setCatalogSoloUnilateral((v) => !v)}
                data-testid="catalog-filtro-unilateral"
              >
                Unilateral
              </ChipButton>
              <ChipButton
                pressed={catalogSoloAltoRendimiento}
                onClick={() => setCatalogSoloAltoRendimiento((v) => !v)}
                data-testid="catalog-filtro-alto-rendimiento"
              >
                Alto rendimiento
              </ChipButton>
            </div>
            <CatalogoEjerciciosLista
              ejercicios={filteredCatalog}
              busqueda={catalogSearch}
              onPreview={(ej) => setPreviewEjercicio({ data: ej, catalogo: ej })}
              onAgregar={handleAddExerciseToCurrentDay}
            />
          </DialogBody>
        </DialogContent>
      </Dialog>

      <ExercisePreviewModal
        exercise={previewEjercicio?.data ?? null}
        isOpen={previewEjercicio !== null}
        onClose={() => setPreviewEjercicio(null)}
        catalogoEjercicios={catalogoEjercicios}
        onQuickSwap={
          previewEjercicio?.builderEx && !soloLectura
            ? () => setSwapTarget(previewEjercicio.builderEx!)
            : undefined
        }
        onAddExercise={
          previewEjercicio?.catalogo
            ? (elegido) => {
                const ejObj =
                  (elegido.id ? catalogoPorId.get(elegido.id) : undefined) ??
                  previewEjercicio.catalogo!;
                handleAddExerciseToCurrentDay(ejObj);
              }
            : undefined
        }
      />

      <QuickSwapModal
        isOpen={swapTarget !== null}
        onClose={() => setSwapTarget(null)}
        alumnoNombre={alumnoNombre}
        alumnoId={alumnoId ?? ""}
        ejercicioActual={swapTarget?.nombre ?? ""}
        ejercicioActualId={swapTarget?.ejercicio_id}
        catalogoEjercicios={catalogoEjercicios}
        onSelectEjercicio={(nuevo) => {
          if (swapTarget) handleReplaceExerciseFromSwap(swapTarget.id, nuevo);
        }}
        onSwapSuccess={() => setSwapTarget(null)}
      />

      {/* GOZS-1498: copiar el día actual al final de otra rutina del coach */}
      <Dialog open={copiaDia !== null} onOpenChange={(abierto) => !abierto && !copiaDia?.copiando && setCopiaDia(null)}>
        <DialogContent layout="sections" size="sm" aria-labelledby="copiar-dia-titulo" data-testid="copy-day-dialog">
          <DialogHeader>
            <DialogTitle id="copiar-dia-titulo">
              Copiar “{currentDay?.nombre.trim() || "Sin nombre"}” a otra rutina
            </DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-3">
            {rutinasDestino.length === 0 ? (
              <p className="s-t-sec text-muted-foreground" data-testid="copy-day-sin-destinos">
                No tenés otras rutinas activas o en borrador donde copiar este día.
              </p>
            ) : (
              <Field label="Rutina destino">
                <Select
                  value={copiaDia?.destino ?? ""}
                  onChange={(e) => copiaDia && setCopiaDia({ ...copiaDia, destino: e.target.value, error: null, hecho: null })}
                  disabled={copiaDia?.copiando}
                  placeholder="Elegí una rutina"
                  options={rutinasDestino}
                  data-testid="copy-day-target-select"
                />
              </Field>
            )}
            <p className="s-t-sec text-muted-foreground">
              Se agrega al final con sus ejercicios, series, reps, superseries y notas, tal como se ve ahora.
            </p>
            {copiaDia?.error && (
              <Alert variant="destructive" icon={<AlertCircle className="s-ic s-ic-16" aria-hidden="true" />} data-testid="copy-day-error">
                <AlertDescription>{copiaDia.error}</AlertDescription>
              </Alert>
            )}
            {copiaDia?.hecho && (
              <Alert variant="success" icon={<CheckCircle className="s-ic s-ic-16" aria-hidden="true" />} data-testid="copy-day-success">
                <AlertDescription>Día copiado al final de “{copiaDia.hecho}”.</AlertDescription>
              </Alert>
            )}
          </DialogBody>
          <DialogFooter>
            <StudioButton variant="outline" onClick={() => setCopiaDia(null)} disabled={copiaDia?.copiando}>
              {copiaDia?.hecho ? "Cerrar" : "Cancelar"}
            </StudioButton>
            <StudioButton
              loading={copiaDia?.copiando}
              onClick={() => void handleCopyDayToRoutine()}
              disabled={!copiaDia?.destino || copiaDia.copiando || Boolean(copiaDia.hecho)}
              data-testid="copy-day-confirm"
            >
              Copiar día
            </StudioButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <SustituirEjercicioModal
        isOpen={sustituirTarget !== null}
        onClose={() => setSustituirTarget(null)}
        ejercicioActual={sustituirTarget ? catalogoPorId.get(sustituirTarget.ejercicio_id) ?? null : null}
        nombreActual={sustituirTarget?.nombre ?? ""}
        catalogoEjercicios={catalogoEjercicios}
        onSustituir={(nuevo) => {
          if (sustituirTarget) handleReplaceExerciseFromSwap(sustituirTarget.id, nuevo);
          setSustituirTarget(null);
        }}
      />
    </>
  );

  const diaABorrar = confirmacion?.tipo === "borrar-dia" ? days[confirmacion.index] : undefined;
  const confirmaciones = (
    <>
      <ConfirmDialog
        open={confirmacion?.tipo === "salir"}
        onOpenChange={(abierto) => !abierto && setConfirmacion(null)}
        title="¿Descartar los cambios?"
        description="Tenés cambios sin guardar en esta rutina. Si salís ahora, se pierden."
        cancelLabel="Seguir editando"
        confirmLabel="Descartar y salir"
        destructive
        onConfirm={() => {
          const porAtras = confirmacion?.tipo === "salir" && confirmacion.desdeAtras;
          setConfirmacion(null);
          if (porAtras && salirPorAtrasRef.current) salirPorAtrasRef.current();
          else onClose();
        }}
        data-testid="constructor-descartar"
      />
      <ConfirmarBorrarDia
        dia={diaABorrar}
        onCancelar={() => setConfirmacion(null)}
        onConfirmar={() => {
          if (confirmacion?.tipo === "borrar-dia") borrarDia(confirmacion.index);
          setConfirmacion(null);
        }}
      />
    </>
  );

  if (viewMode === "tablero") {
    return (
      <RoutineBuilderWeeklyBoard
        isOpen={isOpen}
        embedded={embedded}
        onClose={handleClose}
        catalogoEjercicios={catalogoEjercicios}
        alumnoId={alumnoId}
        alumnoNombre={alumnoNombre}
        planInicial={planInicial}
        soloLectura={soloLectura}
        nombresExistentes={nombresExistentes}
        planName={planName}
        onPlanNameChange={setPlanName}
        comentarios={comentarios}
        onComentariosChange={setComentarios}
        selectedTags={selectedTags}
        onToggleTag={handleToggleTag}
        estado={estado}
        onEstadoChange={setEstado}
        days={days}
        onDaysChange={setDays}
        selectedDayIdx={selectedDayIdx}
        onSelectDayIdx={irADia}
        onAddDay={handleAddDay}
        onRemoveDay={handleRemoveDay}
        onAddExerciseToCurrentDay={handleAddExerciseToCurrentDay}
        onUpdateExercise={handleUpdateExercise}
        onUpdateSeries={handleUpdateSeries}
        onUpdateReps={handleUpdateReps}
        onUpdateDescanso={(exId, val) => handleUpdateExercise(exId, "descanso_segundos", val)}
        onRemoveExercise={handleRemoveExercise}
        onMoveExercise={(exId, dir) => {
          if (!currentDay) return;
          const idx = currentDay.ejercicios.findIndex((e) => e.id === exId);
          if (idx >= 0) handleMoveExercise(idx, dir);
        }}
        onToggleSuperserie={handleToggleSuperset}
        onSave={handleSaveToSupabase}
        isSaving={isSaving}
        saveSuccess={saveSuccess}
        plantillaGuardada={plantillaGuardada}
        copiaPlantilla={copiaPlantilla}
        tambienPlantilla={ofreceTambienPlantilla ? tambienPlantilla : undefined}
        onTambienPlantillaChange={setTambienPlantilla}
        errorMessage={errorMessage}
        onSwitchToClassic={() => handleSetViewMode("modal")}
        renderEjercicio={renderTarjetaEjercicio}
        onOpenCatalog={() => setShowCatalogModal(true)}
        extrasPlan={comentariosYEtiquetas}
        accionesDia={moverDia}
        ventanas={
          <>
            {ventanas}
            {confirmaciones}
          </>
        }
      />
    );
  }

  if (embedded) {
    return (
      <Card className="flex w-full flex-col" data-testid="routine-builder-modal" data-constructor-rutina="">
        <div className="border-b border-border p-4 lg:p-5">{cabecera}</div>
        <div className="p-4 lg:p-5">{cuerpo}</div>
        {ventanas}
        {confirmaciones}
        {pie}
      </Card>
    );
  }

  return (
    <Dialog open={isOpen} onOpenChange={(abierto) => !abierto && handleClose()}>
      <DialogContent
        layout="sections"
        size="xl"
        fullOnMobile
        aria-labelledby="routine-builder-titulo"
        data-testid="routine-builder-modal"
      >
        <DialogHeader>{cabecera}</DialogHeader>
        <DialogBody>{cuerpo}</DialogBody>
        {ventanas}
        {confirmaciones}
        {pie}
      </DialogContent>
    </Dialog>
  );
}
