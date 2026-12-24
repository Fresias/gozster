"use client";

import * as React from "react";
import { addTransitionType, ViewTransition } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  buscarCoincidenciasOficiales,
  esEjercicioArchivado,
  filtrarCatalogoEjercicios,
  obtenerFamiliasDisponibles,
  resolverRelacionesEjercicio,
} from "@/lib/catalogo-ejercicios-v12";
import { extractYouTubeVideoId, getYouTubeThumbnailUrl } from "@/lib/youtube";
import { EmptyState } from "@/components/ui/empty-state";
import { createClient } from "@/lib/supabase/browser";
import { reportarErrorApp } from "@/lib/reportar-error-app";
import { Plus, Search } from "@/components/ui/icons";
import { ConfirmacionStudio } from "@/components/coach/confirmaciones";
import { StudioButton } from "@/components/coach/glass";
import { ErrorSeccion } from "@/components/coach/error-seccion";
import { CargarMas } from "@/components/coach/cargar-mas";
import type { Ejercicio, EjercicioEnRutina } from "@/types/database.types";
import {
  FILTROS_PRINCIPALES_VACIOS,
  type BloqueFaceta,
  type FiltrosPrincipales,
} from "@/lib/filtros-ejercicios";
import type { FiltrosBiblioteca, PaginaBiblioteca } from "@/services/biblioteca-ejercicios-service";
import { idUsuarioValidado } from "@/lib/identidad-alumno";
import { mensajeDeError } from "@/lib/mensaje-error";
import {
  TIPO_VISOR,
  LOTE_EJERCICIOS_BIBLIOTECA,
  UMBRAL_VIEW_TRANSITION_FILTRO,
  VT_FILTRO,
  cambiarFiltro,
} from "@/components/coach/biblioteca-ejercicios/transiciones-biblioteca";
import { FiltrosBibliotecaEjercicios } from "@/components/coach/biblioteca-ejercicios/filtros-biblioteca";
import { TarjetaEjercicio } from "@/components/coach/biblioteca-ejercicios/tarjeta-ejercicio";
import { PanelVistaPrevia } from "@/components/coach/biblioteca-ejercicios/panel-vista-previa";
import { DialogoEjercicio } from "@/components/coach/biblioteca-ejercicios/dialogo-ejercicio";
import { VisorTecnica } from "@/components/coach/biblioteca-ejercicios/visor-tecnica";

export {
  TIPO_FILTRO,
  TIPO_VISOR,
  LOTE_EJERCICIOS_BIBLIOTECA,
  UMBRAL_VIEW_TRANSITION_FILTRO,
} from "@/components/coach/biblioteca-ejercicios/transiciones-biblioteca";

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

const MSG_ERROR_PAGINA = "No pudimos cargar la biblioteca de ejercicios.";

const MSG_ERROR_GUARDAR =
  "No pudimos guardar el ejercicio. Revisá tu conexión e intentá de nuevo.";
const MSG_ERROR_ELIMINAR =
  "No pudimos eliminar el ejercicio. Revisá tu conexión e intentá de nuevo o cancelá.";
