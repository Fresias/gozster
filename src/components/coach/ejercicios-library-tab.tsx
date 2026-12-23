"use client";

import * as React from "react";
import { addTransitionType, ViewTransition } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip, ChipButton } from "@/components/ui/chip";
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
  GRUPOS_MUSCULARES_CATALOGO,
  tagToSlug,
} from "@/lib/rutinas-biblioteca";
import {
  BLOQUES_CATALOGO_V12,
  buscarCoincidenciasOficiales,
  EQUIPAMIENTO_TAGS_V12,
  esEjercicioArchivado,
  esEjercicioPropio,
  filtrarCatalogoEjercicios,
  GRUPOS_MUSCULARES_MACRO_V12,
  MOLESTIAS_EXCLUSION_V12,
  NIVELES_CATALOGO_V12,
  obtenerFamiliasDisponibles,
  resolverRelacionesEjercicio,
  TEXTO_EJERCICIO_PROPIO,
} from "@/lib/catalogo-ejercicios-v12";
import {
  getYouTubeEmbedUrl,
  extractYouTubeVideoId,
  getYouTubeThumbnailUrl,
} from "@/lib/youtube";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { VideoFrame } from "@/components/ui/video-frame";
import { createClient } from "@/lib/supabase/browser";
import { reportarErrorApp } from "@/lib/reportar-error-app";
import { nombreVt } from "@/lib/transicion-pestana";
import {
  AlertCircle,
  AlertTriangle,
  Loader2,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Search,
  Trash2,
  Video,
  X,
} from "@/components/ui/icons";
import { StudioButton, StudioIconButton, StudioInput } from "@/components/coach/glass";
import type { Ejercicio, EjercicioEnRutina } from "@/types/database.types";
import { FiltrosPrincipalesEjercicios } from "@/components/coach/filtros-principales-ejercicios";
import {
  FILTROS_PRINCIPALES_VACIOS,
  type BloqueFaceta,
  type FiltrosPrincipales,
} from "@/lib/filtros-ejercicios";
import type { FiltrosBiblioteca, PaginaBiblioteca } from "@/services/biblioteca-ejercicios-service";
import { idUsuarioValidado } from "@/lib/identidad-alumno";

export interface EjerciciosLibraryTabProps {
  ejercicios: Ejercicio[];
  ejerciciosEnRutina: EjercicioEnRutina[];
  currentUserId?: string | null;
  isNuevoOpen?: boolean;
  onOpenNuevoChange?: (open: boolean) => void;
  onEjercicioCreated?: (nuevo: Ejercicio) => void;
  onEjercicioUpdated?: (actualizado: Ejercicio) => void;
  onEjercicioDeleted?: (id: string) => void;
  onRecargar?: () => Promise<any>;
  /** Fallo al leer public.ejercicios: se muestra aviso con reintento en vez del empty state. */
  ejerciciosError?: string | null;
  /** El catálogo todavía está llegando: con la lista vacía se avisa, en vez de decir que no hay ejercicios. */
  cargando?: boolean;
  /**
   * GOZS-1501 (pestaña Ejercicios): la lista sale del servidor por páginas, con los filtros
   * principales (patrón y enfoque) y secundarios (grupo muscular y equipamiento). Sin esta prop la
   * lista se filtra en memoria como antes (pestaña de Rutinas).
   */
  buscarPagina?: (filtros: FiltrosBiblioteca, offset: number) => Promise<PaginaBiblioteca>;
  /** Quién puede editar o eliminar cada ejercicio. Sin definir, todos muestran las acciones. */
  puedeEditar?: (ej: Ejercicio) => boolean;
}

const MSG_ERROR_PAGINA = "No se pudo cargar la biblioteca de ejercicios.";

const MSG_ERROR_GUARDAR =
  "No pudimos guardar el ejercicio. Revisá tu conexión e intentá de nuevo.";
const MSG_ERROR_ELIMINAR =
  "No pudimos eliminar el ejercicio. Revisá tu conexión e intentá de nuevo o cancelá.";
// GOZS-1521: la RLS deja editar o borrar solo los ejercicios propios (el catálogo global, solo un
// admin). PostgREST no da error si la RLS filtra la fila: responde 0 filas, y eso no es un guardado.
const MSG_SIN_PERMISO_EDITAR = "Solo podés editar los ejercicios que creaste.";
const MSG_SIN_PERMISO_ELIMINAR = "Solo podés eliminar los ejercicios que creaste.";

/**
 * GOZS-1377 (F3, filas 14 y 15): tipos de transición de vista de la Biblioteca.
 * `filtro`: las tarjetas que quedan se reacomodan y las que se van salen (ficha 03).
 * `visor`: la tarjeta y su nombre viajan al visor de técnica y vuelven (fichas 04 y 05).
 * Los dos cambios van en `startTransition` sobre estado de React: un store de Zustand no animaría.
 */
export const TIPO_FILTRO = "filtro";
export const TIPO_VISOR = "visor";
/** Cantidad de tarjetas renderizadas por lote en la grilla de la Biblioteca (GOZS-1395). */
export const LOTE_EJERCICIOS_BIBLIOTECA = 48;
/**
 * Umbral máximo de ejercicios activos para animar el filtro con `<ViewTransition>` por tarjeta.
 * Con listas cortas (≤ 48, como GOZS-1377) todas las tarjetas caben en el primer lote y animan;
 * con el catálogo v1.2 de 825 ejercicios evita capturar 1.650 límites en Chromium.
 */
export const UMBRAL_VIEW_TRANSITION_FILTRO = 48;

/** Solo el filtro anima las tarjetas: al cambiar de pestaña o de sección quedan quietas. */
const VT_FILTRO = { [TIPO_FILTRO]: "s-vt-filtro", default: "none" } as const;

function cambiarFiltro(aplicar: () => void, animar: boolean) {
  if (!animar) {
    aplicar();
    return;
  }
  React.startTransition(() => {
    addTransitionType(TIPO_FILTRO);
    aplicar();
  });
}

function parseMusculosInput(input: string): string[] {
  if (!input) return [];
  return input
    .split(",")
    .map((m) => m.trim())
    .filter((m) => m.length > 0);
}

