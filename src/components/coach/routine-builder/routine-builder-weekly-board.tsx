"use client";

import * as React from "react";
import { supabase } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card } from "@/components/ui/card";
import { Chip, ChipButton } from "@/components/ui/chip";
import { DraftNumberInput } from "@/components/ui/draft-number-input";
import { RangoSegundosInput } from "@/components/ui/rango-segundos-input";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { IconButton } from "@/components/ui/icon-button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { ListRow } from "@/components/ui/list-row";
import { NumberField } from "@/components/ui/number-field";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { Dialog, DialogBody, DialogContent, DialogHeader } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { nombreUnico } from "@/lib/rutinas-biblioteca";
import { validarRutina, mensajeErrorReps, pistaRangoReps } from "@/lib/validar-rutina";
import { normalizarSuperseries, moverEjercicio, asignarGrupo, etiquetaSuperserieDelDia } from "@/lib/superseries";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { guardarRutinaConArbol, type RutinaGuardada } from "@/services/rutinas-service";
import { ExerciseHoverPreview, ExercisePreviewModal, type ExercisePreviewData } from "./exercise-preview-modal";
import { ordenarPorRelevanciaBusqueda } from "@/lib/buscar-ejercicio";
import {
  type BuilderDay,
  type BuilderExercise,
  type SaveMode,
  buildGuardarRutinaPayload,
  clasificarErrorGuardado,
  mapPlanToBuilderDays,
  DEFAULT_BUILDER_DAYS,
} from "./routine-builder-modal";
import type { Ejercicio, DiaRutina, EjercicioEnRutina, PlanEntrenamiento } from "@/types/database.types";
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
import { FiltrosPrincipalesEjercicios } from "@/components/coach/filtros-principales-ejercicios";
import {
  coincideFiltrosPrincipales,
  facetasDesdeCatalogo,
  FILTROS_PRINCIPALES_VACIOS,
  type FiltrosPrincipales,
} from "@/lib/filtros-ejercicios";
import { InterruptorRepetible, MarcaRepetible } from "./dia-repetible";
import { QuickSwapModal } from "../quick-swap-modal";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRightLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Dumbbell,
  GripVertical,
  Pencil,
  Plus,
  Trash2,
  Video,
  X,
} from "@/components/ui/icons";
import { StudioButton, StudioTabs } from "@/components/coach/glass";
import { useVolverFoco } from "../use-volver-foco";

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

export interface RoutineBuilderWeeklyBoardProps {
  isOpen?: boolean;
  embedded?: boolean;
  onClose?: () => void;
  catalogoEjercicios: Ejercicio[];
  alumnoId?: string;
  alumnoNombre?: string;
  planInicial?: PlanEntrenamiento | null;
  diasIniciales?: DiaRutina[];
  ejerciciosEnRutinaIniciales?: EjercicioEnRutina[];
  onRoutineSaved?: (guardada: RutinaGuardada) => void;
  soloLectura?: boolean;
  nombresExistentes?: string[];

  // Props controladas opcionales (cuando se embebe dentro de RoutineBuilderModal para compartir estado)
  planName?: string;
  onPlanNameChange?: (name: string) => void;
  comentarios?: string;
  onComentariosChange?: (comentarios: string) => void;
  selectedTags?: string[];
  onToggleTag?: (tag: string) => void;
  estado?: "BORRADOR" | "ACTIVO";
  onEstadoChange?: (estado: "BORRADOR" | "ACTIVO") => void;
  days?: BuilderDay[];
  onDaysChange?: (days: BuilderDay[]) => void;
  selectedDayIdx?: number;
  onSelectDayIdx?: (idx: number) => void;
  onAddDay?: () => void;
  onRemoveDay?: (idx?: number) => void;
  onAddExerciseToCurrentDay?: (ej: Ejercicio) => void;
  onUpdateExercise?: (exId: string, field: keyof BuilderExercise, value: any) => void;
  onUpdateSeries?: (exId: string, value: number | null) => void;
  onUpdateReps?: (exId: string, value: string) => void;
  onUpdateDescanso?: (exId: string, value: number | null) => void;
  onRemoveExercise?: (exId: string) => void;
  onMoveExercise?: (exId: string, dir: "UP" | "DOWN") => void;
  onToggleSuperserie?: (exId: string) => void;
  onSave?: (modo?: SaveMode) => Promise<void>;
  isSaving?: boolean;
  saveSuccess?: boolean;
  errorMessage?: string | null;
  /** Nombre de la copia creada en "Mis plantillas" tras "Guardar como plantilla". */
  plantillaGuardada?: string | null;
  /** GOZS-1497: nombre de la plantilla creada con «Guardar también como plantilla». */
  copiaPlantilla?: string | null;
  /** GOZS-1497: casilla «Guardar también como plantilla» (solo rutina nueva de un alumno). */
  tambienPlantilla?: boolean;
  onTambienPlantillaChange?: (valor: boolean) => void;
  onSwitchToClassic?: () => void;
  /**
   * GOZS-1488: dentro de RoutineBuilderModal el tablero dibuja la misma tarjeta de ejercicio, el mismo
   * catálogo, los comentarios/etiquetas, el orden de días y las ventanas de la vista diaria (mismo estado).
   */
  renderEjercicio?: (ej: BuilderExercise, index: number) => React.ReactNode;
  onOpenCatalog?: () => void;
  extrasPlan?: React.ReactNode;
  accionesDia?: React.ReactNode;
  ventanas?: React.ReactNode;
}

const CATEGORIAS_MUSCULARES = [
  "Todos",
  "Pecho",
  "Espalda",
  "Piernas",
  "Hombros",
  "Brazos",
  "Core",
] as const;

