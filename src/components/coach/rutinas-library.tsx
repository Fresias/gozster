"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { AlertTriangle, Dumbbell, FileText, Loader2, Lock, MoreHorizontal, Pencil, Plus, Users } from "@/components/ui/icons";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ListRow } from "@/components/ui/list-row";
import { PageHeader } from "@/components/ui/page-header";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { StudioButton, StudioInput, StudioSelect, StudioTabs } from "@/components/coach/glass";
import { useVolverFoco } from "@/components/coach/use-volver-foco";
import {
  clasificarRutinas,
  entrenadoresCompartidosDePlan,
  entrenadoresElegiblesParaCompartir,
  esPlantillaCompartidaSoloLectura,
  filtrarRutinas,
  formatFecha,
  heredarTagsDePlantilla,
  nombreAutorPlantilla,
  nombreUnico,
  separarBorradores,
  separarPlantillasPorOrigen,
  TAGS_FILTRO_BIBLIOTECA,
  tagToSlug,
  tipoDePlan,
  fusionarRutinaGuardada,
} from "@/lib/rutinas-biblioteca";
import { guardarCatalogo } from "@/lib/catalogo-ejercicios-cache";
import { resolverUsuarioSesionLocal } from "@/lib/session-scope";
import {
  fetchArbolRutinas,
  fetchCatalogoEjercicios,
  fetchPlanesYArbolAfectado,
  fetchPlanesYCompartidosLazy,
  fetchVersionCatalogoEjercicios,
  type LiveSupabaseDataset,
} from "@/services/alumnos-service";
import { useDatasetVivo } from "@/components/coach/studio-datos";
import {
  activarRutina,
  archivarRutina,
  asignarRutinaAAlumno,
  compartirPlantillaConEntrenador,
  duplicarPlantillaAMisPlantillas,
  eliminarPlantillaPropia,
  guardarRutinaComoPlantilla,
  revocarPlantillaCompartida,
} from "@/services/rutinas-service";
import type { EntrenadorStaff, PlanEntrenamiento } from "@/types/database.types";

// GOZS-1444: cada modal diferido lleva su propio límite (`loading: () => null`). Sin él, mientras baja su
// chunk el modal suspende hasta el límite de carga de la sección (`ConDatos`) y la página entera vuelve al
// esqueleto (y pierde el foco) al abrirlo en la primera carga.
const RoutineBuilderModal = dynamic(() =>
  import("@/components/coach/routine-builder/routine-builder-modal").then((m) => m.RoutineBuilderModal),
  { loading: () => null },
);
const EjerciciosLibraryTab = dynamic(() =>
  import("@/components/coach/ejercicios-library-tab").then((m) => m.EjerciciosLibraryTab),
);

type SubTabBiblioteca = "plantillas" | "compartidas" | "alumnos" | "borradores" | "archivadas";
type PestanaPrincipal = "biblioteca" | "ejercicios" | "constructor";