export function EjerciciosLibraryTab({
  ejercicios,
  ejerciciosEnRutina,
  currentUserId = null,
  isNuevoOpen = false,
  onOpenNuevoChange,
  onEjercicioCreated,
  onEjercicioUpdated,
  onEjercicioDeleted,
  onRecargar,
  ejerciciosError,
  cargando = false,
  buscarPagina,
  puedeEditar,
}: EjerciciosLibraryTabProps) {
  const modoServidor = typeof buscarPagina === "function";
  const coachIdRef = React.useRef<string | null>(currentUserId);
  React.useEffect(() => {
    if (currentUserId) {
      coachIdRef.current = currentUserId;
      return;
    }
    try {
      // OPT-11 (c): identidad ya validada en esta carga, sin otro `GET /auth/v1/user`.
      void idUsuarioValidado(createClient()).then((uid) => {
        if (uid) coachIdRef.current = uid;
      });
    } catch {
      // en tests sin auth mockeado se conserva null
    }
  }, [currentUserId]);

  const [reintentando, setReintentando] = React.useState(false);
  const handleReintentar = async () => {
    if (!onRecargar || reintentando) return;
    setReintentando(true);
    try {
      await onRecargar();
    } finally {
      setReintentando(false);
    }
  };
  const [busqueda, setBusqueda] = React.useState("");
  const [grupoMuscular, setGrupoMuscular] = React.useState("Todos");
  const [bloqueFiltro, setBloqueFiltro] = React.useState("");
  const [familiaFiltro, setFamiliaFiltro] = React.useState("");
  const [equipamientoFiltro, setEquipamientoFiltro] = React.useState("");
  const [nivelFiltro, setNivelFiltro] = React.useState("");
  const [molestiaExcluida, setMolestiaExcluida] = React.useState("");
  const [soloUnilateral, setSoloUnilateral] = React.useState(false);
  const [soloAltoRendimiento, setSoloAltoRendimiento] = React.useState(false);
  const [soloBarra, setSoloBarra] = React.useState(false);
  const [limiteVisible, setLimiteVisible] = React.useState(LOTE_EJERCICIOS_BIBLIOTECA);

  // GOZS-1501: modo servidor (pestaña Ejercicios). La página se pide a la RPC con los filtros vigentes;
  // una respuesta vieja (filtros ya cambiados) se descarta por número de pedido.
  const [principales, setPrincipales] = React.useState<FiltrosPrincipales>(FILTROS_PRINCIPALES_VACIOS);
  const [pagina, setPagina] = React.useState<{ items: Ejercicio[]; total: number } | null>(null);
  const [facetas, setFacetas] = React.useState<BloqueFaceta[]>([]);
  const [paginaCargando, setPaginaCargando] = React.useState(false);
  const [paginaError, setPaginaError] = React.useState<string | null>(null);
  const [recargaPagina, setRecargaPagina] = React.useState(0);
  const pedidoRef = React.useRef(0);
  const filtrosServidor = React.useMemo<FiltrosBiblioteca>(
    () => ({
      busqueda,
      bloque: principales.bloque,
      patron: principales.patron,
      enfoque: principales.enfoque,
      grupo: grupoMuscular !== "Todos" ? grupoMuscular : null,
      equipamiento: equipamientoFiltro || null,
    }),
    [busqueda, principales, grupoMuscular, equipamientoFiltro],
  );
  const pedirPagina = React.useCallback(
    async (offset: number) => {
      if (!buscarPagina) return;
      const pedido = ++pedidoRef.current;
      setPaginaCargando(true);
      setPaginaError(null);
      try {
        const res = await buscarPagina(filtrosServidor, offset);
        if (pedido !== pedidoRef.current) return;
        setFacetas(res.facetas);
        setPagina((prev) =>
          offset > 0 && prev ? { items: [...prev.items, ...res.items], total: res.total } : { items: res.items, total: res.total },
        );
      } catch (err) {
        if (pedido !== pedidoRef.current) return;
        setPaginaError(MSG_ERROR_PAGINA);
        void reportarErrorApp({
          contexto: "coach.ejercicios.biblioteca",
          mensajeHumano: MSG_ERROR_PAGINA,
          error: err,
          payloadResumen: { offset },
        });
      } finally {
        if (pedido === pedidoRef.current) setPaginaCargando(false);
      }
    },
    [buscarPagina, filtrosServidor],
  );
  React.useEffect(() => {
    if (!buscarPagina) return;
    void pedirPagina(0);
  }, [buscarPagina, pedirPagina, recargaPagina]);

  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editingEjercicio, setEditingEjercicio] = React.useState<Ejercicio | null>(null);

  // Campos del formulario
  const [nombre, setNombre] = React.useState("");
  const [musculos, setMusculos] = React.useState<string[]>([]);
  const [musculosSecundarios, setMusculosSecundarios] = React.useState("");
  const [urlVideo, setUrlVideo] = React.useState("");
  const [urlVideo2, setUrlVideo2] = React.useState("");
  const [comentario, setComentario] = React.useState("");
  const [usaBarra, setUsaBarra] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  const [deleteDialogOpen, setDeleteDialogOpen] = React.useState(false);
  const [deletingEjercicio, setDeletingEjercicio] = React.useState<Ejercicio | null>(null);
  const [usoAlBorrar, setUsoAlBorrar] = React.useState<{ id: string; cantidad: number } | null>(null);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);
  const [eliminando, setEliminando] = React.useState(false);
  const handleDeleteDialogOpenChange = (open: boolean) => {
    if (eliminando) return;
    setDeleteError(null);
    setDeleteDialogOpen(open);
  };

  // Estado del Diálogo de Preview de Video (Modal manual / mobile)
  const [videoPreviewEjercicio, setVideoPreviewEjercicio] = React.useState<Ejercicio | null>(null);
  const [visorVideoSlot, setVisorVideoSlot] = React.useState<1 | 2>(1);
  /** Tarjeta de la que salió el visor: a ella vuelve al cerrar (fila 15). */
  const [heroId, setHeroId] = React.useState<string | null>(null);
  const abrirVisor = (ej: Ejercicio) => {
    // Fuera de la Transition: la captura vieja ya tiene que ver la tarjeta marcada.
    setHeroId(ej.id);
    setVisorVideoSlot(1);
    React.startTransition(() => {
      addTransitionType(TIPO_VISOR);
      setVideoPreviewEjercicio(ej);
    });
  };
  const cerrarVisor = () => {
    React.startTransition(() => {
      addTransitionType(TIPO_VISOR);
      setVideoPreviewEjercicio(null);
    });
  };

  // Estado del Panel Fijo de Video Preview con Hover (Master-Detail desktop)
  const [hoveredVideoEjercicio, setHoveredVideoEjercicio] = React.useState<Ejercicio | null>(null);
  const [pinnedEjercicio, setPinnedEjercicio] = React.useState<Ejercicio | null>(null);
  const [isPlayingInPanel, setIsPlayingInPanel] = React.useState(false);

  const activePreview = pinnedEjercicio || hoveredVideoEjercicio;
  const activeThumbnailUrl = activePreview?.url_video
    ? getYouTubeThumbnailUrl(activePreview.url_video)
    : null;

  const handleCardMouseEnter = (ej: Ejercicio) => {
    const hasVid = Boolean(ej.url_video && extractYouTubeVideoId(ej.url_video));
    if (hasVid) {
      setPinnedEjercicio(null);
      setIsPlayingInPanel(false);
      setHoveredVideoEjercicio(ej);
    } else {
      setPinnedEjercicio(null);
      setIsPlayingInPanel(false);
      setHoveredVideoEjercicio(null);
    }
  };

  const handleCardMouseLeave = (_ej: Ejercicio) => {
    if (!pinnedEjercicio) {
      setHoveredVideoEjercicio(null);
    }
  };

  const handleListMouseLeave = () => {
    if (!pinnedEjercicio) {
      setHoveredVideoEjercicio(null);
    }
  };

  // Sincronizar trigger externo para 'Nuevo ejercicio'
  React.useEffect(() => {
    if (isNuevoOpen) {
      handleOpenCreate();
      onOpenNuevoChange?.(false);
    }
  }, [isNuevoOpen, onOpenNuevoChange]);

  const familiasDisponibles = React.useMemo(
    () => obtenerFamiliasDisponibles(ejercicios, bloqueFiltro || null),
    [ejercicios, bloqueFiltro],
  );

  const hayFiltrosActivos = Boolean(
    busqueda ||
      principales.bloque !== null ||
      principales.enfoque ||
      grupoMuscular !== "Todos" ||
      bloqueFiltro ||
      familiaFiltro ||
      equipamientoFiltro ||
      nivelFiltro ||
      molestiaExcluida ||
      soloUnilateral ||
      soloAltoRendimiento ||
      soloBarra,
  );

  const filteredEjercicios = React.useMemo(() => {
    return filtrarCatalogoEjercicios(ejercicios, {
      busqueda,
      grupoMuscular,
      bloque: bloqueFiltro || null,
      familia: familiaFiltro || null,
      equipamiento: equipamientoFiltro || null,
      nivel: nivelFiltro || null,
      excluirMolestia: molestiaExcluida || null,
      soloUnilateral,
      soloAltoRendimiento,
      soloBarra,
      incluirArchivados: false,
    });
  }, [
    ejercicios,
    busqueda,
    grupoMuscular,
    bloqueFiltro,
    familiaFiltro,
    equipamientoFiltro,
    nivelFiltro,
    molestiaExcluida,
    soloUnilateral,
    soloAltoRendimiento,
    soloBarra,
  ]);

  const totalActivos = React.useMemo(
    () => ejercicios.filter((e) => !esEjercicioArchivado(e)).length,
    [ejercicios],
  );
  const animarFiltro = totalActivos <= UMBRAL_VIEW_TRANSITION_FILTRO;

  const aplicarFiltro = (aplicar: () => void) => {
    cambiarFiltro(() => {
      setLimiteVisible(LOTE_EJERCICIOS_BIBLIOTECA);
      if (!animarFiltro) setHeroId(null);
      aplicar();
    }, animarFiltro);
  };

  const handleBusquedaChange = (valor: string) => {
    setBusqueda(valor);
    setLimiteVisible(LOTE_EJERCICIOS_BIBLIOTECA);
  };

  const limpiarFiltros = () =>
    aplicarFiltro(() => {
      setBusqueda("");
      setGrupoMuscular("Todos");
      setBloqueFiltro("");
      setFamiliaFiltro("");
      setEquipamientoFiltro("");
      setNivelFiltro("");
      setMolestiaExcluida("");
      setSoloUnilateral(false);
      setSoloAltoRendimiento(false);
      setSoloBarra(false);
      setPrincipales(FILTROS_PRINCIPALES_VACIOS);
    });

  const ejerciciosVisibles = React.useMemo(
    () => (modoServidor ? pagina?.items ?? [] : filteredEjercicios.slice(0, limiteVisible)),
    [modoServidor, pagina, filteredEjercicios, limiteVisible],
  );
  /** Total que coincide con los filtros: en modo servidor lo cuenta la RPC. */
  const totalFiltrado = modoServidor ? pagina?.total ?? 0 : filteredEjercicios.length;
  const restantes = Math.max(0, totalFiltrado - ejerciciosVisibles.length);
  const mostrarMas = () => {
    if (modoServidor) void pedirPagina(ejerciciosVisibles.length);
    else setLimiteVisible((prev) => prev + LOTE_EJERCICIOS_BIBLIOTECA);
  };

  const sugerenciasOficiales = React.useMemo(() => {
    if (editingEjercicio || !dialogOpen) return [];
    return buscarCoincidenciasOficiales(nombre, ejercicios, 4);
  }, [editingEjercicio, dialogOpen, nombre, ejercicios]);

  const visorRelaciones = React.useMemo(
    () =>
      videoPreviewEjercicio
        ? resolverRelacionesEjercicio(videoPreviewEjercicio, ejercicios)
        : { regresiones: [], progresiones: [] },
    [videoPreviewEjercicio, ejercicios],
  );

  const conteoUso = React.useMemo(() => {
    const mapa = new Map<string, number>();
    for (const er of ejerciciosEnRutina) {
      mapa.set(er.ejercicio_id, (mapa.get(er.ejercicio_id) ?? 0) + 1);
    }
    return mapa;
  }, [ejerciciosEnRutina]);

  const handleOpenCreate = () => {
    setEditingEjercicio(null);
    setNombre("");
    setMusculos([]);
    setMusculosSecundarios("");
    setUrlVideo("");
    setUrlVideo2("");
    setComentario("");
    setUsaBarra(false);
    setFormError(null);
    setDialogOpen(true);
  };

  const handleOpenEdit = (ej: Ejercicio) => {
    setEditingEjercicio(ej);
    setNombre(ej.nombre);
    setMusculos(ej.musculos_principales || []);
    setMusculosSecundarios((ej.musculos_secundarios || []).join(", "));
    setUrlVideo(ej.url_video || "");
    setUrlVideo2(ej.url_video_2 || "");
    setComentario(ej.comentario || "");
    setUsaBarra(ej.usa_barra === true);
    setFormError(null);
    setDialogOpen(true);
  };

  const handleOpenDelete = (ej: Ejercicio) => {
    setDeletingEjercicio(ej);
    setDeleteError(null);
    setDeleteDialogOpen(true);
    // OPT-15 (GOZS-1667): el árbol de rutinas ya no está entero en memoria; el uso se cuenta en la base
    // al pedir el borrado (decisión del PM en GOZS-1658). Si la consulta falla, queda el conteo local.
    setUsoAlBorrar(null);
    void (async () => {
      try {
        const supabase = createClient();
        if (!supabase || typeof supabase.from !== "function") return;
        const { count, error } = await supabase
          .from("ejercicios_en_rutina")
          .select("id", { count: "exact", head: true })
          .eq("ejercicio_id", ej.id);
        if (!error && typeof count === "number") setUsoAlBorrar({ id: ej.id, cantidad: count });
      } catch {
        // Sin red: el borrado igual lo frena la FK si el ejercicio está en una rutina.
      }
    })();
  };

  /** G12: el fallo real queda visible en el diálogo (que sigue abierto) y reportado, sin mutar la lista local. */
  const reportarFalloGuardado = (error: unknown, payloadResumen: Record<string, unknown>) => {
    setFormError(MSG_ERROR_GUARDAR);
    void reportarErrorApp({
      contexto: "coach.ejercicios.guardar",
      mensajeHumano: MSG_ERROR_GUARDAR,
      error,
      payloadResumen,
    });
  };

  const handleSaveEjercicio = async (e?: React.SyntheticEvent) => {
    if (e && typeof e.preventDefault === "function") {
      e.preventDefault();
    }
    if (isSubmitting) return;
    const nombreTrim = nombre.trim();
    if (!nombreTrim) {
      setFormError("El nombre del ejercicio es obligatorio.");
      return;
    }

    setIsSubmitting(true);
    setFormError(null);

    const musculosPrincipalesArray = musculos;
    const musculosSecundariosArray = parseMusculosInput(musculosSecundarios);
    const videoTrim = urlVideo.trim() || null;
    const video2Trim = urlVideo2.trim() || null;
    const comentarioTrim = comentario.trim() || null;
    const nowIso = new Date().toISOString();

    try {
      if (editingEjercicio) {
        const actualizado: Ejercicio = {
          ...editingEjercicio,
          nombre: nombreTrim,
          musculos_principales: musculosPrincipalesArray,
          musculos_secundarios: musculosSecundariosArray,
          url_video: videoTrim,
          url_video_2: video2Trim,
          comentario: comentarioTrim,
          usa_barra: usaBarra,
          updated_at: nowIso,
        };

        try {
          const supabase = createClient();
          if (supabase && typeof supabase.from === "function") {
            const { data: filas, error: sbError } = await supabase
              .from("ejercicios")
              .update({
                nombre: actualizado.nombre,
                musculos_principales: actualizado.musculos_principales,
                musculos_secundarios: actualizado.musculos_secundarios,
                url_video: actualizado.url_video,
                url_video_2: actualizado.url_video_2,
                comentario: actualizado.comentario,
                usa_barra: usaBarra,
                updated_at: actualizado.updated_at,
              })
              .eq("id", editingEjercicio.id)
              .select("id");

            if (sbError) throw sbError;
            if (!Array.isArray(filas) || filas.length === 0) {
              setFormError(MSG_SIN_PERMISO_EDITAR);
              return;
            }
          }
        } catch (sbErr) {
          reportarFalloGuardado(sbErr, { operacion: "update", ejercicio_id: editingEjercicio.id });
          return;
        }

        onEjercicioUpdated?.(actualizado);
      } else {
        const nuevoId = crypto.randomUUID();
        const nuevo: Ejercicio = {
          id: nuevoId,
          nombre: nombreTrim,
          musculos_principales: musculosPrincipalesArray,
          musculos_secundarios: musculosSecundariosArray,
          url_video: videoTrim,
          url_video_2: video2Trim,
          comentario: comentarioTrim,
          usa_barra: usaBarra,
          creado_por: currentUserId ?? coachIdRef.current ?? null,
          archivado: false,
          created_at: nowIso,
          updated_at: nowIso,
        };

        try {
          const supabase = createClient();
          if (supabase && typeof supabase.from === "function") {
            const { error: sbError } = await supabase.from("ejercicios").insert(nuevo);
            if (sbError) throw sbError;
          }
        } catch (sbErr) {
          reportarFalloGuardado(sbErr, { operacion: "insert" });
          return;
        }

        onEjercicioCreated?.(nuevo);
      }

      setDialogOpen(false);
      if (modoServidor) setRecargaPagina((n) => n + 1);
      if (onRecargar) {
        void onRecargar();
      }
    } catch (err: any) {
      setFormError(err?.message || "Ocurrió un error al guardar el ejercicio.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmarEliminar = async () => {
    if (!deletingEjercicio || eliminando) return;
    if (deletingEnUsoCount > 0) {
      // Bloqueado: en uso
      return;
    }

    setDeleteError(null);
    setEliminando(true);
    try {
      try {
        const supabase = createClient();
        if (supabase && typeof supabase.from === "function") {
          const { data: filas, error: sbError } = await supabase
            .from("ejercicios")
            .delete()
            .eq("id", deletingEjercicio.id)
            .select("id");
          if (sbError) throw sbError;
          if (!Array.isArray(filas) || filas.length === 0) {
            setDeleteError(MSG_SIN_PERMISO_ELIMINAR);
            return;
          }
        }
      } catch (sbErr) {
        setDeleteError(MSG_ERROR_ELIMINAR);
        void reportarErrorApp({
          contexto: "coach.ejercicios.eliminar",
          mensajeHumano: MSG_ERROR_ELIMINAR,
          error: sbErr,
          payloadResumen: { ejercicio_id: deletingEjercicio.id },
        });
        return;
      }

      onEjercicioDeleted?.(deletingEjercicio.id);
      setDeleteDialogOpen(false);
      setDeletingEjercicio(null);
      if (modoServidor) setRecargaPagina((n) => n + 1);
      if (onRecargar) {
        void onRecargar();
      }
    } catch (err: any) {
      console.error("Error al eliminar ejercicio:", err);
    } finally {
      setEliminando(false);
    }
  };

  const deletingEnUsoCount = deletingEjercicio
    ? Math.max(
        conteoUso.get(deletingEjercicio.id) ?? 0,
        usoAlBorrar?.id === deletingEjercicio.id ? usoAlBorrar.cantidad : 0,
      )
    : 0;

  return (
    <div className="space-y-4" data-testid="ejercicios-library-tab">
      {/* Barra de Filtros: Búsqueda y Fichas de Grupos Musculares */}
      <div
        className="flex flex-col gap-3 border-b border-border pb-4"
        data-testid="ejercicios-filters-container"
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          {/* Fichas de filtro por grupo muscular (R6: se desplazan dentro de su contenedor) */}
          {!modoServidor && (
          <div className="s-desplaza w-full min-w-0 py-0.5 sm:w-auto">
            <div
              className="flex w-max items-center gap-1.5"
              data-testid="ejercicios-musculo-filter"
            >
              {["Todos", ...GRUPOS_MUSCULARES_MACRO_V12].map((grupo) => {
                const isSelected = grupoMuscular === grupo;
                const slug = tagToSlug(grupo);
                return (
                  <ChipButton
                    key={grupo}
                    onClick={() => aplicarFiltro(() => setGrupoMuscular(grupo))}
                    data-testid={`filtro-musculo-${slug}`}
                    pressed={isSelected}
                  >
                    {grupo}
                  </ChipButton>
                );
              })}
              <ChipButton
                onClick={() => aplicarFiltro(() => setSoloBarra((v) => !v))}
                data-testid="filtro-barra"
                pressed={soloBarra}
              >
                Barra
              </ChipButton>
              <ChipButton
                onClick={() => aplicarFiltro(() => setSoloUnilateral((v) => !v))}
                data-testid="filtro-unilateral"
                pressed={soloUnilateral}
              >
                Unilateral
              </ChipButton>
              <ChipButton
                onClick={() => aplicarFiltro(() => setSoloAltoRendimiento((v) => !v))}
                data-testid="filtro-alto-rendimiento"
                pressed={soloAltoRendimiento}
              >
                Alto rendimiento
              </ChipButton>
            </div>
          </div>
          )}

          {/* Búsqueda y botón de acción */}
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <StudioInput
              busqueda
              className="w-full sm:w-64"
              value={busqueda}
              onValueChange={handleBusquedaChange}
              placeholder="Buscar por nombre, alias o código..."
              aria-label="Buscar ejercicios"
              data-testid="search-ejercicios-input"
            >
            <SearchInput
              className="w-full sm:w-64"
              value={busqueda}
              onChange={(e) => handleBusquedaChange(e.target.value)}
              onClear={() => handleBusquedaChange("")}
              placeholder="Buscar por nombre, alias o código..."
              aria-label="Buscar ejercicios"
              data-testid="search-ejercicios-input"
            />
            </StudioInput>
            <StudioButton className="shrink-0" onClick={handleOpenCreate} data-testid="btn-nuevo-ejercicio">
              <Plus className="s-ic s-ic-16" aria-hidden="true" />
              Nuevo ejercicio
            </StudioButton>
          </div>
        </div>

        {modoServidor && (
          <>
            {/* GOZS-1501: principales patrón y enfoque; secundarios grupo muscular y equipamiento. */}
            <FiltrosPrincipalesEjercicios
              facetas={facetas}
              valor={principales}
              onChange={(v) => setPrincipales(v)}
              testIdPrefix="biblioteca"
            />
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4" data-testid="biblioteca-secundarios">
              <Select
                size="sm"
                aria-label="Filtrar por grupo muscular"
                value={grupoMuscular === "Todos" ? "" : grupoMuscular}
                onChange={(e) => setGrupoMuscular(e.target.value || "Todos")}
                placeholder="Todos los grupos musculares"
                options={GRUPOS_MUSCULARES_MACRO_V12}
                data-testid="biblioteca-filtro-grupo"
              />
              <Select
                size="sm"
                aria-label="Filtrar por equipamiento"
                value={equipamientoFiltro}
                onChange={(e) => setEquipamientoFiltro(e.target.value)}
                placeholder="Todo el equipamiento"
                options={EQUIPAMIENTO_TAGS_V12}
                data-testid="biblioteca-filtro-equipamiento"
              />
            </div>
          </>
        )}

        {/* Filtros avanzados v1.2: bloque, familia, equipamiento (12), nivel y exclusión por molestia */}
        {!modoServidor && (
        <div
          className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5"
          data-testid="ejercicios-filtros-v12"
        >
          <Select
            size="sm"
            aria-label="Filtrar por bloque"
            value={bloqueFiltro}
            onChange={(e) =>
              aplicarFiltro(() => {
                setBloqueFiltro(e.target.value);
                setFamiliaFiltro("");
              })
            }
            placeholder="Todos los bloques (11)"
            options={BLOQUES_CATALOGO_V12.map((b) => ({
              value: String(b.num),
              label: `${b.num}. ${b.nombre}`,
            }))}
            data-testid="filtro-bloque"
          />
          <Select
            size="sm"
            aria-label="Filtrar por familia"
            value={familiaFiltro}
            onChange={(e) => aplicarFiltro(() => setFamiliaFiltro(e.target.value))}
            placeholder="Todas las familias"
            options={familiasDisponibles}
            data-testid="filtro-familia"
          />
          <Select
            size="sm"
            aria-label="Filtrar por equipamiento"
            value={equipamientoFiltro}
            onChange={(e) => aplicarFiltro(() => setEquipamientoFiltro(e.target.value))}
            placeholder="Todo el equipamiento (12)"
            options={EQUIPAMIENTO_TAGS_V12}
            data-testid="filtro-equipamiento"
          />
          <Select
            size="sm"
            aria-label="Filtrar por nivel"
            value={nivelFiltro}
            onChange={(e) => aplicarFiltro(() => setNivelFiltro(e.target.value))}
            placeholder="Todos los niveles"
            options={NIVELES_CATALOGO_V12}
            data-testid="filtro-nivel"
          />
          <Select
            size="sm"
            aria-label="Excluir ejercicios según molestia"
            value={molestiaExcluida}
            onChange={(e) => aplicarFiltro(() => setMolestiaExcluida(e.target.value))}
            placeholder="Sin exclusión por molestia"
            options={MOLESTIAS_EXCLUSION_V12.map((m) => ({
              value: m,
              label: `Excluir: ${m}`,
            }))}
            data-testid="filtro-excluir-molestia"
          />
        </div>
        )}
      </div>

      {/* Listado de Ejercicios */}
      {modoServidor && paginaError && !pagina ? (
        <div role="alert" className="s-vacio" data-testid="ejercicios-load-error">
          <span className="s-vacio__ic s-c-error">
            <AlertTriangle className="s-ic s-ic-24" aria-hidden="true" />
          </span>
          <h3 className="s-vacio__titulo">No se pudo cargar la biblioteca de ejercicios</h3>
          <p className="s-vacio__texto">{paginaError} Revisá tu conexión e intentá de nuevo.</p>
          <div className="s-vacio__accion">
            <StudioButton
              size="sm"
              variant="outline"
              onClick={() => setRecargaPagina((n) => n + 1)}
              loading={paginaCargando}
              data-testid="btn-reintentar-carga-ejercicios"
            >
              Reintentar
            </StudioButton>
          </div>
        </div>
      ) : modoServidor && !pagina ? (
        <p role="status" className="s-t-sec text-muted-foreground" data-testid="ejercicios-cargando">
          Cargando ejercicios…
        </p>
      ) : !modoServidor && ejerciciosError && ejercicios.length === 0 ? (
        <div role="alert" className="s-vacio" data-testid="ejercicios-load-error">
          <span className="s-vacio__ic s-c-error">
            <AlertTriangle className="s-ic s-ic-24" aria-hidden="true" />
          </span>
          <h3 className="s-vacio__titulo">No se pudo cargar la biblioteca de ejercicios</h3>
          <p className="s-vacio__texto">{ejerciciosError} Revisá tu conexión e intentá de nuevo.</p>
          {onRecargar && (
            <div className="s-vacio__accion">
              <StudioButton
                size="sm"
                variant="outline"
                onClick={() => void handleReintentar()}
                loading={reintentando}
                data-testid="btn-reintentar-carga-ejercicios"
              >
                {reintentando && <Loader2 className="s-ic s-ic-16 animate-spin" aria-hidden="true" />}
                {reintentando ? "Reintentando…" : "Reintentar"}
              </StudioButton>
            </div>
          )}
        </div>
      ) : !modoServidor && cargando && ejercicios.length === 0 ? (
        <p role="status" className="s-t-sec text-muted-foreground" data-testid="ejercicios-cargando">
          Cargando ejercicios…
        </p>
      ) : totalFiltrado === 0 ? (
        <EmptyState
          icon={<Search className="s-ic s-ic-24" aria-hidden="true" />}
          title="No se encontraron ejercicios"
          description={
            hayFiltrosActivos
              ? "No hay ejercicios que coincidan con los filtros aplicados. Podés limpiar la búsqueda o ajustar los filtros."
              : "Todavía no hay ejercicios en el catálogo maestro. Podés comenzar agregando el primero."
          }
          action={
            <div className="flex justify-center gap-2">
              {hayFiltrosActivos && (
                <StudioButton
                  variant="outline"
                  size="sm"
                  onClick={limpiarFiltros}
                  data-testid="btn-limpiar-filtros-ejercicios"
                >
                  Limpiar filtros
                </StudioButton>
              )}
              <StudioButton size="sm" onClick={handleOpenCreate} data-testid="btn-crear-primer-ejercicio">
                <Plus className="s-ic s-ic-16" aria-hidden="true" />
                Nuevo ejercicio
              </StudioButton>
            </div>
          }
          data-testid="empty-state-ejercicios"
        />
      ) : (
        <div className="s-maestro">
          {/* Lista de ejercicios */}
          <div className="w-full min-w-0">
            <div
              className="mb-3 flex flex-wrap items-center justify-between gap-2"
              data-testid="ejercicios-resumen-conteo"
            >
              <p className="s-t-sec text-muted-foreground" data-testid="ejercicios-conteo">
                {restantes > 0
                  ? hayFiltrosActivos
                    ? `Mostrando ${ejerciciosVisibles.length} de ${totalFiltrado} ejercicios filtrados (${totalActivos} activos)`
                    : `Mostrando ${ejerciciosVisibles.length} de ${totalFiltrado} ejercicios`
                  : hayFiltrosActivos
                    ? `${totalFiltrado} ${totalFiltrado === 1 ? "ejercicio" : "ejercicios"} de ${totalActivos} activos`
                    : `${totalFiltrado} ${totalFiltrado === 1 ? "ejercicio" : "ejercicios"}`}
              </p>
              {hayFiltrosActivos && (
                <StudioButton
                  variant="ghost"
                  size="sm"
                  onClick={limpiarFiltros}
                  data-testid="btn-limpiar-filtros-ejercicios"
                >
                  Limpiar filtros
                </StudioButton>
              )}
            </div>

            <div
              className="grid grid-cols-1 gap-4 sm:grid-cols-2 2xl:grid-cols-3"
              data-testid="ejercicios-list"
              data-vt-filtro={animarFiltro ? "true" : "false"}
              onMouseLeave={handleListMouseLeave}
            >
              {ejerciciosVisibles.map((ej) => {
                const cantEnUso = conteoUso.get(ej.id) ?? 0;
                const tieneVideo = Boolean(ej.url_video && extractYouTubeVideoId(ej.url_video));
                const isSelectedInPreview = activePreview?.id === ej.id;

                const enVisor = videoPreviewEjercicio?.id === ej.id;
                const nombre = (
                  <h4 data-testid={`ejercicio-nombre-${ej.id}`} className="s-t-bs text-foreground">
                    {ej.nombre}
                  </h4>
                );

                const tarjeta = (
                  <Card
                    key={ej.id}
                    selected={isSelectedInPreview}
                    data-testid={`ejercicio-card-${ej.id}`}
                    data-vt-visor={heroId === ej.id && !videoPreviewEjercicio ? "" : undefined}
                    onMouseEnter={() => handleCardMouseEnter(ej)}
                    onMouseLeave={() => handleCardMouseLeave(ej)}
                    // Con el menú «⋯» abierto la tarjeta sube: si no, la tarjeta de abajo tapa el menú.
                    className="s-cambia relative flex flex-col justify-between p-4 has-[[aria-expanded=true]]:z-20"
                  >
                    <div>
                      <div className="mb-2.5 flex items-start justify-between gap-2">
                        {/* Fila 15: mientras el visor está abierto el nombre vive allá; al cerrar vuelve acá. */}
                        {enVisor || (!animarFiltro && heroId !== ej.id) ? (
                          nombre
                        ) : (
                          <ViewTransition name={`ej-nombre-${nombreVt(ej.id)}`} share="s-vt-compartido" default="none">
                            {nombre}
                          </ViewTransition>
                        )}
                        {cantEnUso > 0 && (
                          <Chip
                            data-testid={`ejercicio-uso-${ej.id}`}
                            className="shrink-0"
                            title={`En uso en ${cantEnUso} rutina(s)`}
                          >
                            En {cantEnUso} {cantEnUso === 1 ? "rutina" : "rutinas"}
                          </Chip>
                        )}
                      </div>

                      {/* Fichas de código, propio y músculos */}
                      <div
                        className="mb-2.5 flex flex-wrap items-center gap-1"
                        data-testid={`ejercicio-musculos-${ej.id}`}
                      >
                        {ej.codigo && (
                          <Chip variant="outline" className="font-mono" data-testid={`ejercicio-codigo-${ej.id}`}>
                            {ej.codigo}
                          </Chip>
                        )}
                        {esEjercicioPropio(ej) && (
                          <Chip
                            variant="warning"
                            icon={<AlertCircle className="s-ic s-ic-16" aria-hidden="true" />}
                            title={TEXTO_EJERCICIO_PROPIO}
                            data-testid={`indicador-propio-${ej.id}`}
                          >
                            (!) {TEXTO_EJERCICIO_PROPIO}
                          </Chip>
                        )}
                        {ej.nivel && <Chip variant="outline">{ej.nivel}</Chip>}
                        {(ej.musculos_principales || []).map((m, idx) => (
                          <Chip key={idx}>{m}</Chip>
                        ))}
                        {ej.usa_barra === true && (
                          <Chip data-testid={`ejercicio-barra-${ej.id}`}>Barra</Chip>
                        )}
                        {(ej.musculos_secundarios || []).map((m, idx) => (
                          <Chip key={`sec-${idx}`} variant="outline">
                            {m}
                          </Chip>
                        ))}
                      </div>

                      {/* Comentario o descripción */}
                      {ej.comentario && (
                        <p className="s-t-sec mb-3 line-clamp-2 text-muted-foreground">{ej.comentario}</p>
                      )}
                    </div>

                    {/* Pie con Video y Acciones */}
                    <div className="mt-2 flex items-center justify-between gap-2 border-t border-border pt-3">
                      <div>
                        {tieneVideo ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => abrirVisor(ej)}
                            data-testid={`btn-preview-video-${ej.id}`}
                          >
                            <Video className="s-ic s-ic-16" aria-hidden="true" />
                            Video YouTube
                          </Button>
                        ) : (
                          <span className="s-t-sec text-subtle-foreground">Sin video</span>
                        )}
                      </div>

                      {/* Editar y Eliminar van en un menú «⋯»: como botones con texto no entraban en la
                          tarjeta angosta (tres columnas) y «Eliminar» quedaba fuera del borde. */}
                      {(!puedeEditar || puedeEditar(ej)) && (
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          className="s-icon-btn s-icon-btn--sm shrink-0"
                          aria-label={`Acciones para ${ej.nombre}`}
                          data-testid={`btn-acciones-ejercicio-${ej.id}`}
                        >
                          <MoreHorizontal className="s-ic s-ic-16" aria-hidden="true" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-44">
                          <DropdownMenuItem
                            onClick={() => handleOpenEdit(ej)}
                            data-testid={`btn-editar-ejercicio-${ej.id}`}
                            aria-label={`Editar ejercicio ${ej.nombre}`}
                          >
                            <Pencil className="s-ic s-ic-16" aria-hidden="true" />
                            Editar
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="destructive"
                            onClick={() => handleOpenDelete(ej)}
                            data-testid={`btn-eliminar-ejercicio-${ej.id}`}
                            aria-label={`Eliminar ejercicio ${ej.nombre}`}
                          >
                            <Trash2 className="s-ic s-ic-16" aria-hidden="true" />
                            Eliminar
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                      )}
                    </div>
                  </Card>
                );

                return animarFiltro ? (
                  <ViewTransition key={ej.id} enter={VT_FILTRO} exit={VT_FILTRO} update={VT_FILTRO} default="none">
                    {tarjeta}
                  </ViewTransition>
                ) : (
                  tarjeta
                );
              })}
            </div>

            {restantes > 0 && (
              <div
                className="mt-4 flex flex-col items-center gap-2 border-t border-border pt-4 sm:flex-row sm:justify-between"
                data-testid="ejercicios-paginacion"
              >
                <span className="s-t-sec text-muted-foreground">
                  Mostrando {ejerciciosVisibles.length} de {totalFiltrado} ejercicios
                </span>
                <StudioButton
                  variant="outline"
                  size="sm"
                  onClick={mostrarMas}
                  loading={modoServidor && paginaCargando}
                  data-testid="btn-mostrar-mas-ejercicios"
                >
                  Mostrar más ({Math.min(LOTE_EJERCICIOS_BIBLIOTECA, restantes)} de {restantes} restantes)
                </StudioButton>
              </div>
            )}
          </div>

          {/* Panel fijo de Video Preview (maestro–detalle desde 1024) */}
          <aside
            className="sticky top-20 hidden lg:block"
            data-testid="video-preview-sidebar"
            aria-label="Panel de previsualización de video"
          >
            {activePreview ? (
              <Card
                key={activePreview.id}
                className="s-cambia space-y-3 p-4"
                data-testid="video-preview-active-content"
              >
                <div className="flex items-center justify-between border-b border-border pb-2.5">
                  <div className="s-t-label flex items-center gap-1.5 text-muted-foreground">
                    <Video className="s-ic s-ic-16" aria-hidden="true" />
                    <span>Vista previa técnica</span>
                  </div>
                  {isPlayingInPanel && (
                    <Chip variant="success" dot>
                      Reproduciendo
                    </Chip>
                  )}
                </div>

                <div>
                  <h3 data-testid="video-preview-title" className="s-t-bs line-clamp-1 text-foreground">
                    {activePreview.nombre}
                  </h3>
                  <div className="mt-1.5 flex flex-wrap gap-1" data-testid="video-preview-muscles">
                    {(activePreview.musculos_principales || []).map((m, idx) => (
                      <Chip key={`prev-p-${idx}`}>{m}</Chip>
                    ))}
                    {(activePreview.musculos_secundarios || []).map((m, idx) => (
                      <Chip key={`prev-s-${idx}`} variant="outline">
                        {m}
                      </Chip>
                    ))}
                  </div>
                </div>

                {/* Visor Multimedia (K51) */}
                {isPlayingInPanel && activePreview.url_video ? (
                  <VideoFrame>
                    <iframe
                      src={getYouTubeEmbedUrl(activePreview.url_video)!}
                      title={`Video de técnica para ${activePreview.nombre}`}
                      className="absolute inset-0 h-full w-full border-0"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                      data-testid="video-preview-iframe"
                    />
                    <StudioIconButton
                      variant="outline"
                      onClick={() => {
                        setIsPlayingInPanel(false);
                        setPinnedEjercicio(null);
                      }}
                      className="s-video__detener"
                      aria-label="Detener"
                      data-testid="btn-stop-preview-video"
                    >
                      <X className="s-ic s-ic-16" aria-hidden="true" />
                    </StudioIconButton>
                  </VideoFrame>
                ) : activeThumbnailUrl ? (
                  <VideoFrame
                    caption={
                      <span className="inline-flex items-center gap-1">
                        <Video className="s-ic s-ic-16" aria-hidden="true" /> Clic para reproducir
                      </span>
                    }
                  >
                    <img
                      src={activeThumbnailUrl}
                      alt={`Portada de video para ${activePreview.nombre}`}
                      className="h-full w-full object-cover"
                      data-testid="video-preview-thumbnail"
                    />
                    <IconButton
                      shape="round"
                      onClick={() => {
                        setPinnedEjercicio(activePreview);
                        setIsPlayingInPanel(true);
                      }}
                      className="s-video__play"
                      data-testid="btn-play-preview-video"
                      aria-label={`Reproducir video de ${activePreview.nombre}`}
                    >
                      <Play className="s-ic s-ic-24" aria-hidden="true" />
                    </IconButton>
                  </VideoFrame>
                ) : (
                  <VideoFrame empty emptyText="Sin video disponible" />
                )}

                {/* Biomecánica principal */}
                {activePreview.comentario && (
                  <div className="s-bloque space-y-1" data-testid="video-preview-comentario">
                    <span className="s-t-label block text-foreground">Biomecánica y ejecución</span>
                    <p className="s-t-sec line-clamp-4 whitespace-pre-line text-muted-foreground">
                      {activePreview.comentario}
                    </p>
                  </div>
                )}

                {/* Acciones del preview */}
                <div className="flex items-center justify-end gap-1.5 border-t border-border pt-2">
                  <StudioButton
                    variant="ghost"
                    size="sm"
                    onClick={() => abrirVisor(activePreview)}
                    data-testid="btn-expand-modal-preview"
                  >
                    Ampliar visor
                  </StudioButton>
                  {(!puedeEditar || puedeEditar(activePreview)) && (
                    <StudioButton
                      variant="outline"
                      size="sm"
                      onClick={() => handleOpenEdit(activePreview)}
                      data-testid="btn-edit-from-preview"
                    >
                      <Pencil className="s-ic s-ic-16" aria-hidden="true" />
                      Editar
                    </StudioButton>
                  )}
                </div>
              </Card>
            ) : (
              <Card className="space-y-3 p-4" data-testid="video-preview-sidebar-container">
                <div className="s-t-label flex items-center gap-1.5 border-b border-border pb-2.5 text-muted-foreground">
                  <Video className="s-ic s-ic-16" aria-hidden="true" />
                  <span>Vista previa de técnica</span>
                </div>

                <EmptyState
                  size="compact"
                  bordered={false}
                  icon={<Video className="s-ic s-ic-24" aria-hidden="true" />}
                  title="Explorador de Video"
                  description="Pasa el cursor sobre cualquier ejercicio con video para ver su portada en HD y biomecánica sin salir del catálogo."
                  data-testid="video-preview-empty-state"
                />
              </Card>
            )}
          </aside>
        </div>
      )}

      {/* Diálogo Accesible para Crear o Editar ejercicio */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent layout="sections" aria-labelledby="dialog-ejercicio-titulo" data-testid="dialog-ejercicio">
          <form onSubmit={handleSaveEjercicio} className="contents">
            <DialogHeader>
              <DialogTitle id="dialog-ejercicio-titulo" data-testid="dialog-ejercicio-title">
                {editingEjercicio ? "Editar ejercicio" : "Nuevo ejercicio"}
              </DialogTitle>
              <DialogDescription>
                Completá los datos del ejercicio para el catálogo maestro de rutinas.
              </DialogDescription>
            </DialogHeader>

            <DialogBody className="space-y-4">
              <Field label="Nombre del ejercicio *" htmlFor="ejercicio-nombre">
                <Input
                  id="ejercicio-nombre"
                  type="text"
                  required
                  value={nombre}
                  onChange={(e) => setNombre(e.target.value)}
                  placeholder="Ej. Press Banca Plano, Sentadilla con Barra..."
                  data-testid="input-ejercicio-nombre"
                />
              </Field>

              {!editingEjercicio && (
                <p className="s-t-sec text-muted-foreground" data-testid="aviso-crear-ejercicio-propio">
                  (!) {TEXTO_EJERCICIO_PROPIO}
                </p>
              )}

              {sugerenciasOficiales.length > 0 && (
                <Alert
                  variant="warning"
                  icon={<AlertCircle className="s-ic s-ic-16" aria-hidden="true" />}
                  data-testid="sugerencias-biblioteca-oficial"
                >
                  <AlertTitle>Coincidencias en la biblioteca oficial</AlertTitle>
                  <AlertDescription>
                    <p className="mb-2">
                      Ya existen ejercicios oficiales similares. Te sugerimos usarlos en lugar de crear uno propio:
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {sugerenciasOficiales.map((sug) => (
                        <ChipButton
                          key={sug.id}
                          onClick={() => {
                            setDialogOpen(false);
                            abrirVisor(sug);
                          }}
                          data-testid={`sugerencia-oficial-${sug.codigo ?? sug.id}`}
                        >
                          {sug.codigo ? `${sug.codigo} · ` : ""}
                          {sug.nombre}
                        </ChipButton>
                      ))}
                    </div>
                  </AlertDescription>
                </Alert>
              )}

              <div className="s-field">
                <span id="ejercicio-musculos-label" className="s-field__rotulo">
                  Músculos principales
                </span>
                <div
                  role="group"
                  aria-labelledby="ejercicio-musculos-label"
                  data-testid="input-ejercicio-musculos"
                  className="flex flex-wrap gap-2"
                >
                  {GRUPOS_MUSCULARES_CATALOGO.filter((g) => g !== "Todos").map((grupo) => {
                    const activo = musculos.includes(grupo);
                    return (
                      <ChipButton
                        key={grupo}
                        pressed={activo}
                        data-testid={`chip-musculo-${tagToSlug(grupo)}`}
                        onClick={() =>
                          setMusculos((prev) =>
                            prev.includes(grupo) ? prev.filter((m) => m !== grupo) : [...prev, grupo],
                          )
                        }
                      >
                        {grupo}
                      </ChipButton>
                    );
                  })}
                  <ChipButton
                    pressed={usaBarra}
                    aria-label="Usa barra libre"
                    data-testid="chip-usa-barra"
                    onClick={() => setUsaBarra((v) => !v)}
                  >
                    Barra
                  </ChipButton>
                </div>
              </div>

              <Field label="Músculos secundarios (opcional)" htmlFor="ejercicio-musculos-sec">
                <Input
                  id="ejercicio-musculos-sec"
                  type="text"
                  value={musculosSecundarios}
                  onChange={(e) => setMusculosSecundarios(e.target.value)}
                  placeholder="Ej. Core, Serrato anterior"
                  data-testid="input-ejercicio-musculos-secundarios"
                />
              </Field>

              <Field
                label="URL de Video (YouTube)"
                htmlFor="ejercicio-video"
                success={
                  urlVideo && extractYouTubeVideoId(urlVideo)
                    ? "Video válido de YouTube detectado"
                    : undefined
                }
              >
                <Input
                  id="ejercicio-video"
                  type="url"
                  value={urlVideo}
                  onChange={(e) => setUrlVideo(e.target.value)}
                  placeholder="https://www.youtube.com/watch?v=..."
                  data-testid="input-ejercicio-video"
                />
              </Field>

              <Field
                label="URL de Video 2 alternativo (opcional)"
                htmlFor="ejercicio-video-2"
                success={
                  urlVideo2 && extractYouTubeVideoId(urlVideo2)
                    ? "Segundo video válido de YouTube detectado"
                    : undefined
                }
              >
                <Input
                  id="ejercicio-video-2"
                  type="url"
                  value={urlVideo2}
                  onChange={(e) => setUrlVideo2(e.target.value)}
                  placeholder="https://www.youtube.com/watch?v=..."
                  data-testid="input-ejercicio-video-2"
                />
              </Field>

              <Field label="Comentarios / Indicaciones técnicas" htmlFor="ejercicio-comentarios">
                <Textarea
                  id="ejercicio-comentarios"
                  rows={3}
                  value={comentario}
                  onChange={(e) => setComentario(e.target.value)}
                  placeholder="Recomendaciones de ejecución, rango de movimiento, postura..."
                  data-testid="input-ejercicio-comentarios"
                />
              </Field>

              {formError && <Alert variant="destructive">{formError}</Alert>}
            </DialogBody>

            <DialogFooter>
              <StudioButton
                type="button"
                variant="secondary"
                onClick={() => setDialogOpen(false)}
                disabled={isSubmitting}
              >
                Cancelar
              </StudioButton>
              <StudioButton
                type="submit"
                // `handleSaveEjercicio` cancela el evento: el clic guarda y no dispara además el envío del formulario.
                onClick={handleSaveEjercicio}
                disabled={!nombre.trim()}
                loading={isSubmitting}
                data-testid="btn-guardar-ejercicio"
              >
                {isSubmitting ? "Guardando..." : "Guardar ejercicio"}
              </StudioButton>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Diálogo de Confirmación para Eliminar Ejercicio */}
      <Dialog open={deleteDialogOpen} onOpenChange={handleDeleteDialogOpenChange}>
        <DialogContent
          layout="sections"
          size="sm"
          aria-labelledby="dialog-eliminar-titulo"
          aria-describedby="dialog-eliminar-detalle"
          data-testid="modal-confirmar-eliminar-ejercicio"
        >
          <DialogHeader>
            <DialogTitle id="dialog-eliminar-titulo" data-testid="dialog-eliminar-title">
              ¿Eliminar ejercicio del catálogo?
            </DialogTitle>
            <DialogDescription id="dialog-eliminar-detalle" data-testid="dialog-eliminar-descripcion">
              ¿Estás seguro de que querés eliminar “{deletingEjercicio?.nombre}”?
            </DialogDescription>
          </DialogHeader>

          <DialogBody className="space-y-2">
            {deletingEnUsoCount > 0 ? (
              <Alert
                variant="warning"
                icon={<AlertTriangle className="s-ic s-ic-16" aria-hidden="true" />}
                data-testid="alerta-ejercicio-en-uso"
              >
                <AlertTitle>
                  Ejercicio en uso ({deletingEnUsoCount} {deletingEnUsoCount === 1 ? "instancia" : "instancias"} en rutinas)
                </AlertTitle>
                <AlertDescription>
                  No se puede eliminar este ejercicio porque forma parte de planes de entrenamiento configurados. Desvinculalo primero de las rutinas antes de removerlo del catálogo maestro.
                </AlertDescription>
              </Alert>
            ) : (
              <p className="s-t-body text-muted-foreground">
                Esta acción eliminará permanentemente el ejercicio del catálogo maestro.
              </p>
            )}
            {deleteError && (
              <Alert variant="destructive" data-testid="ejercicios-delete-error">
                {deleteError}
              </Alert>
            )}
          </DialogBody>

          <DialogFooter>
            <StudioButton
              variant="secondary"
              disabled={eliminando}
              onClick={() => handleDeleteDialogOpenChange(false)}
            >
              Cancelar
            </StudioButton>
            <StudioButton
              variant="destructive"
              disabled={deletingEnUsoCount > 0}
              loading={eliminando}
              onClick={handleConfirmarEliminar}
              data-testid="btn-confirmar-eliminar"
            >
              {deletingEnUsoCount > 0 ? "Eliminar bloqueado" : eliminando ? "Eliminando…" : "Eliminar ejercicio"}
            </StudioButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal Preview de Video YouTube */}
      <Dialog
        open={Boolean(videoPreviewEjercicio)}
        onOpenChange={(open) => !open && cerrarVisor()}
      >
        <DialogContent
          layout="sections"
          className="s-visor"
          aria-labelledby="visor-tecnica-nombre"
          data-vt-visor={videoPreviewEjercicio ? "" : undefined}
          data-testid="modal-video-preview"
        >
          <DialogHeader>
            {videoPreviewEjercicio ? (
              <ViewTransition
                name={`ej-nombre-${nombreVt(videoPreviewEjercicio.id)}`}
                share="s-vt-compartido"
                default="none"
              >
                <DialogTitle id="visor-tecnica-nombre" data-testid="visor-tecnica-titulo">{videoPreviewEjercicio.nombre}</DialogTitle>
              </ViewTransition>
            ) : (
              <DialogTitle />
            )}
            <DialogDescription>Vista previa del video técnico</DialogDescription>
          </DialogHeader>

          <DialogBody>
            {(() => {
              const v1 = videoPreviewEjercicio ? getYouTubeEmbedUrl(videoPreviewEjercicio.url_video) : null;
              const v2 = videoPreviewEjercicio ? getYouTubeEmbedUrl(videoPreviewEjercicio.url_video_2) : null;
              const activeSrc = visorVideoSlot === 2 && v2 ? v2 : (v1 ?? v2);
              return (
                <>
                  {v1 && v2 && (
                    <div className="flex flex-wrap gap-1.5" data-testid="visor-video-switcher">
                      <ChipButton
                        pressed={visorVideoSlot === 1}
                        onClick={() => setVisorVideoSlot(1)}
                        data-testid="visor-video-tab-1"
                      >
                        Video 1
                      </ChipButton>
                      <ChipButton
                        pressed={visorVideoSlot === 2}
                        onClick={() => setVisorVideoSlot(2)}
                        data-testid="visor-video-tab-2"
                      >
                        Video 2 (alternativo)
                      </ChipButton>
                    </div>
                  )}
                  {videoPreviewEjercicio && activeSrc ? (
                    <div className="w-full">
                      <VideoFrame className="w-full">
                        <iframe
                          key={activeSrc}
                          src={activeSrc}
                          title={`Video de técnica para ${videoPreviewEjercicio.nombre}`}
                          className="h-full w-full border-0"
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                          allowFullScreen
                          data-testid="youtube-preview-iframe"
                        />
                      </VideoFrame>
                    </div>
                  ) : (
                    <div className="w-full">
                      <VideoFrame empty emptyText="No hay una URL válida de YouTube para este ejercicio." />
                    </div>
                  )}
                </>
              );
            })()}

            {(visorRelaciones.regresiones.length > 0 || visorRelaciones.progresiones.length > 0) && (
              <div className="s-bloque space-y-3" data-testid="visor-relaciones">
                {visorRelaciones.regresiones.length > 0 && (
                  <div className="space-y-1.5">
                    <span className="s-t-label block text-muted-foreground">Regresiones</span>
                    <div className="flex flex-wrap gap-1.5">
                      {visorRelaciones.regresiones.map((rel) => (
                        <ChipButton
                          key={`v-reg-${rel.id}`}
                          onClick={() => {
                            setVisorVideoSlot(1);
                            setVideoPreviewEjercicio(rel);
                          }}
                          data-testid={`visor-regresion-${rel.codigo ?? rel.id}`}
                        >
                          {rel.codigo ? `${rel.codigo} · ` : ""}
                          {rel.nombre}
                        </ChipButton>
                      ))}
                    </div>
                  </div>
                )}
                {visorRelaciones.progresiones.length > 0 && (
                  <div className="space-y-1.5">
                    <span className="s-t-label block text-muted-foreground">Progresiones</span>
                    <div className="flex flex-wrap gap-1.5">
                      {visorRelaciones.progresiones.map((rel) => (
                        <ChipButton
                          key={`v-prog-${rel.id}`}
                          onClick={() => {
                            setVisorVideoSlot(1);
                            setVideoPreviewEjercicio(rel);
                          }}
                          data-testid={`visor-progresion-${rel.codigo ?? rel.id}`}
                        >
                          {rel.codigo ? `${rel.codigo} · ` : ""}
                          {rel.nombre}
                        </ChipButton>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </DialogBody>

          <DialogFooter>
            <StudioButton variant="secondary" onClick={cerrarVisor}>
              Cerrar
            </StudioButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