export function RoutineBuilderWeeklyBoard({
  isOpen = true,
  embedded = false,
  onClose,
  catalogoEjercicios,
  alumnoId,
  alumnoNombre = "Plantilla Maestra",
  planInicial,
  diasIniciales,
  ejerciciosEnRutinaIniciales,
  onRoutineSaved,
  soloLectura = false,
  nombresExistentes,

  // Props controladas
  planName: controlledPlanName,
  onPlanNameChange: controlledSetPlanName,
  comentarios: controlledComentarios,
  onComentariosChange: controlledSetComentarios,
  selectedTags: controlledSelectedTags,
  onToggleTag: controlledToggleTag,
  estado: controlledEstado,
  onEstadoChange: controlledSetEstado,
  days: controlledDays,
  onDaysChange: controlledSetDays,
  selectedDayIdx: controlledSelectedDayIdx,
  onSelectDayIdx: controlledSetSelectedDayIdx,
  onAddDay: controlledAddDay,
  onRemoveDay: controlledRemoveDay,
  onAddExerciseToCurrentDay: controlledAddExercise,
  onUpdateExercise: controlledUpdateExercise,
  onUpdateSeries: controlledUpdateSeries,
  onUpdateReps: controlledUpdateReps,
  onUpdateDescanso: controlledUpdateDescanso,
  onRemoveExercise: controlledRemoveExercise,
  onMoveExercise: controlledMoveExercise,
  onToggleSuperserie: controlledToggleSuperserie,
  onSave: controlledSave,
  isSaving: controlledIsSaving,
  saveSuccess: controlledSaveSuccess,
  errorMessage: controlledErrorMessage,
  plantillaGuardada: controlledPlantillaGuardada,
  copiaPlantilla,
  tambienPlantilla,
  onTambienPlantillaChange,
  onSwitchToClassic,
  renderEjercicio,
  onOpenCatalog,
  extrasPlan,
  accionesDia,
  ventanas,
}: RoutineBuilderWeeklyBoardProps) {
  const [internalPlantillaGuardada, setInternalPlantillaGuardada] = React.useState<string | null>(null);
  const plantillaGuardada = controlledPlantillaGuardada !== undefined ? controlledPlantillaGuardada : internalPlantillaGuardada;
  // Editando el plan asignado de un alumno: los cambios aplican solo a ese plan
  const esEdicionAlumno = Boolean(planInicial?.alumno_id) && !soloLectura;
  // Estado local si se usa como componente no controlado
  const [internalPlanName, setInternalPlanName] = React.useState(() => planInicial?.nombre ?? "");
  const [internalComentarios, setInternalComentarios] = React.useState(() => planInicial?.comentarios ?? "");
  const [internalSelectedTags, setInternalSelectedTags] = React.useState<string[]>(
    () => (planInicial as any)?.tags ?? []
  );
  const [internalEstado, setInternalEstado] = React.useState<"BORRADOR" | "ACTIVO">(
    () => (planInicial?.estado === "ACTIVO" ? "ACTIVO" : "BORRADOR")
  );
  const [internalDays, setInternalDays] = React.useState<BuilderDay[]>(() => {
    if (planInicial) {
      return mapPlanToBuilderDays(
        planInicial.id,
        diasIniciales ?? [],
        ejerciciosEnRutinaIniciales ?? [],
        catalogoEjercicios
      );
    }
    return DEFAULT_BUILDER_DAYS.length > 0
      ? DEFAULT_BUILDER_DAYS
      : [
          {
            id: `builder-day-${Date.now()}`,
            nombre: "Día 1 · Principal",
            orden: 1,
            repetible: false,
            ejercicios: [],
          },
        ];
  });
  const [internalSelectedDayIdx, setInternalSelectedDayIdx] = React.useState(0);
  const [internalIsSaving, setInternalIsSaving] = React.useState(false);
  const [internalSaveSuccess, setInternalSaveSuccess] = React.useState(false);
  const [internalErrorMessage, setInternalErrorMessage] = React.useState<string | null>(null);

  // Sincronización Zustand bidireccional
  const setStudioBuilderMode = useCoachStudioStore((s) => s.setRoutineBuilderMode);
  const aplicarRutinaGuardada = useCoachStudioStore((s) => s.aplicarRutinaGuardada);

  // Selector efectivo (controlado vs interno)
  const isControlled = controlledDays !== undefined;
  const planName = isControlled ? controlledPlanName ?? "" : internalPlanName;
  const setPlanName = isControlled ? controlledSetPlanName ?? (() => {}) : setInternalPlanName;
  const comentarios = isControlled ? controlledComentarios ?? "" : internalComentarios;
  const setComentarios = isControlled ? controlledSetComentarios ?? (() => {}) : setInternalComentarios;
  const selectedTags = isControlled ? controlledSelectedTags ?? [] : internalSelectedTags;
  const estado = isControlled ? controlledEstado ?? "BORRADOR" : internalEstado;
  const setEstado = isControlled ? controlledSetEstado ?? (() => {}) : setInternalEstado;
  const days = isControlled ? controlledDays ?? [] : internalDays;
  const setDays = isControlled ? controlledSetDays ?? (() => {}) : setInternalDays;
  const selectedDayIdx = isControlled ? controlledSelectedDayIdx ?? 0 : internalSelectedDayIdx;
  const setSelectedDayIdx = isControlled ? controlledSetSelectedDayIdx ?? (() => {}) : setInternalSelectedDayIdx;
  const isSaving = isControlled ? controlledIsSaving ?? false : internalIsSaving;
  const saveSuccess = isControlled ? controlledSaveSuccess ?? false : internalSaveSuccess;
  const errorMessage = isControlled ? controlledErrorMessage ?? null : internalErrorMessage;

  // Filtros de biblioteca lateral
  const [catalogSearch, setCatalogSearch] = React.useState("");
  const catalogSearchRef = React.useRef<HTMLInputElement>(null);
  const [catalogHover, setCatalogHover] = React.useState<Ejercicio | null>(null);
  const [selectedCategory, setSelectedCategory] = React.useState<string>("Todos");
  // GOZS-1501: mismos filtros principales que la pestaña Ejercicios (patrón → sub-patrón, enfoque).
  const [boardPrincipales, setBoardPrincipales] = React.useState<FiltrosPrincipales>(FILTROS_PRINCIPALES_VACIOS);
  const boardBloque = boardPrincipales.bloque === null ? "" : String(boardPrincipales.bloque);
  const [boardFamilia, setBoardFamilia] = React.useState("");
  const [boardEquipamiento, setBoardEquipamiento] = React.useState("");
  const [boardNivel, setBoardNivel] = React.useState("");
  const [boardMolestiaExcluida, setBoardMolestiaExcluida] = React.useState("");
  const [boardSoloUnilateral, setBoardSoloUnilateral] = React.useState(false);
  const [boardSoloAltoRendimiento, setBoardSoloAltoRendimiento] = React.useState(false);
  const [swapTarget, setSwapTarget] = React.useState<BuilderExercise | null>(null);
  const [isCatalogDrawerOpen, setIsCatalogDrawerOpen] = React.useState(false);
  const [editingDayNameIdx, setEditingDayNameIdx] = React.useState<number | null>(null);
  const [tempDayName, setTempDayName] = React.useState("");
  const [previewEjercicio, setPreviewEjercicio] = React.useState<ExercisePreviewData | null>(null);
  const [draggedExerciseId, setDraggedExerciseId] = React.useState<string | null>(null);
  useVolverFoco(isOpen && !embedded);

  // Candado para guardado interno
  const lockRef = React.useRef(false);
  const versionRef = React.useRef<string | undefined>(planInicial?.updated_at);

  const currentDay = days[selectedDayIdx] ?? days[0] ?? null;

  // Handlers para modo no controlado
  const handleToggleTag = (tag: string) => {
    if (controlledToggleTag) {
      controlledToggleTag(tag);
    } else {
      setInternalSelectedTags((prev) =>
        prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
      );
    }
  };

  const handleAddDay = () => {
    if (controlledAddDay) {
      controlledAddDay();
    } else {
      const nextOrder = days.length + 1;
      const newDay: BuilderDay = {
        id: `builder-day-${Date.now()}`,
        nombre: `Día ${nextOrder}`,
        orden: nextOrder,
        repetible: false,
        ejercicios: [],
      };
      const updated = normalizarSuperseries([...days, newDay], null);
      setInternalDays(updated);
      setSelectedDayIdx(days.length);
    }
  };

  const handleRemoveDay = (idx: number = selectedDayIdx) => {
    if (controlledRemoveDay) {
      controlledRemoveDay(idx);
    } else {
      if (days.length <= 1) return;
      const dia = days[idx];
      if (
        dia &&
        dia.ejercicios.length > 0 &&
        typeof window !== "undefined" &&
        !window.confirm(`¿Borrar "${dia.nombre}" y sus ejercicios?`)
      ) {
        return;
      }
      const updated = days.filter((_, i) => i !== idx).map((d, i) => ({ ...d, orden: i + 1 }));
      setInternalDays(normalizarSuperseries(updated, null));
      setSelectedDayIdx(Math.max(0, Math.min(idx, updated.length - 1)));
    }
  };

  const handleAddExerciseToCurrentDay = (ej: Ejercicio) => {
    if (controlledAddExercise) {
      controlledAddExercise(ej);
    } else {
      if (!currentDay) return;
      const newExercise: BuilderExercise = {
        id: `be-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        ejercicio_id: ej.id,
        nombre: ej.nombre,
        series: 3,
        repeticiones: "10",
        descanso_segundos: 90,
        rpe_objetivo: null,
        tempo: "0",
        tempo_activo: false,
        force_rpe_required: false,
        notas: "",
        es_superserie: false,
        grupo_superserie: null,
        tipo_serie: "NORMAL",
        url_video: ej.url_video,
        tipo_medicion: "REPS",
        tiempo_objetivo_segundos: null,
        es_unilateral: false,
      };
      setInternalDays((prev) =>
        prev.map((d, i) => (i === selectedDayIdx ? { ...d, ejercicios: [...d.ejercicios, newExercise] } : d))
      );
    }
  };

  const handleUpdateExercise = (exId: string, field: keyof BuilderExercise, value: any) => {
    if (controlledUpdateExercise) {
      controlledUpdateExercise(exId, field, value);
    } else {
      setInternalDays((prev) =>
        prev.map((d, i) =>
          i === selectedDayIdx
            ? {
                ...d,
                ejercicios: d.ejercicios.map((e) => (e.id === exId ? { ...e, [field]: value } : e)),
              }
            : d
        )
      );
    }
  };

  const handleUpdateSeries = (exId: string, val: number | null) => {
    if (controlledUpdateSeries) {
      controlledUpdateSeries(exId, val);
    } else {
      setInternalDays((prev) =>
        prev.map((d, i) => {
          if (i !== selectedDayIdx) return d;
          const target = d.ejercicios.find((e) => e.id === exId);
          if (target && target.es_superserie && target.grupo_superserie !== null) {
            const circuito = d.ejercicios.filter(
              (e) => e.es_superserie && e.grupo_superserie === target.grupo_superserie
            );
            if (circuito[0]?.id === exId) {
              return {
                ...d,
                ejercicios: d.ejercicios.map((e) =>
                  e.es_superserie && e.grupo_superserie === target.grupo_superserie
                    ? { ...e, series: val }
                    : e
                ),
              };
            }
          }
          return {
            ...d,
            ejercicios: d.ejercicios.map((e) => (e.id === exId ? { ...e, series: val } : e)),
          };
        })
      );
    }
  };

  const handleUpdateReps = (exId: string, val: string) => {
    if (controlledUpdateReps) {
      controlledUpdateReps(exId, val);
    } else {
      handleUpdateExercise(exId, "repeticiones", val);
    }
  };

  const handleUpdateDescanso = (exId: string, val: number | null) => {
    if (controlledUpdateDescanso) {
      controlledUpdateDescanso(exId, val);
    } else {
      handleUpdateExercise(exId, "descanso_segundos", val);
    }
  };

  const handleRemoveExercise = (exId: string) => {
    if (controlledRemoveExercise) {
      controlledRemoveExercise(exId);
    } else {
      setInternalDays((prev) =>
        prev.map((d, i) =>
          i === selectedDayIdx
            ? {
                ...d,
                ejercicios: d.ejercicios.filter((e) => e.id !== exId),
              }
            : d
        )
      );
    }
  };

  const handleMoveExercise = (exId: string, dir: "UP" | "DOWN") => {
    if (controlledMoveExercise) {
      controlledMoveExercise(exId, dir);
    } else {
      if (!currentDay) return;
      const idx = currentDay.ejercicios.findIndex((e) => e.id === exId);
      if (idx < 0) return;
      const updatedList = moverEjercicio(currentDay.ejercicios, idx, dir);
      setInternalDays((prev) =>
        prev.map((d, i) => (i === selectedDayIdx ? { ...d, ejercicios: updatedList } : d))
      );
    }
  };

  const handleToggleSuperserie = (exId: string) => {
    if (controlledToggleSuperserie) {
      controlledToggleSuperserie(exId);
    } else {
      if (!currentDay) return;
      const ex = currentDay.ejercicios.find((e) => e.id === exId);
      if (!ex) return;
      let nuevoGrupo: number | null = null;
      if (!ex.es_superserie || ex.grupo_superserie === null) {
        // Encontrar siguiente número de grupo disponible en el día
        const maxGrupo = Math.max(0, ...currentDay.ejercicios.map((e) => e.grupo_superserie ?? 0));
        nuevoGrupo = maxGrupo + 1;
      }
      const updated = asignarGrupo(currentDay.ejercicios, exId, nuevoGrupo);
      setInternalDays((prev) =>
        prev.map((d, i) => (i === selectedDayIdx ? { ...d, ejercicios: updated } : d))
      );
    }
  };

  const handleSaveInternal = async (modo: SaveMode = "guardar") => {
    if (controlledSave) {
      return controlledSave(modo);
    }
    if (lockRef.current) return;
    lockRef.current = true;
    setInternalIsSaving(true);
    setInternalErrorMessage(null);
    setInternalPlantillaGuardada(null);
    const comoPlantilla = modo === "plantilla";

    const payload = buildGuardarRutinaPayload({
      planId: planInicial?.id,
      version: versionRef.current,
      comoNueva: modo !== "guardar" && !comoPlantilla,
      comoPlantilla,
      nombre: (modo === "nueva" || comoPlantilla) && nombresExistentes ? nombreUnico(planName, nombresExistentes) : planName,
      comentarios,
      tags: selectedTags,
      alumnoId: comoPlantilla ? undefined : alumnoId,
      estado: comoPlantilla ? "ACTIVO" : estado,
      days: normalizarSuperseries(days, null, true),
    });

    try {
      const validacion = validarRutina({ nombre: planName, days });
      const claves = Object.keys(validacion.errores);
      if (claves.length > 0) {
        throw { code: "GZ010", message: `Revisá los campos obligatorios (${claves.length} errores).`, details: claves.join(", ") };
      }

      // OPT-07: un viaje; la RPC devuelve el plan con su árbol y los otros planes que tocó.
      const guardada = await guardarRutinaConArbol(payload, undefined, supabase);

      if (comoPlantilla) setInternalPlantillaGuardada(payload.nombre);
      else if (guardada.plan.updated_at) versionRef.current = guardada.plan.updated_at;
      setInternalSaveSuccess(true);
      if (onRoutineSaved) {
        onRoutineSaved(guardada);
      } else {
        await aplicarRutinaGuardada(guardada);
      }
      setTimeout(() => {
        setInternalSaveSuccess(false);
        if (onClose) onClose();
      }, 1200);
    } catch (err: any) {
      const { mensaje } = clasificarErrorGuardado(err, modo);
      setInternalErrorMessage(mensaje);
    } finally {
      lockRef.current = false;
      setInternalIsSaving(false);
    }
  };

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

  const boardFamilias = React.useMemo(
    () => obtenerFamiliasDisponibles(catalogoEjercicios, boardBloque || null),
    [catalogoEjercicios, boardBloque],
  );

  const boardFacetas = React.useMemo(() => facetasDesdeCatalogo(catalogoEjercicios), [catalogoEjercicios]);

  // Filtrado de biblioteca de ejercicios (v1.2, excluye archivados)
  const catalogoFiltrado = React.useMemo(() => {
    const filtrados = filtrarCatalogoEjercicios(catalogoEjercicios, {
      busqueda: catalogSearch,
      grupoMuscular: selectedCategory,
      bloque: boardBloque || null,
      familia: boardFamilia || null,
      equipamiento: boardEquipamiento || null,
      nivel: boardNivel || null,
      excluirMolestia: boardMolestiaExcluida || null,
      soloUnilateral: boardSoloUnilateral,
      soloAltoRendimiento: boardSoloAltoRendimiento,
      incluirArchivados: false,
    }).filter((ej) => coincideFiltrosPrincipales(ej, boardPrincipales));
    return ordenarPorRelevanciaBusqueda(filtrados, catalogSearch);
  }, [
    catalogoEjercicios,
    catalogSearch,
    selectedCategory,
    boardBloque,
    boardPrincipales,
    boardFamilia,
    boardEquipamiento,
    boardNivel,
    boardMolestiaExcluida,
    boardSoloUnilateral,
    boardSoloAltoRendimiento,
  ]);

  const catalogoActivosCount = React.useMemo(
    () => catalogoEjercicios.filter((e) => !esEjercicioArchivado(e)).length,
    [catalogoEjercicios],
  );

  const handleReplaceExerciseFromSwap = (builderExId: string, nuevo: Ejercicio) => {
    setDays(
      days.map((d) => ({
        ...d,
        ejercicios: d.ejercicios.map((e) =>
          e.id === builderExId
            ? {
                ...e,
                ejercicio_id: nuevo.id,
                nombre: nuevo.nombre,
                url_video: nuevo.url_video ?? null,
              }
            : e,
        ),
      })),
    );
  };

  const handleStartRenameDay = (idx: number) => {
    setEditingDayNameIdx(idx);
    setTempDayName(days[idx]?.nombre ?? `Día ${idx + 1}`);
  };

  const handleConfirmRenameDay = (idx: number) => {
    if (tempDayName.trim() !== "") {
      setDays(
        days.map((d, i) => (i === idx ? { ...d, nombre: tempDayName.trim() } : d))
      );
    }
    setEditingDayNameIdx(null);
  };

  if (!isOpen && embedded) return null;

  const nombreDia = currentDay?.nombre ?? "día";

  const cabecera = (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Título de rutina y metadata */}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="s-t-label text-subtle-foreground">Tablero Semanal · Planner</span>
            <span className="h-4 border-l border-border" aria-hidden="true" />
            {esEdicionAlumno ? (
              <span className="s-t-sec text-muted-foreground" data-testid="board-scope-alumno">
                Editando la rutina de <strong className="text-foreground">{alumnoNombre}</strong>
                {" · "}los cambios aplican solo a este plan asignado
              </span>
            ) : (
              <span className="s-t-sec text-muted-foreground">
                Asignando a: <strong className="text-foreground">{alumnoNombre}</strong>
              </span>
            )}
          </div>
          <div className="mt-2 max-w-md">
            <Input
              type="text"
              variant="title"
              size="lg"
              aria-label="Nombre del plan"
              value={planName}
              onChange={(e) => setPlanName(e.target.value)}
              placeholder="Ej. Fuerza · Tren inferior o Hipertrofia A"
              data-testid="board-plan-name-input"
              disabled={soloLectura}
            />
          </div>
        </div>

        {/* Acciones principales y conmutador */}
        <div className="flex flex-wrap items-center gap-2">
          {onSwitchToClassic && (
            <Ayuda texto="Cambiar a la vista por pasos clásica">
              <StudioButton
                variant="outline"
                size="sm"
                onClick={() => {
                  setStudioBuilderMode("modal");
                  onSwitchToClassic();
                }}
                data-testid="board-switch-to-classic"
              >
                <ArrowRightLeft className="s-ic s-ic-16" aria-hidden="true" />
                Vista Clásica
              </StudioButton>
            </Ayuda>
          )}

          <StudioTabs
            size="sm"
            value={estado}
            onChange={(nuevo) => setEstado(nuevo as "BORRADOR" | "ACTIVO")}
            disabled={soloLectura}
            aria-label="Estado de la rutina"
            options={[
              { value: "BORRADOR", label: "Borrador", testId: "board-status-borrador" },
              { value: "ACTIVO", label: "Activo", testId: "board-status-activo" },
            ]}
          />

          {tambienPlantilla !== undefined && onTambienPlantillaChange && (
            <Checkbox
              label={
                <>
                  Guardar también como plantilla{" "}
                  <span className="s-t-sec text-muted-foreground">(copia aparte)</span>
                </>
              }
              checked={tambienPlantilla}
              onChange={(e) => onTambienPlantillaChange(e.target.checked)}
              disabled={isSaving || saveSuccess}
              data-testid="board-save-also-template-checkbox"
            />
          )}
          {esEdicionAlumno && (
            <StudioButton
              variant="outline"
              disabled={isSaving || saveSuccess}
              onClick={() => handleSaveInternal("plantilla")}
              data-testid="board-save-as-template-btn"
            >
              Guardar como plantilla
            </StudioButton>
          )}
          {!soloLectura && (
            <StudioButton
              loading={isSaving}
              done={saveSuccess}
              disabled={isSaving}
              onClick={() => handleSaveInternal(estado === "BORRADOR" ? "guardar" : "guardar")}
              data-testid="board-save-plan-btn"
            >
              {isSaving ? (
                "Guardando…"
              ) : saveSuccess ? (
                <>
                  <Check className="s-ic s-ic-16" aria-hidden="true" />
                  ¡Guardado!
                </>
              ) : (
                "Guardar y sincronizar"
              )}
            </StudioButton>
          )}

          {/* Cerrar: en la ventana flotante lo trae el propio diálogo */}
          {onClose && embedded && (
            <IconButton aria-label="Cerrar tablero" onClick={onClose} data-testid="board-close-btn">
              <X className="s-ic s-ic-20" aria-hidden="true" />
            </IconButton>
          )}
        </div>
      </div>

      {ejerciciosArchivadosEnRutina.length > 0 && (
        <Alert
          variant="warning"
          icon={<AlertTriangle className="s-ic s-ic-16" aria-hidden="true" />}
          data-testid="alerta-rutina-ejercicios-archivados"
          className="mt-3"
        >
          <AlertTitle>{TEXTO_RUTINA_CON_ARCHIVADOS}</AlertTitle>
          <AlertDescription>
            {ejerciciosArchivadosEnRutina.map((e) => e.nombre).join(", ")}. Podés mantenerlos para conservar el historial o sustituirlos por ejercicios vigentes.
          </AlertDescription>
        </Alert>
      )}

      {/* Feedback de guardado o error */}
      {errorMessage && (
        <Alert
          variant="destructive"
          icon={<AlertCircle className="s-ic s-ic-16" aria-hidden="true" />}
          data-testid="board-save-error-alert"
          className="mt-3"
        >
          <AlertDescription>{errorMessage}</AlertDescription>
        </Alert>
      )}

      {saveSuccess && (
        <Alert
          variant="success"
          role="status"
          icon={<Check className="s-ic s-ic-16" aria-hidden="true" />}
          data-testid="board-save-success-alert"
          className="mt-3"
        >
          <AlertDescription>
            {plantillaGuardada
              ? `Guardada como plantilla “${plantillaGuardada}” en Mis plantillas. El plan del alumno no cambió.`
              : copiaPlantilla
              ? `Plan guardado. También quedó la plantilla “${copiaPlantilla}” en Plantillas: son independientes.`
              : "Plan guardado con éxito."}
          </AlertDescription>
        </Alert>
      )}
    </>
  );

  const diasDelPlan = (
    <nav
      aria-label="Días del plan de entrenamiento"
      className="s-desplaza border-b border-border pb-3"
      data-testid="board-days-chips-container"
    >
      <div className="flex items-center gap-2">
        {days.map((dia, idx) => {
          const isSelected = selectedDayIdx === idx;
          const isEditing = editingDayNameIdx === idx;
          return (
            <div key={dia.id} className="inline-flex shrink-0 items-center gap-1">
              {isEditing ? (
                <Input
                  type="text"
                  size="sm"
                  aria-label={`Nombre del día ${idx + 1}`}
                  value={tempDayName}
                  autoFocus
                  onChange={(e) => setTempDayName(e.target.value)}
                  onBlur={() => handleConfirmRenameDay(idx)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleConfirmRenameDay(idx);
                    if (e.key === "Escape") setEditingDayNameIdx(null);
                  }}
                  data-testid={`board-day-rename-input-${idx}`}
                />
              ) : (
                <ChipButton
                  pressed={isSelected}
                  count={dia.ejercicios.length}
                  icon={dia.repetible ? <MarcaRepetible /> : undefined}
                  onClick={() => setSelectedDayIdx(idx)}
                  onDoubleClick={() => handleStartRenameDay(idx)}
                  data-testid={`board-day-chip-${idx}`}
                >
                  {dia.nombre}
                </ChipButton>
              )}

              {/* Acciones de día en la ficha activa */}
              {isSelected && !isEditing && (
                <>
                  <IconButton
                    size="sm"
                    aria-label="Renombrar este día"
                    onClick={() => handleStartRenameDay(idx)}
                    data-testid={`board-day-rename-btn-${idx}`}
                  >
                    <Pencil className="s-ic s-ic-16" aria-hidden="true" />
                  </IconButton>
                  {days.length > 1 && (
                    <IconButton
                      size="sm"
                      aria-label="Eliminar este día"
                      onClick={() => handleRemoveDay(idx)}
                      data-testid={`board-day-remove-${idx}`}
                    >
                      <X className="s-ic s-ic-16" aria-hidden="true" />
                    </IconButton>
                  )}
                </>
              )}
            </div>
          );
        })}

        <ChipButton variant="add" onClick={handleAddDay} className="shrink-0" data-testid="board-add-day-btn">
          Día
        </ChipButton>
        {accionesDia}
      </div>
    </nav>
  );

  const ejerciciosDelDia = (
    <section
      aria-label={`Ejercicios de ${currentDay?.nombre ?? "Día"}`}
      className="col-span-1 flex flex-col gap-4 lg:col-span-8"
      data-testid="board-exercises-column"
      data-destino={draggedExerciseId !== null ? "true" : undefined}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        setDraggedExerciseId(null);
        try {
          const raw = e.dataTransfer.getData("application/json");
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed?.id) handleAddExerciseToCurrentDay(parsed);
          }
        } catch {
          // Ignore parse errors
        }
      }}
    >
      {/* Encabezado del día */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="s-t-bs text-foreground">{currentDay?.nombre ?? "Día de entrenamiento"}</h3>
          <p className="s-t-sec text-muted-foreground">
            {(currentDay?.ejercicios.length ?? 0) === 0
              ? "Sin ejercicios configurados"
              : `${currentDay?.ejercicios.length} ejercicio(s) en este día`}
          </p>
        </div>

        {/* Botón para abrir la biblioteca bajo 1024 */}
        <StudioButton
          variant="secondary"
          size="sm"
          className="lg:hidden"
          onClick={() => setIsCatalogDrawerOpen((prev) => !prev)}
          data-testid="board-toggle-catalog-drawer"
        >
          <Dumbbell className="s-ic s-ic-16" aria-hidden="true" />
          Biblioteca ({catalogoActivosCount})
        </StudioButton>
      </div>

      {currentDay && (
        <InterruptorRepetible
          repetible={currentDay.repetible ?? false}
          disabled={soloLectura || isSaving}
          onChange={(repetible) => setDays(days.map((d, i) => (i === selectedDayIdx ? { ...d, repetible } : d)))}
        />
      )}

      {/* Listado de tarjetas de ejercicios */}
      {currentDay?.ejercicios.length === 0 ? (
        <EmptyState
          icon={<Dumbbell className="s-ic s-ic-24" aria-hidden="true" />}
          title="No hay ejercicios en este día todavía"
          description="Seleccioná ejercicios de la biblioteca lateral con el botón + o arrastralos directamente acá."
          data-testid="board-empty-day-state"
          action={
            <StudioButton className="lg:hidden" onClick={() => setIsCatalogDrawerOpen(true)}>
              Abrir Biblioteca
            </StudioButton>
          }
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {currentDay?.ejercicios.map((ex, exIdx, lista) => {
            const esSuperserie = ex.es_superserie && ex.grupo_superserie !== null;
            const errorReps = ex.repeticiones.trim() !== "" ? mensajeErrorReps(ex.repeticiones) : null;
            const pistaReps = pistaRangoReps(ex.repeticiones);
            return (
              <li
                key={ex.id}
                draggable={!soloLectura}
                onDragStart={(e) => {
                  setDraggedExerciseId(ex.id);
                  e.dataTransfer.setData("text/plain", ex.id);
                }}
                onDragEnd={() => setDraggedExerciseId(null)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (draggedExerciseId && draggedExerciseId !== ex.id) {
                    const originIdx = currentDay.ejercicios.findIndex((i) => i.id === draggedExerciseId);
                    const targetIdx = exIdx;
                    if (originIdx >= 0 && targetIdx >= 0) {
                      const dir = targetIdx > originIdx ? "DOWN" : "UP";
                      handleMoveExercise(draggedExerciseId, dir);
                    }
                  }
                  setDraggedExerciseId(null);
                }}
                data-arrastrando={draggedExerciseId === ex.id ? "true" : undefined}
                data-testid={`board-exercise-card-${ex.id}`}
              >
                {renderEjercicio ? renderEjercicio(ex, exIdx) : (
                <Card selected={Boolean(esSuperserie)} className="flex flex-col gap-3 p-3 lg:p-4">
                  {/* Fila superior: asa, orden, nombre, ficha de superserie y controles */}
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="s-orden__asa" aria-hidden="true">
                      <GripVertical className="s-ic s-ic-16" />
                    </span>

                    <span className="s-t-num grid size-6 shrink-0 place-items-center rounded-full bg-muted text-foreground">
                      {exIdx + 1}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="s-t-strong truncate text-foreground" data-testid={`board-exercise-name-${ex.id}`}>
                          {ex.nombre}
                        </span>
                        {catalogoPorId.get(ex.ejercicio_id) &&
                          esEjercicioArchivado(catalogoPorId.get(ex.ejercicio_id)!) && (
                            <Chip variant="warning" data-testid={`board-badge-archivado-${ex.id}`}>
                              Archivado
                            </Chip>
                          )}
                        {catalogoPorId.get(ex.ejercicio_id) &&
                          esEjercicioPropio(catalogoPorId.get(ex.ejercicio_id)!) && (
                            <Chip
                              variant="warning"
                              icon={<AlertCircle className="s-ic s-ic-16" aria-hidden="true" />}
                              title={TEXTO_EJERCICIO_PROPIO}
                              data-testid={`board-indicador-propio-${ex.id}`}
                            >
                              (!) {TEXTO_EJERCICIO_PROPIO}
                            </Chip>
                          )}
                        {ex.url_video && (
                          <IconButton
                            size="sm"
                            aria-label={`Ver video de ${ex.nombre}`}
                            onClick={() => {
                              const cat = catalogoPorId.get(ex.ejercicio_id);
                              setPreviewEjercicio({
                                ...(cat ?? {}),
                                id: ex.ejercicio_id,
                                nombre: ex.nombre,
                                musculos_principales: cat?.musculos_principales ?? [],
                                url_video: ex.url_video ?? cat?.url_video ?? null,
                                url_video_2: cat?.url_video_2 ?? null,
                              });
                            }}
                            data-testid={`board-exercise-video-btn-${ex.id}`}
                          >
                            <Video className="s-ic s-ic-16" aria-hidden="true" />
                          </IconButton>
                        )}
                        {!soloLectura && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setSwapTarget(ex)}
                            data-testid={`board-quick-swap-btn-${ex.id}`}
                          >
                            <ArrowRightLeft className="s-ic s-ic-16" aria-hidden="true" />
                            Sustituir
                          </Button>
                        )}
                      </div>

                      {/* Ficha de superserie agrupada */}
                      {esSuperserie && (
                        <div className="mt-1">
                          <Chip variant="ink" data-testid={`board-superserie-badge-${ex.id}`}>
                            {etiquetaSuperserieDelDia(lista, ex)}
                          </Chip>
                        </div>
                      )}
                    </div>

                    {/* Controles de orden y acciones */}
                    <div className="ml-auto flex items-center gap-1">
                      <Button
                        variant={esSuperserie ? "secondary" : "ghost"}
                        size="sm"
                        aria-pressed={Boolean(esSuperserie)}
                        onClick={() => handleToggleSuperserie(ex.id)}
                        data-testid={`board-toggle-superserie-${ex.id}`}
                      >
                        {esSuperserie ? "Desagrupar" : "Superserie"}
                      </Button>
                      <IconButton
                        aria-label="Subir"
                        disabled={exIdx === 0}
                        onClick={() => handleMoveExercise(ex.id, "UP")}
                        data-testid={`board-move-up-${ex.id}`}
                      >
                        <ChevronUp className="s-ic s-ic-20" aria-hidden="true" />
                      </IconButton>
                      <IconButton
                        aria-label="Bajar"
                        disabled={exIdx === currentDay.ejercicios.length - 1}
                        onClick={() => handleMoveExercise(ex.id, "DOWN")}
                        data-testid={`board-move-down-${ex.id}`}
                      >
                        <ChevronDown className="s-ic s-ic-20" aria-hidden="true" />
                      </IconButton>
                      <IconButton
                        aria-label="Quitar ejercicio"
                        onClick={() => handleRemoveExercise(ex.id)}
                        data-testid={`board-remove-exercise-${ex.id}`}
                      >
                        <Trash2 className="s-ic s-ic-20 text-danger-soft-foreground" aria-hidden="true" />
                      </IconButton>
                    </div>
                  </div>

                  {/* Fila inferior: campos editables en línea (series, repeticiones, descanso, RPE) */}
                  <div className="grid grid-cols-2 gap-3 border-t border-border pt-3 md:grid-cols-4">
                    <Field label="Series">
                      {(control) => (
                        <NumberField
                          control={
                            <DraftNumberInput
                              min="1"
                              max="20"
                              step="1"
                              value={ex.series}
                              onValue={(n) => handleUpdateSeries(ex.id, n)}
                              data-testid={`board-exercise-series-input-${ex.id}`}
                              {...control}
                            />
                          }
                        />
                      )}
                    </Field>

                    <div className="space-y-1">
                      <Field label="Reps">
                        {(control) => (
                          <Input
                            type="text"
                            className="s-t-num"
                            value={ex.repeticiones}
                            placeholder="10 · 10-8-6 · 8/12"
                            maxLength={20}
                            pattern="^\d{1,3}(-\d{1,3})*$|^\d{1,2}x\d{1,3}$|^\d{1,3}\/\d{1,3}$|^AL FALLO$|^al fallo$"
                            onChange={(e) => handleUpdateReps(ex.id, e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === " " && ex.tipo_serie !== "DROPSET") e.preventDefault();
                            }}
                            invalid={Boolean(errorReps)}
                            data-testid={`board-exercise-reps-input-${ex.id}`}
                            {...control}
                          />
                        )}
                      </Field>
                      {errorReps ? (
                        <span
                          role="alert"
                          className="s-field__error"
                          data-testid={`board-exercise-reps-error-${ex.id}`}
                        >
                          <AlertCircle className="s-ic s-ic-16" aria-hidden="true" />
                          {errorReps}
                        </span>
                      ) : pistaReps ? (
                        <span
                          className="s-field__ayuda"
                          data-testid={`board-exercise-reps-range-hint-${ex.id}`}
                        >
                          {pistaReps}
                        </span>
                      ) : null}
                    </div>

                    <Field label="Descanso (s)">
                      {(control) => (
                        <NumberField
                          control={
                            <RangoSegundosInput
                              value={{ min: ex.descanso_segundos, max: ex.descanso_max_segundos ?? null }}
                              onValue={({ min, max }) => {
                                if (controlledUpdateDescanso || controlledUpdateExercise) {
                                  handleUpdateDescanso(ex.id, min);
                                  handleUpdateExercise(ex.id, "descanso_max_segundos", max);
                                  return;
                                }
                                // GOZS-1499: mínimo y tope juntos, para no pisar un rango a medio escribir ("60/")
                                setInternalDays((prev) =>
                                  prev.map((d, i) =>
                                    i === selectedDayIdx
                                      ? {
                                          ...d,
                                          ejercicios: d.ejercicios.map((e) =>
                                            e.id === ex.id ? { ...e, descanso_segundos: min, descanso_max_segundos: max } : e
                                          ),
                                        }
                                      : d
                                  )
                                );
                              }}
                              placeholder="90 · 60/90"
                              data-testid={`board-exercise-rest-input-${ex.id}`}
                              {...control}
                            />
                          }
                        />
                      )}
                    </Field>

                    {/* RPE opcional: visible también en celular, en la fila de abajo */}
                    <Field label="RPE Obj">
                      <Input
                        type="text"
                        className="s-t-num"
                        value={ex.rpe_objetivo ?? ""}
                        placeholder="Ej. 8 o 7.5"
                        onChange={(e) => handleUpdateExercise(ex.id, "rpe_objetivo", e.target.value)}
                        data-testid={`board-exercise-rpe-input-${ex.id}`}
                      />
                    </Field>
                  </div>
                </Card>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* Agregar ejercicio al final de la lista */}
      <StudioButton
        variant="outline"
        size="lg"
        block
        onClick={() => (onOpenCatalog ? onOpenCatalog() : setIsCatalogDrawerOpen(true))}
        data-testid="board-add-exercise-btn"
      >
        <Plus className="s-ic s-ic-16" aria-hidden="true" />
        Agregar ejercicio al {nombreDia}
      </StudioButton>
    </section>
  );

  const biblioteca = (
    <aside
      aria-label="Biblioteca de ejercicios del catálogo"
      // `sticky` también es el bloque contenedor de la vista previa absoluta (GOZS-1486), como lo era `relative`.
      className={`col-span-1 flex-col gap-3 border-t border-border pt-4 lg:sticky lg:top-4 lg:col-span-4 lg:max-h-[calc(100dvh-2rem)] lg:self-start lg:border-l lg:border-t-0 lg:pl-5 lg:pt-0 ${
        isCatalogDrawerOpen ? "flex" : "hidden lg:flex"
      }`}
      data-testid="board-catalog-panel"
    >
      {/* Encabezado del catálogo */}
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="s-t-label text-subtle-foreground">Catálogo Maestro</div>
          <h4 className="s-t-bs text-foreground">Tu Biblioteca</h4>
        </div>
        <IconButton
          size="sm"
          className="lg:hidden"
          aria-label="Cerrar biblioteca"
          onClick={() => setIsCatalogDrawerOpen(false)}
        >
          <X className="s-ic s-ic-16" aria-hidden="true" />
        </IconButton>
      </div>

      {/* Búsqueda en catálogo */}
      <SearchInput
        ref={catalogSearchRef}
        value={catalogSearch}
        onChange={(e) => setCatalogSearch(e.target.value)}
        onClear={() => setCatalogSearch("")}
        placeholder="Buscar por nombre, alias o código…"
        aria-label="Buscar ejercicio en la biblioteca"
        data-testid="board-catalog-search-input"
      />

      {/* Filtro por grupo muscular (legado + 12 macro v1.2) */}
      <div className="s-desplaza flex items-center gap-2 pb-1">
        {CATEGORIAS_MUSCULARES.map((cat) => (
          <ChipButton
            key={cat}
            pressed={selectedCategory === cat}
            onClick={() => setSelectedCategory(cat)}
            className="shrink-0"
            data-testid={`board-catalog-cat-${cat}`}
          >
            {cat}
          </ChipButton>
        ))}
        {GRUPOS_MUSCULARES_MACRO_V12.filter(
          (g) => !(CATEGORIAS_MUSCULARES as readonly string[]).includes(g),
        ).map((cat) => (
          <ChipButton
            key={cat}
            pressed={selectedCategory === cat}
            onClick={() => setSelectedCategory(cat)}
            className="shrink-0"
            data-testid={`board-catalog-cat-${cat}`}
          >
            {cat}
          </ChipButton>
        ))}
      </div>

      <FiltrosPrincipalesEjercicios
        facetas={boardFacetas}
        valor={boardPrincipales}
        onChange={(v) => {
          if (v.bloque !== boardPrincipales.bloque) setBoardFamilia("");
          setBoardPrincipales(v);
        }}
        testIdPrefix="board"
      />

      {/* Filtros v1.2 del panel lateral */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="board-catalog-filtros-v12">
        <Select
          size="sm"
          aria-label="Filtrar por familia"
          value={boardFamilia}
          onChange={(e) => setBoardFamilia(e.target.value)}
          placeholder="Familia"
          options={boardFamilias}
          data-testid="board-filtro-familia"
        />
        <Select
          size="sm"
          aria-label="Filtrar por equipamiento"
          value={boardEquipamiento}
          onChange={(e) => setBoardEquipamiento(e.target.value)}
          placeholder="Equipamiento (12)"
          options={EQUIPAMIENTO_TAGS_V12}
          data-testid="board-filtro-equipamiento"
        />
        <Select
          size="sm"
          aria-label="Filtrar por nivel"
          value={boardNivel}
          onChange={(e) => setBoardNivel(e.target.value)}
          placeholder="Nivel"
          options={NIVELES_CATALOGO_V12}
          data-testid="board-filtro-nivel"
        />
        <Select
          size="sm"
          className="sm:col-span-2"
          aria-label="Excluir ejercicios por molestia"
          value={boardMolestiaExcluida}
          onChange={(e) => setBoardMolestiaExcluida(e.target.value)}
          placeholder="Sin exclusión por molestia"
          options={MOLESTIAS_EXCLUSION_V12.map((m) => ({
            value: m,
            label: `Excluir: ${m}`,
          }))}
          data-testid="board-filtro-excluir-molestia"
        />
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <ChipButton
          pressed={boardSoloUnilateral}
          onClick={() => setBoardSoloUnilateral((v) => !v)}
          data-testid="board-filtro-unilateral"
        >
          Unilateral
        </ChipButton>
        <ChipButton
          pressed={boardSoloAltoRendimiento}
          onClick={() => setBoardSoloAltoRendimiento((v) => !v)}
          data-testid="board-filtro-alto-rendimiento"
        >
          Alto rendimiento
        </ChipButton>
      </div>

      {/* Vista previa al pasar el mouse (solo desktop), al costado de la biblioteca: no tapa ni agrega */}
      {catalogHover && catalogoFiltrado.some((e) => e.id === catalogHover.id) && (
        <div className="pointer-events-none absolute right-full top-0 z-10 mr-4 hidden w-72 lg:block">
          <ExerciseHoverPreview exercise={catalogHover} />
        </div>
      )}

      {/* Listado de ejercicios del catálogo */}
      <div className="flex-1 overflow-y-auto" onMouseLeave={() => setCatalogHover(null)}>
        {catalogoFiltrado.length === 0 ? (
          <EmptyState
            size="compact"
            bordered={false}
            title={`No se encontraron ejercicios para “${catalogSearch}”.`}
          />
        ) : (
          <ul className="flex flex-col">
            {catalogoFiltrado.map((ej) => (
              <li
                key={ej.id}
                draggable={!soloLectura}
                onDragStart={(e) => {
                  setDraggedExerciseId("catalogo");
                  e.dataTransfer.setData("application/json", JSON.stringify(ej));
                }}
                onDragEnd={() => setDraggedExerciseId(null)}
                onMouseEnter={() => setCatalogHover(ej)}
                data-testid={`board-catalog-item-${ej.id}`}
              >
                <ListRow
                  as="div"
                  size="double"
                  title={
                    <span className="inline-flex flex-wrap items-center gap-1.5">
                      <span>{ej.nombre}</span>
                      {esEjercicioPropio(ej) && (
                        <Chip
                          variant="warning"
                          icon={<AlertCircle className="s-ic s-ic-16" aria-hidden="true" />}
                          title={TEXTO_EJERCICIO_PROPIO}
                          data-testid={`board-catalog-propio-${ej.id}`}
                        >
                          (!) Propio
                        </Chip>
                      )}
                    </span>
                  }
                  detail={[ej.codigo, ej.musculos_principales?.[0]].filter(Boolean).join(" · ")}
                  meta={
                    ej.url_video ? (
                      <Chip icon={<Video className="s-ic s-ic-16" aria-hidden="true" />}>Video</Chip>
                    ) : undefined
                  }
                  trailing={
                    <IconButton
                      variant="outline"
                      aria-label={`Agregar ${ej.nombre} a ${currentDay?.nombre ?? "este día"}`}
                      onClick={() => {
                        handleAddExerciseToCurrentDay(ej);
                        // GOZS-1486: listo para buscar el siguiente sin borrar a mano.
                        setCatalogSearch("");
                        catalogSearchRef.current?.focus();
                      }}
                      data-testid={`board-catalog-add-${ej.id}`}
                    >
                      <Plus className="s-ic s-ic-16" aria-hidden="true" />
                    </IconButton>
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );

  const cuerpo = (
    <div className="space-y-4">
      {extrasPlan && <div className="grid grid-cols-1 gap-4 md:grid-cols-2">{extrasPlan}</div>}
      {diasDelPlan}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {ejerciciosDelDia}
        {biblioteca}
      </div>
    </div>
  );

  /* Vista previa de video de un ejercicio y Quick Swap */
  const vistaPrevia = (
    <>
      {previewEjercicio && (
        <ExercisePreviewModal
          isOpen={true}
          exercise={previewEjercicio}
          onClose={() => setPreviewEjercicio(null)}
          catalogoEjercicios={catalogoEjercicios}
          onAddExercise={(data) => {
            const ejEncontrado =
              (data.id ? catalogoPorId.get(data.id) : undefined) ??
              catalogoEjercicios.find((e) => e.nombre === data.nombre);
            if (ejEncontrado) handleAddExerciseToCurrentDay(ejEncontrado);
            setPreviewEjercicio(null);
          }}
        />
      )}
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
    </>
  );

  if (embedded) {
    return (
      <Card
        className="flex w-full flex-col"
        style={{ minHeight: 640 }}
        data-testid="routine-builder-weekly-board"
        data-constructor-rutina=""
      >
        <header className="border-b border-border p-4 lg:p-6">{cabecera}</header>
        <div className="p-4 lg:p-6">{cuerpo}</div>
        {vistaPrevia}
        {ventanas}
      </Card>
    );
  }

  return (
    <Dialog open={isOpen} onOpenChange={(abierto) => !abierto && onClose?.()}>
      <DialogContent
        layout="sections"
        size="work"
        fullOnMobile
        aria-label="Tablero semanal de rutinas"
        data-testid="routine-builder-weekly-board"
      >
        <DialogHeader>{cabecera}</DialogHeader>
        <DialogBody>{cuerpo}</DialogBody>
        {vistaPrevia}
        {ventanas}
      </DialogContent>
    </Dialog>
  );
}