export function RutinasLibrary({
  initialDataset,
  defaultSubTab,
}: {
  initialDataset: LiveSupabaseDataset;
  defaultSubTab?: SubTabBiblioteca;
}) {
  // GOZS-1299: dentro de Studio lee y escribe el dataset compartido (sobrevive al cambio de sección).
  const [dataset, setDataset] = useDatasetVivo(initialDataset);
  const [activeMainTab, setActiveMainTab] = React.useState<PestanaPrincipal>("biblioteca");
  const [builder, setBuilder] = React.useState<{
    plan: PlanEntrenamiento | null;
    alumnoId?: string;
    soloLectura?: boolean;
    autorNombre?: string;
  } | null>(null);
  const [asignando, setAsignando] = React.useState<PlanEntrenamiento | null>(null);
  const [compartiendo, setCompartiendo] = React.useState<PlanEntrenamiento | null>(null);
  const [eliminando, setEliminando] = React.useState<PlanEntrenamiento | null>(null);
  const [alumnoElegido, setAlumnoElegido] = React.useState("");
  const [enCurso, setEnCurso] = React.useState(false);
  const [mutatingCoachId, setMutatingCoachId] = React.useState<string | null>(null);
  const [duplicandoId, setDuplicandoId] = React.useState<string | null>(null);
  const [guardandoPlantillaId, setGuardandoPlantillaId] = React.useState<string | null>(null);
  const [eliminandoEnCurso, setEliminandoEnCurso] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [shareError, setShareError] = React.useState<string | null>(null);
  const [aviso, setAviso] = React.useState<string | null>(null);
  const [selectedTag, setSelectedTag] = React.useState<string>("Todos");
  const [busqueda, setBusqueda] = React.useState<string>("");
  // Studio v3 (K9): las tres ventanas son `Dialog` del sistema; el foco vuelve al disparador.
  useVolverFoco(asignando !== null);
  useVolverFoco(compartiendo !== null);
  useVolverFoco(eliminando !== null);

  /** Cambia de sección; al entrar al constructor sin rutina abierta arranca una en blanco. */
  const elegirPestanaPrincipal = (val: PestanaPrincipal) => {
    if (val === "constructor" && !builder) {
      setBuilder({ plan: null });
    }
    setActiveMainTab(val);
  };

  const planesCompartidos = dataset.planesCompartidos ?? [];
  const entrenadoresStaff = dataset.entrenadoresStaff ?? [];
  const currentUserId = dataset.currentUserId ?? null;
  const currentUserRol = dataset.currentUserRol ?? null;

  const { plantillas, deAlumnos, archivadas } = clasificarRutinas(dataset.planes);
  const { misPlantillas, compartidasConmigo } = separarPlantillasPorOrigen(
    plantillas,
    planesCompartidos,
    currentUserId,
    currentUserRol,
  );
  const { vigentes, borradores } = separarBorradores(deAlumnos);
  const nombresExistentes = dataset.planes.map((p) => p.nombre);
  const nombreAlumno = (id: string | null) =>
    dataset.alumnos.find((a) => a.id === id)?.nombre_completo ?? "Alumno";

  // GOZS-1492: Plantillas es la primera pestaña y la que abre siempre (reemplaza el criterio de GOZS-386).
  const [subTab, setSubTab] = React.useState<string>(defaultSubTab ?? "plantillas");

  const misPlantillasFiltradas = React.useMemo(
    () => filtrarRutinas(misPlantillas, selectedTag, busqueda),
    [misPlantillas, selectedTag, busqueda],
  );
  const compartidasFiltradas = React.useMemo(
    () => filtrarRutinas(compartidasConmigo, selectedTag, busqueda),
    [compartidasConmigo, selectedTag, busqueda],
  );
  const vigentesFiltradas = React.useMemo(
    () => filtrarRutinas(vigentes, selectedTag, busqueda),
    [vigentes, selectedTag, busqueda],
  );
  const borradoresFiltrados = React.useMemo(
    () => filtrarRutinas(borradores, selectedTag, busqueda),
    [borradores, selectedTag, busqueda],
  );
  const archivadasFiltradas = React.useMemo(
    () => filtrarRutinas(archivadas, selectedTag, busqueda),
    [archivadas, selectedTag, busqueda],
  );

  /**
   * GOZS-1403: recarga liviana tras guardar, asignar, duplicar o archivar una rutina.
   * Pasa `{ userId, userRol }` y `alumnoIds` del store y relee solo `planes_entrenamiento` + árbol
   * del plan afectado en paralelo (evitando perfiles, cobros, contrataciones y catálogo).
   */
  const recargarRutinas = async (planIdsAfectados: string[] = []): Promise<LiveSupabaseDataset> => {
    const res = await fetchPlanesYArbolAfectado({
      userId: currentUserId,
      userRol: currentUserRol,
      alumnoIds: dataset.alumnos.map((a) => a.id),
      planIdsAfectados,
    });
    if (!res || res.planesError) {
      if (res?.planesError) {
        setDataset((prev) => ({ ...prev, planesError: res.planesError }));
      }
      return dataset;
    }

    let actualizado: LiveSupabaseDataset = dataset;
    setDataset((prev) => {
      const planesIdsVigentes = new Set(res.planes.map((p) => p.id));
      const afectadosSet = new Set(res.planIdsAfectados);
      let nextDias = prev.dias.filter(
        (d) => planesIdsVigentes.has(d.plan_id) && (!res.arbolAfectado || !afectadosSet.has(d.plan_id)),
      );
      if (res.arbolAfectado) {
        nextDias = [...nextDias, ...res.arbolAfectado.dias].sort((a, b) => a.orden - b.orden);
      }
      const diasVigentesIds = new Set(nextDias.map((d) => d.id));
      const diasAfectadosIds = new Set(
        res.arbolAfectado ? res.arbolAfectado.dias.map((d) => d.id) : [],
      );
      let nextEer = prev.ejerciciosEnRutina.filter(
        (e) =>
          diasVigentesIds.has(e.dia_id) &&
          (!res.arbolAfectado || !diasAfectadosIds.has(e.dia_id)),
      );
      if (res.arbolAfectado) {
        nextEer = [...nextEer, ...res.arbolAfectado.ejerciciosEnRutina].sort(
          (a, b) => a.orden - b.orden,
        );
      }
      actualizado = {
        ...prev,
        planes: res.planes,
        dias: nextDias,
        ejerciciosEnRutina: nextEer,
        planesError: null,
      };
      return actualizado;
    });
    return actualizado;
  };

  /**
   * GOZS-1438: la fila que devolvió `guardar_rutina` entra directo a la Biblioteca y solo se relee
   * el árbol de ese plan (sin releer planes ni el dataset).
   */
  const aplicarRutinaGuardada = async (plan: PlanEntrenamiento) => {
    const arbol = await fetchArbolRutinas([plan.id]);
    if (!arbol) {
      await recargarRutinas([plan.id]);
      return;
    }
    setDataset((prev) => ({ ...prev, ...fusionarRutinaGuardada(prev, plan, arbol) }));
  };

  const recargar = async (conCatalogo = false) => {
    // Guardar, asignar o archivar una rutina no cambia el catálogo de ejercicios: no se vuelve a
    // bajar (son más de 800 filas) y se conserva el que está a la vista. Se relee solo si falta o
    // si lo pide la Biblioteca de Ejercicios (`conCatalogo`), que es quien lo edita.
    const pedirCatalogo = conCatalogo || dataset.ejercicios.length === 0;
    // ADR-007 T05b: recarga acotada a `planes_entrenamiento` + `planes_compartidos` (sin cobros ni perfiles).
    const [planesRes, catalogo, versionCatalogo] = await Promise.all([
      fetchPlanesYCompartidosLazy({
        userId: dataset.currentUserId,
        userRol: dataset.currentUserRol,
        alumnoIds: dataset.alumnos.map((a) => a.id),
      }),
      pedirCatalogo ? fetchCatalogoEjercicios() : null,
      pedirCatalogo ? fetchVersionCatalogoEjercicios() : null,
    ]);
    const arbol = !planesRes.planesError
      ? await fetchArbolRutinas(planesRes.planes.map((p) => p.id))
      : null;
    // Si el árbol no llegó, queda el ya cargado de los planes que siguen vigentes.
    const planesActualizados = planesRes.planesError ? dataset.planes : planesRes.planes;
    const vigentes = new Set(planesActualizados.map((p) => p.id));
    const diasPrevios = dataset.dias.filter((d) => vigentes.has(d.plan_id));
    const diaIdsPrevios = new Set(diasPrevios.map((d) => d.id));
    const fresco: LiveSupabaseDataset = {
      ...dataset,
      planes: planesActualizados,
      planesCompartidos: planesRes.planesError ? dataset.planesCompartidos : planesRes.planesCompartidos,
      planesError: planesRes.planesError,
      planesPendientes: false,
      ...(arbol
        ? { ...arbol, arbolRutinasPendiente: false }
        : {
            dias: diasPrevios,
            ejerciciosEnRutina: dataset.ejerciciosEnRutina.filter((e) => diaIdsPrevios.has(e.dia_id)),
          }),
    };
    if (catalogo && !catalogo.error && versionCatalogo && catalogo.ejercicios.length > 0) {
      const userId =
        fresco.currentUserId ??
        dataset.currentUserId ??
        (await resolverUsuarioSesionLocal().catch(() => null));
      void guardarCatalogo(userId, versionCatalogo, catalogo.ejercicios);
    }
    setDataset((prev) => ({
      ...fresco,
      ejercicios: catalogo && !catalogo.error ? catalogo.ejercicios : prev.ejercicios,
      ejerciciosError: catalogo ? catalogo.error : prev.ejerciciosError,
      catalogoPendiente: false,
    }));
    return fresco;
  };

  const [reintentandoPlanes, setReintentandoPlanes] = React.useState(false);
  const reintentarCargaPlanes = async () => {
    if (reintentandoPlanes) return;
    setReintentandoPlanes(true);
    try {
      await recargar();
    } finally {
      setReintentandoPlanes(false);
    }
  };

  const cerrarAsignacion = () => {
    setAsignando(null);
    setAlumnoElegido("");
  };

  const abrirCompartir = (plan: PlanEntrenamiento) => {
    setShareError(null);
    setError(null);
    setAviso(null);
    setCompartiendo(plan);
  };

  const cerrarCompartir = () => {
    setCompartiendo(null);
    setShareError(null);
  };

  const compartirConCoach = async (plan: PlanEntrenamiento, coach: EntrenadorStaff) => {
    if (mutatingCoachId) return;
    setMutatingCoachId(coach.id);
    setShareError(null);
    try {
      const registro = await compartirPlantillaConEntrenador(
        plan.id,
        coach.id,
        currentUserId ?? plan.profesor_id,
      );
      setDataset((prev) => ({
        ...prev,
        planesCompartidos: [
          ...(prev.planesCompartidos ?? []).filter(
            (pc) => !(pc.plan_id === plan.id && pc.profesor_id === coach.id),
          ),
          registro,
        ],
      }));
    } catch (e) {
      setShareError(e instanceof Error ? e.message : "No pudimos compartir la plantilla. Intenta de nuevo.");
    } finally {
      setMutatingCoachId(null);
    }
  };

  const revocarAccesoCoach = async (plan: PlanEntrenamiento, coach: EntrenadorStaff) => {
    if (mutatingCoachId) return;
    setMutatingCoachId(coach.id);
    setShareError(null);
    try {
      await revocarPlantillaCompartida(plan.id, coach.id);
      setDataset((prev) => ({
        ...prev,
        planesCompartidos: (prev.planesCompartidos ?? []).filter(
          (pc) => !(pc.plan_id === plan.id && pc.profesor_id === coach.id),
        ),
      }));
    } catch (e) {
      setShareError(e instanceof Error ? e.message : "No pudimos revocar el acceso. Intenta de nuevo.");
    } finally {
      setMutatingCoachId(null);
    }
  };

  const duplicarPlantilla = async (plan: PlanEntrenamiento) => {
    if (duplicandoId) return;
    setDuplicandoId(plan.id);
    setError(null);
    setAviso(null);
    try {
      const nuevoNombre = nombreUnico(plan.nombre, nombresExistentes);
      const nuevoId = await duplicarPlantillaAMisPlantillas(plan.id, nuevoNombre);
      await recargarRutinas(nuevoId ? [nuevoId] : []);
      setBuilder(null);
      setActiveMainTab("biblioteca");
      setSubTab("plantillas");
      setAviso(`Duplicaste “${plan.nombre}” como “${nuevoNombre}” en Mis plantillas.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No pudimos duplicar la plantilla. Intenta de nuevo.");
    } finally {
      setDuplicandoId(null);
    }
  };

  const guardarComoPlantilla = async (plan: PlanEntrenamiento) => {
    if (guardandoPlantillaId) return;
    setGuardandoPlantillaId(plan.id);
    setError(null);
    setAviso(null);
    try {
      const nuevoNombre = nombreUnico(plan.nombre, nombresExistentes);
      const nuevoId = await guardarRutinaComoPlantilla(plan.id, nuevoNombre);
      await recargarRutinas(nuevoId ? [nuevoId] : []);
      // GOZS-1408: igual que «Duplicar», se pasa a «Mis Plantillas» para que la copia quede a la vista.
      setSubTab("plantillas");
      setAviso(`Guardaste “${plan.nombre}” como plantilla “${nuevoNombre}” en Mis plantillas. La rutina del alumno no cambió.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No pudimos guardar la rutina como plantilla. Intenta de nuevo.");
    } finally {
      setGuardandoPlantillaId(null);
    }
  };

  const confirmarEliminacion = async () => {
    if (!eliminando || eliminandoEnCurso) return;
    setEliminandoEnCurso(true);
    setError(null);
    setAviso(null);
    try {
      const planEliminado = eliminando;
      await eliminarPlantillaPropia(planEliminado.id);
      setDataset((prev) => ({
        ...prev,
        planes: prev.planes.filter((p) => p.id !== planEliminado.id),
        planesCompartidos: (prev.planesCompartidos ?? []).filter((pc) => pc.plan_id !== planEliminado.id),
      }));
      setEliminando(null);
      setAviso(`Eliminaste la plantilla “${planEliminado.nombre}”.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No pudimos eliminar la plantilla. Intenta de nuevo.");
      setEliminando(null);
    } finally {
      setEliminandoEnCurso(false);
    }
  };

  const confirmarAsignacion = async () => {
    if (!asignando || !alumnoElegido) return;
    setEnCurso(true);
    setError(null);
    setAviso(null);
    try {
      const nombresAlumno = dataset.planes.filter((p) => p.alumno_id === alumnoElegido).map((p) => p.nombre);
      const nombrePropuesto = nombreUnico(asignando.nombre, nombresAlumno);
      const nuevoId = await asignarRutinaAAlumno(
        asignando.id,
        alumnoElegido,
        undefined,
        nombrePropuesto !== asignando.nombre ? nombrePropuesto : undefined,
      );
      const fresco = await recargarRutinas(nuevoId ? [nuevoId] : []);
      let clon = fresco.planes.find((p) => p.id === nuevoId) ?? null;
      if (clon && (!clon.tags || clon.tags.length === 0) && asignando.tags && asignando.tags.length > 0) {
        clon.tags = heredarTagsDePlantilla(asignando, clon);
      }
      const alumnoId = alumnoElegido;
      setAsignando(null);
      setAlumnoElegido("");
      if (clon) {
        setBuilder({ plan: clon, alumnoId });
        setActiveMainTab("constructor");
      }
      else setAviso("La rutina se asignó, pero no pudimos cargarla. Recarga la página para verla.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "No pudimos asignar la rutina. Intenta de nuevo.");
    } finally {
      setEnCurso(false);
    }
  };

  const cambiarEstado = async (accion: () => Promise<void>, planId?: string) => {
    setError(null);
    setAviso(null);
    try {
      await accion();
      await recargarRutinas(planId ? [planId] : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No pudimos cambiar el estado. Intenta de nuevo.");
    }
  };

  const fila = (
    plan: PlanEntrenamiento,
    opciones: { alumno?: boolean; archivada?: boolean; compartida?: boolean },
  ) => {
    const origen = plan.plan_origen_id ? dataset.planes.find((p) => p.id === plan.plan_origen_id) : undefined;
    const diasPlan = dataset.dias.filter((d) => d.plan_id === plan.id);
    const idsDias = new Set(diasPlan.map((d) => d.id));
    const cantEjercicios = dataset.ejerciciosEnRutina.filter((e) => idsDias.has(e.dia_id)).length;
    const msDia = 86_400_000;
    const diasDesdeInicio = plan.fecha_inicio
      ? Math.max(0, Math.floor((Date.now() - new Date(plan.fecha_inicio).getTime()) / msDia))
      : null;
    const diasParaVencer = plan.fecha_fin
      ? Math.ceil((new Date(plan.fecha_fin).getTime() - Date.now()) / msDia)
      : null;
    const estadoBadge =
      plan.estado === "ACTIVO"
        ? diasParaVencer !== null && diasParaVencer >= 0 && diasParaVencer <= 5
          ? { variant: "warning" as const, texto: `Vence en ${diasParaVencer} d` }
          : { variant: "success" as const, texto: "Vigente" }
        : plan.estado === "BORRADOR"
        ? { variant: "warning" as const, texto: "Borrador" }
        : { variant: "secondary" as const, texto: "Archivada" };
    const esPlantillaPropia = !opciones.alumno && !opciones.archivada && !opciones.compartida;
    const esPlantillaCompartida = Boolean(opciones.compartida);
    const autorNombre = esPlantillaCompartida ? nombreAutorPlantilla(plan, entrenadoresStaff) : null;
    const cantCompartidos = esPlantillaPropia
      ? entrenadoresCompartidosDePlan(plan.id, planesCompartidos).length
      : 0;
    const abrir = () => {
      setBuilder({
        plan,
        alumnoId: plan.alumno_id ?? undefined,
        soloLectura: esPlantillaCompartida,
        autorNombre: autorNombre ?? undefined,
      });
      setActiveMainTab("constructor");
    };

    return (
      <li
        key={plan.id}
        data-testid="rutina-item"
        className="s-card s-card--reactiva s-cambia flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="s-t-bs m-0 line-clamp-2 text-foreground">{plan.nombre}</p>
            {plan.alumno_id && (
              <p className="s-t-body m-0 truncate text-muted-foreground">{nombreAlumno(plan.alumno_id)}</p>
            )}
            {esPlantillaCompartida && autorNombre && (
              <p
                className="s-t-body m-0 truncate text-muted-foreground"
                data-testid="plantilla-autor"
              >
                Autor: {autorNombre}
              </p>
            )}
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger
              className="s-icon-btn shrink-0"
              aria-label={`Acciones de ${plan.nombre}`}
              data-testid="rutina-acciones-btn"
            >
              <MoreHorizontal className="s-ic s-ic-20" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {esPlantillaCompartida ? (
                <>
                  <DropdownMenuItem onClick={abrir} data-testid={`menu-ver-${plan.id}`}>
                    Ver rutina (solo lectura)
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => void duplicarPlantilla(plan)}
                    data-testid={`menu-duplicar-${plan.id}`}
                  >
                    Duplicar a mis plantillas
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => {
                      setError(null);
                      setAsignando(plan);
                    }}
                    data-testid={`menu-asignar-${plan.id}`}
                  >
                    Asignar a alumno
                  </DropdownMenuItem>
                </>
              ) : (
                <>
                  {!opciones.archivada && opciones.alumno && (
                    <DropdownMenuItem onClick={abrir} data-testid={`menu-editar-${plan.id}`}>
                      <Pencil className="s-ic s-ic-16" aria-hidden="true" />
                      Editar
                    </DropdownMenuItem>
                  )}
                  {!opciones.archivada && !opciones.alumno && <DropdownMenuItem onClick={abrir}>Abrir</DropdownMenuItem>}
                  {!opciones.archivada && opciones.alumno && (
                    <DropdownMenuItem
                      onClick={() => void guardarComoPlantilla(plan)}
                      disabled={guardandoPlantillaId !== null}
                      data-testid={`menu-guardar-plantilla-${plan.id}`}
                    >
                      Guardar como plantilla
                    </DropdownMenuItem>
                  )}
                  {esPlantillaPropia && (
                    <DropdownMenuItem
                      onClick={() => abrirCompartir(plan)}
                      data-testid={`menu-compartir-${plan.id}`}
                    >
                      Compartir
                    </DropdownMenuItem>
                  )}
                  {esPlantillaPropia && (
                    <DropdownMenuItem
                      variant="destructive"
                      onClick={() => {
                        setError(null);
                        setEliminando(plan);
                      }}
                      data-testid={`menu-eliminar-${plan.id}`}
                    >
                      Eliminar
                    </DropdownMenuItem>
                  )}
                  {opciones.alumno && plan.estado !== "ACTIVO" && (
                    <DropdownMenuItem onClick={() => void cambiarEstado(() => activarRutina(plan), plan.id)}>
                      Activar
                    </DropdownMenuItem>
                  )}
                  {opciones.alumno && plan.estado === "ACTIVO" && (
                    <DropdownMenuItem onClick={() => void cambiarEstado(() => archivarRutina(plan.id), plan.id)}>
                      Archivar
                    </DropdownMenuItem>
                  )}
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {esPlantillaCompartida && (
            <Badge variant="secondary" data-testid="badge-solo-lectura">
              Solo lectura
            </Badge>
          )}
          {esPlantillaPropia && cantCompartidos > 0 && (
            <Badge variant="info" data-testid={`badge-compartida-count-${plan.id}`}>
              Compartida ({cantCompartidos})
            </Badge>
          )}
          {plan.etiqueta === "STANDARD" && <Badge variant="info">STANDARD</Badge>}
          {plan.tags && plan.tags.length > 0 && (
            <div className="contents" data-testid="rutina-tags-badges">
              {plan.tags.map((tag) => (
                <Badge key={tag} variant="secondary" data-testid={`badge-tag-${tagToSlug(tag)}`} data-tag={tag}>
                  {tag}
                </Badge>
              ))}
            </div>
          )}
          {opciones.alumno && <Badge variant={estadoBadge.variant}>{estadoBadge.texto}</Badge>}
        </div>

        {opciones.archivada && (
          <p className="s-t-sec m-0 text-muted-foreground">
            Creada {formatFecha(plan.fecha_inicio)} · archivada {formatFecha(plan.fecha_fin)}
            {origen && ` · desde “${origen.nombre}” (${formatFecha(origen.fecha_inicio)})`}
          </p>
        )}

        <div className="s-t-sec mt-auto flex items-center gap-4 border-t border-border pt-3 tabular-nums text-muted-foreground">
          <span>
            {diasPlan.length} {diasPlan.length === 1 ? "día" : "días"}
          </span>
          <span>
            {cantEjercicios} {cantEjercicios === 1 ? "ejercicio" : "ejercicios"}
          </span>
          {diasDesdeInicio !== null && (
            <span className="ml-auto">{diasDesdeInicio === 0 ? "hoy" : `hace ${diasDesdeInicio} días`}</span>
          )}
        </div>

        {esPlantillaPropia && (
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              className="flex-1"
              data-testid={`btn-asignar-${plan.id}`}
              onClick={() => {
                setError(null);
                setAsignando(plan);
              }}
            >
              Asignar a alumno
            </Button>
            <Button
              size="sm"
              variant="secondary"
              data-testid={`btn-compartir-${plan.id}`}
              onClick={() => abrirCompartir(plan)}
            >
              <Users className="s-ic s-ic-16" aria-hidden="true" />
              Compartir
            </Button>
          </div>
        )}

        {esPlantillaCompartida && (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                className="flex-1"
                data-testid={`btn-ver-compartida-${plan.id}`}
                onClick={abrir}
              >
                Ver rutina
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="flex-1"
                data-testid={`btn-asignar-${plan.id}`}
                onClick={() => {
                  setError(null);
                  setAsignando(plan);
                }}
              >
                Asignar a alumno
              </Button>
            </div>
            <Button
              size="sm"
              variant="default"
              block
              data-testid={`btn-duplicar-${plan.id}`}
              loading={duplicandoId === plan.id}
              onClick={() => void duplicarPlantilla(plan)}
            >
              {duplicandoId === plan.id ? "Duplicando…" : "Duplicar a mis plantillas"}
            </Button>
          </div>
        )}
      </li>
    );
  };

  const renderEmptyState = (tipo: SubTabBiblioteca) => {
    const tieneFiltros = (selectedTag && selectedTag !== "Todos") || busqueda.trim().length > 0;

    if (tipo === "plantillas") {
      if (tieneFiltros) {
        return (
          <EmptyState
            data-testid="empty-state-plantillas-filtradas"
            icon={<FileText className="s-ic s-ic-24" aria-hidden="true" />}
            title="No se encontraron plantillas"
            description="No hay plantillas propias que coincidan con los filtros seleccionados."
            action={
              <StudioButton
                variant="outline"
                onClick={() => {
                  setSelectedTag("Todos");
                  setBusqueda("");
                }}
              >
                Limpiar filtros
              </StudioButton>
            }
          />
        );
      }

      return (
        <EmptyState
          data-testid="empty-state-plantillas"
          icon={<FileText className="s-ic s-ic-24" aria-hidden="true" />}
          title="Todavía no hay plantillas."
          description="Creá una plantilla privada reutilizable para acelerar la asignación a tus alumnos o compartirla con otros entrenadores."
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <StudioButton
                onClick={() => {
                  setBuilder({ plan: null });
                  setActiveMainTab("constructor");
                }}
                data-testid="btn-crear-plantilla"
              >
                Crear plantilla
              </StudioButton>
              {compartidasConmigo.length > 0 && (
                <StudioButton
                    variant="outline"
                  onClick={() => setSubTab("compartidas")}
                  data-testid="btn-ver-compartidas"
                >
                  Ver compartidas conmigo
                </StudioButton>
              )}
              {deAlumnos.length > 0 && (
                <StudioButton
                    variant="outline"
                  onClick={() => setSubTab("alumnos")}
                  data-testid="btn-ver-rutinas-alumnos"
                >
                  Ver rutinas de alumnos
                </StudioButton>
              )}
            </div>
          }
        />
      );
    }

    if (tipo === "compartidas") {
      if (tieneFiltros) {
        return (
          <EmptyState
            data-testid="empty-state-compartidas-filtradas"
            icon={<Users className="s-ic s-ic-24" aria-hidden="true" />}
            title="No se encontraron plantillas compartidas"
            description="No hay plantillas compartidas contigo que coincidan con los filtros seleccionados."
            action={
              <StudioButton
                variant="outline"
                onClick={() => {
                  setSelectedTag("Todos");
                  setBusqueda("");
                }}
              >
                Limpiar filtros
              </StudioButton>
            }
          />
        );
      }

      return (
        <EmptyState
          data-testid="empty-state-compartidas"
          icon={<Users className="s-ic s-ic-24" aria-hidden="true" />}
          title="Todavía no hay plantillas compartidas contigo."
          description="Cuando otro entrenador te comparta una plantilla, la verás aquí en modo solo lectura para duplicarla o asignarla."
        />
      );
    }

    if (tipo === "alumnos") {
      if (tieneFiltros) {
        return (
          <EmptyState
            data-testid="empty-state-alumnos-filtradas"
            icon={<Dumbbell className="s-ic s-ic-24" aria-hidden="true" />}
            title="No se encontraron rutinas vigentes"
            description="No hay rutinas de alumnos que coincidan con los filtros seleccionados."
            action={
              <StudioButton
                variant="outline"
                onClick={() => {
                  setSelectedTag("Todos");
                  setBusqueda("");
                }}
              >
                Limpiar filtros
              </StudioButton>
            }
          />
        );
      }

      return (
        <EmptyState
          data-testid="empty-state-alumnos"
          icon={<Dumbbell className="s-ic s-ic-24" aria-hidden="true" />}
          title="Ningún alumno tiene rutina."
          description="Asigná una rutina a tus alumnos desde una plantilla o creá una nueva rutina desde cero."
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <StudioButton
                onClick={() => {
                  setBuilder({ plan: null });
                  setActiveMainTab("constructor");
                }}
                data-testid="btn-crear-rutina-alumnos"
              >
                Crear plantilla
              </StudioButton>
              {plantillas.length > 0 && (
                <StudioButton
                    variant="outline"
                  onClick={() => setSubTab("plantillas")}
                  data-testid="btn-ver-plantillas"
                >
                  Ver plantillas
                </StudioButton>
              )}
            </div>
          }
        />
      );
    }

    if (tipo === "borradores") {
      return (
        <EmptyState
          data-testid="empty-state-borradores"
          icon={<FileText className="s-ic s-ic-24" aria-hidden="true" />}
          title={tieneFiltros ? "No se encontraron borradores" : "No hay borradores."}
          description={
            tieneFiltros
              ? "No hay borradores que coincidan con los filtros seleccionados."
              : "Las rutinas en edición o pendientes de asignación aparecerán aquí."
          }
          action={
            tieneFiltros ? (
              <StudioButton
                variant="outline"
                onClick={() => {
                  setSelectedTag("Todos");
                  setBusqueda("");
                }}
              >
                Limpiar filtros
              </StudioButton>
            ) : undefined
          }
        />
      );
    }

    return (
      <EmptyState
        data-testid="empty-state-archivadas"
        icon={<FileText className="s-ic s-ic-24" aria-hidden="true" />}
        title={tieneFiltros ? "No se encontraron rutinas archivadas" : "No hay rutinas archivadas."}
        description={
          tieneFiltros
            ? "No hay rutinas archivadas que coincidan con los filtros seleccionados."
            : "Las rutinas dadas de baja o reemplazadas se guardan aquí para consulta histórica."
        }
        action={
          tieneFiltros ? (
            <StudioButton
              variant="outline"
              onClick={() => {
                setSelectedTag("Todos");
                setBusqueda("");
              }}
            >
              Limpiar filtros
            </StudioButton>
          ) : undefined
        }
      />
    );
  };

  const lista = (
    planes: PlanEntrenamiento[],
    opciones: { alumno?: boolean; archivada?: boolean; compartida?: boolean },
    tipo: SubTabBiblioteca,
  ) =>
    planes.length === 0 ? (
      dataset.planesError && dataset.planes.length === 0 ? (
        <div role="alert" className="s-vacio" data-testid="rutinas-load-error">
          <span className="s-vacio__ic s-c-error">
            <AlertTriangle className="s-ic s-ic-24" aria-hidden="true" />
          </span>
          <h3 className="s-vacio__titulo">No se pudieron cargar las rutinas</h3>
          <p className="s-vacio__texto">{dataset.planesError} Revisá tu conexión e intentá de nuevo.</p>
          <div className="s-vacio__accion">
            <StudioButton
              size="sm"
              variant="outline"
              onClick={() => void reintentarCargaPlanes()}
              loading={reintentandoPlanes}
              data-testid="btn-reintentar-carga-rutinas"
            >
              {reintentandoPlanes && <Loader2 className="s-ic s-ic-16 animate-spin" aria-hidden="true" />}
              {reintentandoPlanes ? "Reintentando…" : "Reintentar"}
            </StudioButton>
          </div>
        </div>
      ) : (
        renderEmptyState(tipo)
      )
    ) : (
      <ul className="m-0 grid list-none gap-3 md:gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{planes.map((p) => fila(p, opciones))}</ul>
    );

  const builderEsCompartida =
    !!builder?.plan &&
    (Boolean(builder.soloLectura) ||
      esPlantillaCompartidaSoloLectura(builder.plan, planesCompartidos, currentUserId));
  const builderSoloLectura =
    builderEsCompartida ||
    (!!builder?.plan &&
      builder.plan.estado === "INACTIVO" &&
      dataset.planes.some((p) => p.plan_origen_id === builder.plan?.id));
  const builderAutorNombre = builder?.plan
    ? builder.autorNombre ?? nombreAutorPlantilla(builder.plan, entrenadoresStaff)
    : null;
  const entrenadoresElegibles = compartiendo
    ? entrenadoresElegiblesParaCompartir(entrenadoresStaff, compartiendo.profesor_id, currentUserId)
    : [];
  const compartidosActualesSet = new Set(
    compartiendo ? entrenadoresCompartidosDePlan(compartiendo.id, planesCompartidos) : [],
  );

  return (
    <section className="flex flex-col gap-6" data-testid="rutinas-library">
      <PageHeader
        title="Rutinas"
        description={
          activeMainTab === "ejercicios"
            ? "Catálogo maestro de ejercicios, músculos implicados y videos técnicos."
            : "Plantillas reutilizables y rutinas asignadas a cada alumno."
        }
        actions={
          activeMainTab === "biblioteca" ? (
            <StudioButton
              onClick={() => {
                setBuilder({ plan: null });
                setActiveMainTab("constructor");
              }}
              data-testid="btn-nueva-rutina"
            >
              <Plus className="s-ic s-ic-16" aria-hidden="true" />
              Nueva rutina
            </StudioButton>
          ) : undefined
        }
      />

      {/* Tabs principales: Tab 1 Rutinas y Plantillas, Tab 2 Biblioteca de Ejercicios, Tab 3 Constructor Visual */}
      <Tabs
        value={activeMainTab}
        onValueChange={(val) => elegirPestanaPrincipal(val as PestanaPrincipal)}
        className="w-full"
      >
        {/* R6: la tira se desplaza dentro de su contenedor y nunca empuja a `main` */}
        <div className="s-desplaza">
        <StudioTabs<PestanaPrincipal>
          value={activeMainTab}
          onChange={elegirPestanaPrincipal}
          size="lg"
          aria-label="Secciones de Rutinas"
          data-testid="rutinas-main-nav-tabs"
          options={[
            { value: "biblioteca", label: "Rutinas y Plantillas", testId: "tab-biblioteca-plantillas" },
            { value: "ejercicios", label: "Biblioteca de Ejercicios", testId: "tab-biblioteca-ejercicios" },
            { value: "constructor", label: "Constructor visual", testId: "tab-constructor-visual" },
          ]}
        >
        <TabsList data-testid="rutinas-main-nav-tabs">
          <TabsTrigger
            value="biblioteca"
            data-testid="tab-biblioteca-plantillas"
          >
            Rutinas y Plantillas
            <span className="sr-only"> (Biblioteca &amp; Plantillas)</span>
          </TabsTrigger>
          <TabsTrigger
            value="ejercicios"
            data-testid="tab-biblioteca-ejercicios"
          >
            Biblioteca de Ejercicios
          </TabsTrigger>
          <TabsTrigger
            value="constructor"
            data-testid="tab-constructor-visual"
          >
            Constructor visual
          </TabsTrigger>
        </TabsList>
        </StudioTabs>
        </div>

        <TabsContent value="biblioteca" className="space-y-4 pt-3">
          {aviso && (
            <Alert role="status">{aviso}</Alert>
          )}

          <Tabs value={subTab} onValueChange={setSubTab} className="w-full space-y-4">
            {/* Header Unificado: Selectores de Pestañas ('De alumnos', 'Plantillas', ...) + Barra de Filtros (Búsqueda y Objetivos) */}
            <div
              className="flex flex-col gap-3 border-b border-border pb-4"
              data-testid="rutinas-filters-container"
            >
              {/* Si pestañas y filtros no entran en una fila, los filtros bajan a la siguiente (GOZS-1282). */}
              <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                {/* Selectores de pestañas */}
                <div className="s-desplaza w-full min-w-0 py-0.5 sm:w-auto">
                  <StudioTabs
                    value={subTab}
                    onChange={setSubTab}
                    aria-label="Vistas de rutinas"
                    data-testid="rutinas-sub-tabs"
                    options={[
                      { value: "plantillas", label: "Mis Plantillas", badge: misPlantillasFiltradas.length, testId: "tab-plantillas-maestras" },
                      { value: "alumnos", label: "De alumnos", badge: vigentesFiltradas.length, testId: "tab-de-alumnos" },
                      { value: "compartidas", label: "Compartidas conmigo", badge: compartidasFiltradas.length, testId: "tab-compartidas-conmigo" },
                      { value: "borradores", label: "Borradores", badge: borradoresFiltrados.length, testId: "tab-borradores" },
                      { value: "archivadas", label: "Archivadas", badge: archivadasFiltradas.length, testId: "tab-archivadas" },
                    ]}
                  >
                  <TabsList variant="segmented" data-testid="rutinas-sub-tabs">
                    <TabsTrigger
                      value="plantillas"
                      data-testid="tab-plantillas-maestras"
                      aria-label="Mis plantillas"
                              >
                      Mis Plantillas <span className="s-contador">{misPlantillasFiltradas.length}</span>
                    </TabsTrigger>
                    <TabsTrigger
                      value="alumnos"
                      data-testid="tab-de-alumnos"
                      aria-label="De alumnos"
                              >
                      De alumnos <span className="s-contador">{vigentesFiltradas.length}</span>
                    </TabsTrigger>
                    <TabsTrigger
                      value="compartidas"
                      data-testid="tab-compartidas-conmigo"
                      aria-label="Compartidas conmigo"
                              >
                      Compartidas conmigo <span className="s-contador">{compartidasFiltradas.length}</span>
                    </TabsTrigger>
                    <TabsTrigger
                      value="borradores"
                      data-testid="tab-borradores"
                              >
                      Borradores <span className="s-contador">{borradoresFiltrados.length}</span>
                    </TabsTrigger>
                    <TabsTrigger
                      value="archivadas"
                      data-testid="tab-archivadas"
                              >
                      Archivadas <span className="s-contador">{archivadasFiltradas.length}</span>
                    </TabsTrigger>
                  </TabsList>
                  </StudioTabs>
                </div>

                {/* Filtros: Búsqueda y Chips de Objetivos */}
                <div className="flex shrink-0 flex-col gap-2.5 sm:flex-row sm:items-center">
                  {/* Buscador reactivo */}
                  <StudioInput
                    busqueda
                    className="w-full md:w-72"
                    type="search"
                    value={busqueda}
                    onValueChange={setBusqueda}
                    placeholder="Buscar por nombre o alumno"
                    aria-label="Buscar rutinas"
                    data-testid="search-rutinas-input"
                  >
                  <SearchInput
                    className="w-full md:w-72"
                    type="search"
                    value={busqueda}
                    onChange={(e) => setBusqueda(e.target.value)}
                    onClear={() => setBusqueda("")}
                    placeholder="Buscar por nombre o alumno"
                    aria-label="Buscar rutinas"
                    data-testid="search-rutinas-input"
                  />
                  </StudioInput>

                  {/* Filtro por objetivo (objetivo Rutinas.html: selector "Todos los objetivos") */}
                  <div className="shrink-0" data-testid="rutinas-tags-filter">
                    <StudioSelect
                      value={selectedTag || "Todos"}
                      onValueChange={setSelectedTag}
                      aria-label="Filtrar por objetivo"
                      data-testid="rutinas-objetivo-select"
                      options={TAGS_FILTRO_BIBLIOTECA.map((tag) => ({
                        value: tag,
                        label: tag === "Todos" ? "Todos los objetivos" : tag,
                      }))}
                    >
                    <Select
                      value={selectedTag || "Todos"}
                      onChange={(e) => setSelectedTag(e.target.value)}
                      aria-label="Filtrar por objetivo"
                      data-testid="rutinas-objetivo-select"
                    >
                      {TAGS_FILTRO_BIBLIOTECA.map((tag) => (
                        <option key={tag} value={tag} data-testid={`tag-filter-${tagToSlug(tag)}`}>
                          {tag === "Todos" ? "Todos los objetivos" : tag}
                        </option>
                      ))}
                    </Select>
                    </StudioSelect>
                  </div>
                </div>
              </div>
            </div>

            <TabsContent value="alumnos">
              {lista(vigentesFiltradas, { alumno: true }, "alumnos")}
            </TabsContent>
            <TabsContent value="plantillas">
              {lista(misPlantillasFiltradas, {}, "plantillas")}
            </TabsContent>
            <TabsContent value="compartidas">
              {lista(compartidasFiltradas, { compartida: true }, "compartidas")}
            </TabsContent>
            <TabsContent value="borradores">
              {lista(borradoresFiltrados, { alumno: true }, "borradores")}
            </TabsContent>
            <TabsContent value="archivadas">
              {lista(archivadasFiltradas, { alumno: true, archivada: true }, "archivadas")}
            </TabsContent>
          </Tabs>

          {error && !asignando && <Alert variant="destructive">{error}</Alert>}
        </TabsContent>

        <TabsContent value="ejercicios" className="space-y-4 pt-3">
          {activeMainTab === "ejercicios" && (
            <EjerciciosLibraryTab
              ejercicios={dataset.ejercicios}
              ejerciciosError={dataset.ejerciciosError}
              cargando={dataset.catalogoPendiente === true}
              ejerciciosEnRutina={dataset.ejerciciosEnRutina}
              currentUserId={dataset.currentUserId}
              onEjercicioCreated={(nuevo) => {
                setDataset((prev) => ({
                  ...prev,
                  ejercicios: [...prev.ejercicios, nuevo].sort((a, b) =>
                    a.nombre.localeCompare(b.nombre),
                  ),
                }));
              }}
              onEjercicioUpdated={(actualizado) => {
                setDataset((prev) => ({
                  ...prev,
                  ejercicios: prev.ejercicios.map((e) =>
                    e.id === actualizado.id ? actualizado : e,
                  ),
                }));
              }}
              onEjercicioDeleted={(id) => {
                setDataset((prev) => ({
                  ...prev,
                  ejercicios: prev.ejercicios.filter((e) => e.id !== id),
                }));
              }}
              onRecargar={() => recargar(true)}
            />
          )}
        </TabsContent>

        <TabsContent value="constructor" className="space-y-4 pt-3">
          {builderEsCompartida && builder?.plan && (
            <Card
              variant="sunken"
              data-testid="banner-plantilla-compartida-lectura"
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
            >
              <div className="flex min-w-0 items-start gap-2.5">
                <Lock className="s-ic s-ic-20 mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="s-t-strong m-0 text-foreground">
                    Compartida por {builderAutorNombre} · Modo solo lectura
                  </p>
                  <p className="s-t-sec m-0 text-muted-foreground">
                    No podés editar ni eliminar el original. Duplicá una copia propia o asignala a un alumno.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <StudioButton
                  size="sm"
                  variant="default"
                  data-testid="btn-duplicar-desde-constructor"
                  loading={duplicandoId === builder.plan.id}
                  onClick={() => void duplicarPlantilla(builder.plan!)}
                >
                  {duplicandoId === builder.plan.id ? "Duplicando…" : "Duplicar a mis plantillas"}
                </StudioButton>
                <StudioButton
                  size="sm"
                  variant="outline"
                  data-testid="btn-asignar-desde-constructor"
                  onClick={() => {
                    setError(null);
                    setAsignando(builder.plan!);
                  }}
                >
                  Asignar a alumno
                </StudioButton>
              </div>
            </Card>
          )}
          {activeMainTab === "constructor" && (
            <RoutineBuilderModal
              isOpen={true}
              embedded={true}
              onClose={() => {
                setBuilder(null);
                setActiveMainTab("biblioteca");
              }}
              catalogoEjercicios={dataset.ejercicios}
              alumnoId={builder?.alumnoId}
              alumnoNombre={
                builder?.alumnoId
                  ? nombreAlumno(builder.alumnoId)
                  : builderEsCompartida && builderAutorNombre
                  ? `Plantilla compartida · Autor: ${builderAutorNombre}`
                  : "Plantilla Maestra"
              }
              planInicial={builder?.plan ?? null}
              nombresExistentes={nombresExistentes}
              soloLectura={builderSoloLectura}
              diasIniciales={dataset.dias}
              ejerciciosEnRutinaIniciales={dataset.ejerciciosEnRutina}
              onRoutineSaved={(newPlan) => {
                void (newPlan?.id ? aplicarRutinaGuardada(newPlan) : recargarRutinas([]));
                // GOZS-1408: una plantilla guardada desde el constructor se ve al volver a la biblioteca.
                if (newPlan && tipoDePlan(newPlan) === "PLANTILLA") setSubTab("plantillas");
              }}
            />
          )}
        </TabsContent>
      </Tabs>

      <Dialog open={asignando !== null} onOpenChange={(o) => !o && cerrarAsignacion()}>
        <DialogContent layout="sections" size="sm" aria-labelledby="rutinas-asignar-titulo">
          <DialogHeader>
            <DialogTitle id="rutinas-asignar-titulo">Asignar “{asignando?.nombre}”</DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-3">
            <Field label="Alumno" htmlFor="rutinas-alumno">
              <Select
                id="rutinas-alumno"
                value={alumnoElegido}
                onChange={(e) => setAlumnoElegido(e.target.value)}
              >
                <option value="">Elegí un alumno</option>
                {dataset.alumnos.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.nombre_completo}
                  </option>
                ))}
              </Select>
            </Field>
            {error && <Alert variant="destructive">{error}</Alert>}
          </DialogBody>
          <DialogFooter>
            <StudioButton variant="secondary" onClick={cerrarAsignacion}>
              Cancelar
            </StudioButton>
            <StudioButton disabled={!alumnoElegido} loading={enCurso} onClick={confirmarAsignacion}>
              {enCurso ? "Asignando…" : "Asignar"}
            </StudioButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={compartiendo !== null} onOpenChange={(o) => !o && cerrarCompartir()}>
        <DialogContent
          layout="sections"
          aria-labelledby="rutinas-compartir-titulo"
          data-testid="dialog-compartir-plantilla"
        >
          {compartiendo && (
            <>
              <DialogHeader>
                <DialogTitle id="rutinas-compartir-titulo">Compartir “{compartiendo.nombre}”</DialogTitle>
                <DialogDescription>
                  Seleccioná los entrenadores que podrán ver esta plantilla en modo solo lectura para duplicarla o asignarla.
                </DialogDescription>
              </DialogHeader>

              <DialogBody className="space-y-3">
                {entrenadoresElegibles.length === 0 ? (
                  <EmptyState
                    size="compact"
                    bordered={false}
                    icon={<Users className="s-ic s-ic-24" aria-hidden="true" />}
                    title="No hay otros entrenadores activos disponibles para compartir."
                  />
                ) : (
                  <ul className="m-0 list-none p-0">
                    {entrenadoresElegibles.map((coach) => {
                      const estaCompartida = compartidosActualesSet.has(coach.id);
                      const cargando = mutatingCoachId === coach.id;
                      return (
                        <ListRow
                          key={coach.id}
                          as="li"
                          data-testid={`share-coach-row-${coach.id}`}
                          title={coach.nombre_completo}
                          meta={
                            estaCompartida ? (
                              <Badge variant="success" data-testid={`badge-coach-compartido-${coach.id}`}>
                                Compartida
                              </Badge>
                            ) : undefined
                          }
                          trailing={
                            estaCompartida ? (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={mutatingCoachId !== null}
                                data-testid={`btn-revocar-coach-${coach.id}`}
                                onClick={() => void revocarAccesoCoach(compartiendo, coach)}
                              >
                                {cargando ? "Revocando…" : "Revocar"}
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="default"
                                disabled={mutatingCoachId !== null}
                                data-testid={`btn-compartir-coach-${coach.id}`}
                                onClick={() => void compartirConCoach(compartiendo, coach)}
                              >
                                {cargando ? "Compartiendo…" : "Compartir"}
                              </Button>
                            )
                          }
                        />
                      );
                    })}
                  </ul>
                )}

                {shareError && (
                  <Alert variant="destructive" data-testid="error-compartir-plantilla">
                    {shareError}
                  </Alert>
                )}
              </DialogBody>

              <DialogFooter>
                <StudioButton variant="secondary" data-testid="btn-cerrar-compartir" onClick={cerrarCompartir}>
                  Cerrar
                </StudioButton>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={eliminando !== null} onOpenChange={(o) => !o && setEliminando(null)}>
        <DialogContent
          layout="sections"
          size="sm"
          aria-labelledby="rutinas-eliminar-titulo"
          data-testid="dialog-eliminar-plantilla"
        >
          {eliminando && (
            <>
              <DialogHeader>
                <DialogTitle id="rutinas-eliminar-titulo">Eliminar “{eliminando.nombre}”</DialogTitle>
                <DialogDescription>
                  Esta acción elimina tu plantilla y revoca el acceso a los entrenadores con quienes estaba compartida.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <StudioButton
                  variant="secondary"
                  disabled={eliminandoEnCurso}
                  onClick={() => setEliminando(null)}
                >
                  Cancelar
                </StudioButton>
                <StudioButton
                  variant="destructive"
                  loading={eliminandoEnCurso}
                  data-testid="btn-confirmar-eliminar-plantilla"
                  onClick={() => void confirmarEliminacion()}
                >
                  {eliminandoEnCurso ? "Eliminando…" : "Eliminar"}
                </StudioButton>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