// GOZS-1521: la RLS deja editar o borrar solo los ejercicios propios (el catálogo global, solo un
// admin). PostgREST no da error si la RLS filtra la fila: responde 0 filas, y eso no es un guardado.
const MSG_SIN_PERMISO_EDITAR = "Solo podés editar los ejercicios que creaste.";
const MSG_SIN_PERMISO_ELIMINAR = "Solo podés eliminar los ejercicios que creaste.";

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
      setFormError(mensajeDeError(err, "No pudimos guardar el ejercicio.", "coach.ejercicios.guardar"));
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
      <FiltrosBibliotecaEjercicios
        modoServidor={modoServidor}
        grupoMuscular={grupoMuscular}
        aplicarFiltro={aplicarFiltro}
        setGrupoMuscular={setGrupoMuscular}
        setSoloBarra={setSoloBarra}
        soloBarra={soloBarra}
        setSoloUnilateral={setSoloUnilateral}
        soloUnilateral={soloUnilateral}
        setSoloAltoRendimiento={setSoloAltoRendimiento}
        soloAltoRendimiento={soloAltoRendimiento}
        busqueda={busqueda}
        handleBusquedaChange={handleBusquedaChange}
        handleOpenCreate={handleOpenCreate}
        facetas={facetas}
        principales={principales}
        setPrincipales={setPrincipales}
        equipamientoFiltro={equipamientoFiltro}
        setEquipamientoFiltro={setEquipamientoFiltro}
        bloqueFiltro={bloqueFiltro}
        setBloqueFiltro={setBloqueFiltro}
        setFamiliaFiltro={setFamiliaFiltro}
        familiaFiltro={familiaFiltro}
        familiasDisponibles={familiasDisponibles}
        nivelFiltro={nivelFiltro}
        setNivelFiltro={setNivelFiltro}
        molestiaExcluida={molestiaExcluida}
        setMolestiaExcluida={setMolestiaExcluida}
      />

      {/* Listado de Ejercicios */}
      {modoServidor && paginaError && !pagina ? (
        <ErrorSeccion
          forma="bloque"
          titulo="No pudimos cargar la biblioteca de ejercicios"
          onReintentar={() => setRecargaPagina((n) => n + 1)}
          reintentando={paginaCargando}
          data-testid="ejercicios-load-error"
          testIdReintentar="btn-reintentar-carga-ejercicios"
        />
      ) : modoServidor && !pagina ? (
        <p role="status" className="s-t-sec text-muted-foreground" data-testid="ejercicios-cargando">
          Cargando ejercicios…
        </p>
      ) : !modoServidor && ejerciciosError && ejercicios.length === 0 ? (
        <ErrorSeccion
          forma="bloque"
          titulo="No pudimos cargar la biblioteca de ejercicios"
          onReintentar={onRecargar ? () => void handleReintentar() : undefined}
          reintentando={reintentando}
          data-testid="ejercicios-load-error"
          testIdReintentar="btn-reintentar-carga-ejercicios"
        />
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
                  <TarjetaEjercicio
                    key={ej.id}
                    ej={ej}
                    isSelectedInPreview={isSelectedInPreview}
                    heroId={heroId}
                    videoPreviewEjercicio={videoPreviewEjercicio}
                    handleCardMouseEnter={handleCardMouseEnter}
                    handleCardMouseLeave={handleCardMouseLeave}
                    enVisor={enVisor}
                    animarFiltro={animarFiltro}
                    nombre={nombre}
                    cantEnUso={cantEnUso}
                    tieneVideo={tieneVideo}
                    abrirVisor={abrirVisor}
                    puedeEditar={puedeEditar}
                    handleOpenEdit={handleOpenEdit}
                    handleOpenDelete={handleOpenDelete}
                  />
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
              <CargarMas
                que="ejercicios"
                className="mt-4 border-t border-border"
                onCargar={mostrarMas}
                cargando={modoServidor && paginaCargando}
                mostrando={{ visibles: ejerciciosVisibles.length, total: totalFiltrado }}
                data-testid="ejercicios-paginacion"
                testIdBoton="btn-mostrar-mas-ejercicios"
              />
            )}
          </div>

          {/* Panel fijo de Video Preview (maestro–detalle desde 1024) */}
          <PanelVistaPrevia
            activePreview={activePreview}
            isPlayingInPanel={isPlayingInPanel}
            setIsPlayingInPanel={setIsPlayingInPanel}
            setPinnedEjercicio={setPinnedEjercicio}
            activeThumbnailUrl={activeThumbnailUrl}
            abrirVisor={abrirVisor}
            puedeEditar={puedeEditar}
            handleOpenEdit={handleOpenEdit}
          />
        </div>
      )}

      {/* Diálogo Accesible para Crear o Editar ejercicio */}
      <DialogoEjercicio
        dialogOpen={dialogOpen}
        setDialogOpen={setDialogOpen}
        isSubmitting={isSubmitting}
        handleSaveEjercicio={handleSaveEjercicio}
        editingEjercicio={editingEjercicio}
        nombre={nombre}
        setNombre={setNombre}
        sugerenciasOficiales={sugerenciasOficiales}
        abrirVisor={abrirVisor}
        musculos={musculos}
        setMusculos={setMusculos}
        usaBarra={usaBarra}
        setUsaBarra={setUsaBarra}
        musculosSecundarios={musculosSecundarios}
        setMusculosSecundarios={setMusculosSecundarios}
        urlVideo={urlVideo}
        setUrlVideo={setUrlVideo}
        urlVideo2={urlVideo2}
        setUrlVideo2={setUrlVideo2}
        comentario={comentario}
        setComentario={setComentario}
        formError={formError}
      />

      {/* Diálogo de Confirmación para Eliminar Ejercicio */}
      <ConfirmacionStudio
        open={deleteDialogOpen}
        onOpenChange={handleDeleteDialogOpenChange}
        title={<span data-testid="dialog-eliminar-title">¿Eliminar ejercicio del catálogo?</span>}
        titleId="dialog-eliminar-titulo"
        description={
          <span data-testid="dialog-eliminar-descripcion">
            {deletingEnUsoCount > 0
              ? `«${deletingEjercicio?.nombre}» está en uso.`
              : `«${deletingEjercicio?.nombre}» se borra para siempre. Esta acción no se puede deshacer.`}
          </span>
        }
        confirmLabel={deletingEnUsoCount > 0 ? "Eliminar bloqueado" : "Eliminar ejercicio"}
        busyLabel="Eliminando…"
        destructive
        busy={eliminando}
        confirmDisabled={deletingEnUsoCount > 0}
        error={deleteError}
        onConfirm={() => void handleConfirmarEliminar()}
        testIds={{ confirm: "btn-confirmar-eliminar", error: "ejercicios-delete-error" }}
        data-testid="modal-confirmar-eliminar-ejercicio"
      >
        {deletingEnUsoCount > 0 ? (
          <Alert variant="warning" data-testid="alerta-ejercicio-en-uso">
            <AlertTitle>
              Ejercicio en uso ({deletingEnUsoCount} {deletingEnUsoCount === 1 ? "instancia" : "instancias"} en rutinas)
            </AlertTitle>
            <AlertDescription>No se puede eliminar: sacalo primero de las rutinas que lo usan.</AlertDescription>
          </Alert>
        ) : null}
      </ConfirmacionStudio>

      {/* Modal Preview de Video de YouTube */}
      <VisorTecnica
        videoPreviewEjercicio={videoPreviewEjercicio}
        cerrarVisor={cerrarVisor}
        visorVideoSlot={visorVideoSlot}
        setVisorVideoSlot={setVisorVideoSlot}
        visorRelaciones={visorRelaciones}
        setVideoPreviewEjercicio={setVideoPreviewEjercicio}
      />
    </div>
  );
}
