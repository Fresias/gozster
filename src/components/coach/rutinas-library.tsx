"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { Alert } from "@/components/ui/alert";
import { Card } from "@/components/ui/card";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Lock, Plus } from "@/components/ui/icons";
import { PageHeader } from "@/components/ui/page-header";
import { ErrorSeccion } from "@/components/coach/error-seccion";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { ConfirmacionStudio } from "@/components/coach/confirmaciones";
import { StudioButton } from "@/components/coach/glass";
import { StudioTabsPanel, StudioTabsRaiz, StudioTabsSeccion } from "@/components/coach/glass/studio-tabs-seccion";
import {
  clasificarRutinas,
  entrenadoresCompartidosDePlan,
  entrenadoresElegiblesParaCompartir,
  esPlantillaCompartidaSoloLectura,
  filtrarRutinas,
  heredarTagsDePlantilla,
  nombreAutorPlantilla,
  nombreUnico,
  separarBorradores,
  separarPlantillasPorOrigen,
  tipoDePlan,
  fusionarRutinaGuardada,
} from "@/lib/rutinas-biblioteca";
import { registrarArbolesListos } from "@/lib/arbol-de-plan";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import {
  fetchPlanesYArbolAfectado,
  fetchPlanesYCompartidosLazy,
  type LiveSupabaseDataset,
} from "@/services/alumnos-service";
import { useDatasetVivo } from "@/components/coach/studio-datos";
import {
  asignarRutinaAAlumno,
  compartirPlantillaConEntrenador,
  duplicarPlantillaAMisPlantillas,
  eliminarPlantillaPropia,
  guardarRutinaComoPlantilla,
  revocarPlantillaCompartida,
  type RutinaGuardada,
} from "@/services/rutinas-service";
import type { EntrenadorStaff, PlanEntrenamiento } from "@/types/database.types";
import { mensajeDeError } from "@/lib/mensaje-error";
import { type SubTabBiblioteca, type PestanaPrincipal } from "@/components/coach/biblioteca-rutinas/tipos";
import { TarjetaRutina } from "@/components/coach/biblioteca-rutinas/tarjeta-rutina";
import { EstadoVacioRutinas } from "@/components/coach/biblioteca-rutinas/estado-vacio-rutinas";
import { FiltrosRutinas } from "@/components/coach/biblioteca-rutinas/filtros-rutinas";
import { DialogoCompartirPlantilla } from "@/components/coach/biblioteca-rutinas/dialogo-compartir";

// GOZS-1444: cada modal diferido lleva su propio límite (`loading: () => null`). Sin él, mientras baja su
// chunk el modal suspende hasta el límite de carga de la sección (`ConDatos`) y la página entera vuelve al
// esqueleto (y pierde el foco) al abrirlo en la primera carga.
const RoutineBuilderModal = dynamic(() =>
  import("@/components/coach/routine-builder/routine-builder-modal").then((m) => m.RoutineBuilderModal),
  { loading: () => null },
);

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
    archivada?: boolean;
  } | null>(null);
  const [asignando, setAsignando] = React.useState<PlanEntrenamiento | null>(null);
  const [compartiendo, setCompartiendo] = React.useState<PlanEntrenamiento | null>(null);
  const [eliminando, setEliminando] = React.useState<PlanEntrenamiento | null>(null);
  /** Queda guardada para que el título no se vacíe durante la animación de salida. */
  const [ultimaEliminada, setUltimaEliminada] = React.useState<PlanEntrenamiento | null>(null);
  if (eliminando && eliminando !== ultimaEliminada) setUltimaEliminada(eliminando);
  const [alumnoElegido, setAlumnoElegido] = React.useState("");
  const [enCurso, setEnCurso] = React.useState(false);
  const [mutatingCoachId, setMutatingCoachId] = React.useState<string | null>(null);
  const [duplicandoId, setDuplicandoId] = React.useState<string | null>(null);
  const [guardandoPlantillaId, setGuardandoPlantillaId] = React.useState<string | null>(null);
  const [eliminandoEnCurso, setEliminandoEnCurso] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [shareError, setShareError] = React.useState<string | null>(null);
  const [selectedTag, setSelectedTag] = React.useState<string>("Todos");
  const [busqueda, setBusqueda] = React.useState<string>("");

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
   * OPT-07: el plan, su árbol y los otros planes que tocó `guardar_rutina_con_arbol` entran directo a la
   * Biblioteca, sin releer nada.
   */
  const aplicarRutinaGuardada = (guardada: RutinaGuardada) => {
    setDataset((prev) => ({
      ...prev,
      ...fusionarRutinaGuardada(prev, guardada.plan, guardada, guardada.otrosPlanes),
    }));
    // OPT-15: el árbol que vino con el guardado ya es el de la versión nueva; sin anotarlo se volvía a pedir.
    const { id, updated_at } = guardada.plan;
    useCoachStudioStore.setState((s) =>
      s.planes.some((p) => p.id === id && p.updated_at === updated_at)
        ? registrarArbolesListos(s, { [id]: updated_at ?? null })
        : s,
    );
  };

  /** OPT-07: aplica las filas que devolvió `activar_rutina` (la activada y las archivadas), sin recargar. */
  const aplicarPlanesCambiados = (cambiados: PlanEntrenamiento[]) => {
    if (cambiados.length === 0) return;
    const porId = new Map(cambiados.map((p) => [p.id, p]));
    setDataset((prev) => ({
      ...prev,
      planes: prev.planes.map((p) => {
        const nuevo = porId.get(p.id);
        return nuevo ? { ...p, ...nuevo } : p;
      }),
    }));
  };

  const recargar = async () => {
    // GOZS-1591: Rutinas no pide el catálogo de ejercicios; lo pide el constructor al abrirse
    // (`useCatalogoBajoDemanda`) y lo edita la sección Ejercicios.
    // ADR-007 T05b: recarga acotada a `planes_entrenamiento` + `planes_compartidos` (sin cobros ni perfiles).
    const planesRes = await fetchPlanesYCompartidosLazy({
      userRol: dataset.currentUserRol,
    });
    // OPT-15 (GOZS-1667): no se relee el árbol de todos los planes. Queda el ya cargado de los planes que
    // siguen vigentes; si alguno cambió, su `updated_at` no coincide y se vuelve a pedir al abrirlo.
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
      dias: diasPrevios,
      ejerciciosEnRutina: dataset.ejerciciosEnRutina.filter((e) => diaIdsPrevios.has(e.dia_id)),
    };
    setDataset((prev) => ({
      ...fresco,
      ejercicios: prev.ejercicios,
      ejerciciosError: prev.ejerciciosError,
      catalogoPendiente: prev.catalogoPendiente,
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
      setShareError(mensajeDeError(e, "No pudimos compartir la plantilla. Intentá de nuevo.", "coach.rutinas.biblioteca"));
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
      setShareError(mensajeDeError(e, "No pudimos revocar el acceso. Intentá de nuevo.", "coach.rutinas.biblioteca"));
    } finally {
      setMutatingCoachId(null);
    }
  };

  const duplicarPlantilla = async (plan: PlanEntrenamiento) => {
    if (duplicandoId) return;
    setDuplicandoId(plan.id);
    setError(null);
    try {
      const nuevoNombre = nombreUnico(plan.nombre, nombresExistentes);
      const nuevoId = await duplicarPlantillaAMisPlantillas(plan.id, nuevoNombre);
      await recargarRutinas(nuevoId ? [nuevoId] : []);
      setBuilder(null);
      setActiveMainTab("biblioteca");
      setSubTab("plantillas");
      toast.success(`Duplicaste “${plan.nombre}” como “${nuevoNombre}” en Mis plantillas.`);
    } catch (e) {
      setError(mensajeDeError(e, "No pudimos duplicar la plantilla. Intentá de nuevo.", "coach.rutinas.biblioteca"));
    } finally {
      setDuplicandoId(null);
    }
  };

  const guardarComoPlantilla = async (plan: PlanEntrenamiento) => {
    if (guardandoPlantillaId) return;
    setGuardandoPlantillaId(plan.id);
    setError(null);
    try {
      const nuevoNombre = nombreUnico(plan.nombre, nombresExistentes);
      const nuevoId = await guardarRutinaComoPlantilla(plan.id, nuevoNombre);
      await recargarRutinas(nuevoId ? [nuevoId] : []);
      // GOZS-1408: igual que «Duplicar», se pasa a «Mis plantillas» para que la copia quede a la vista.
      setSubTab("plantillas");
      toast.success(`Guardaste “${plan.nombre}” como plantilla “${nuevoNombre}” en Mis plantillas. La rutina del alumno no cambió.`);
    } catch (e) {
      setError(mensajeDeError(e, "No pudimos guardar la rutina como plantilla. Intentá de nuevo.", "coach.rutinas.biblioteca"));
    } finally {
      setGuardandoPlantillaId(null);
    }
  };

  const confirmarEliminacion = async () => {
    if (!eliminando || eliminandoEnCurso) return;
    setEliminandoEnCurso(true);
    setError(null);
    try {
      const planEliminado = eliminando;
      await eliminarPlantillaPropia(planEliminado.id);
      setDataset((prev) => ({
        ...prev,
        planes: prev.planes.filter((p) => p.id !== planEliminado.id),
        planesCompartidos: (prev.planesCompartidos ?? []).filter((pc) => pc.plan_id !== planEliminado.id),
      }));
      setEliminando(null);
      toast.success(`Eliminaste la plantilla “${planEliminado.nombre}”.`);
    } catch (e) {
      setError(mensajeDeError(e, "No pudimos eliminar la plantilla. Intentá de nuevo.", "coach.rutinas.biblioteca"));
      setEliminando(null);
    } finally {
      setEliminandoEnCurso(false);
    }
  };

  const confirmarAsignacion = async () => {
    if (!asignando || !alumnoElegido) return;
    setEnCurso(true);
    setError(null);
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
      else toast("La rutina se asignó, pero no pudimos cargarla. Recargá la página para verla.");
    } catch (e) {
      setError(mensajeDeError(e, "No pudimos asignar la rutina. Intentá de nuevo.", "coach.rutinas.biblioteca"));
    } finally {
      setEnCurso(false);
    }
  };

  /** Sin `planId` la acción ya aplicó lo que devolvió el servidor (OPT-07) y no se recarga. */
  const cambiarEstado = async (accion: () => Promise<void>, planId?: string) => {
    setError(null);
    try {
      await accion();
      if (planId) await recargarRutinas([planId]);
    } catch (e) {
      setError(mensajeDeError(e, "No pudimos cambiar el estado. Intentá de nuevo.", "coach.rutinas.biblioteca"));
    }
  };

  const fila = (
    plan: PlanEntrenamiento,
    opciones: { alumno?: boolean; archivada?: boolean; compartida?: boolean },
  ) => (
    <TarjetaRutina
      key={plan.id}
      plan={plan}
      opciones={opciones}
      dataset={dataset}
      entrenadoresStaff={entrenadoresStaff}
      planesCompartidos={planesCompartidos}
      setBuilder={setBuilder}
      setActiveMainTab={setActiveMainTab}
      nombreAlumno={nombreAlumno}
      duplicarPlantilla={duplicarPlantilla}
      setError={setError}
      setAsignando={setAsignando}
      guardarComoPlantilla={guardarComoPlantilla}
      guardandoPlantillaId={guardandoPlantillaId}
      abrirCompartir={abrirCompartir}
      setEliminando={setEliminando}
      cambiarEstado={cambiarEstado}
      aplicarPlanesCambiados={aplicarPlanesCambiados}
      duplicandoId={duplicandoId}
    />
  );

  const renderEmptyState = (tipo: SubTabBiblioteca) => (
    <EstadoVacioRutinas
      tipo={tipo}
      selectedTag={selectedTag}
      busqueda={busqueda}
      setSelectedTag={setSelectedTag}
      setBusqueda={setBusqueda}
      setBuilder={setBuilder}
      setActiveMainTab={setActiveMainTab}
      compartidasConmigo={compartidasConmigo}
      setSubTab={setSubTab}
      deAlumnos={deAlumnos}
      plantillas={plantillas}
    />
  );

  const lista = (
    planes: PlanEntrenamiento[],
    opciones: { alumno?: boolean; archivada?: boolean; compartida?: boolean },
    tipo: SubTabBiblioteca,
  ) =>
    planes.length === 0 ? (
      dataset.planesError && dataset.planes.length === 0 ? (
        <ErrorSeccion
          forma="bloque"
          titulo="No pudimos cargar las rutinas"
          onReintentar={() => void reintentarCargaPlanes()}
          reintentando={reintentandoPlanes}
          data-testid="rutinas-load-error"
          testIdReintentar="btn-reintentar-carga-rutinas"
        />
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
    Boolean(builder?.archivada) ||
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

      {/* Tabs principales: Rutinas y plantillas y Constructor visual. GOZS-1591: el catálogo de ejercicios vive en la sección Ejercicios. */}
      <StudioTabsRaiz
        value={activeMainTab}
        onValueChange={(val) => elegirPestanaPrincipal(val as PestanaPrincipal)}
        className="w-full"
      >
        {/* R6: la tira se desplaza dentro de su contenedor y nunca empuja a `main` */}
        <div className="s-desplaza">
        <StudioTabsSeccion<PestanaPrincipal>
          value={activeMainTab}
          onChange={elegirPestanaPrincipal}
          size="lg"
          aria-label="Secciones de rutinas"
          data-testid="rutinas-main-nav-tabs"
          options={[
            {
              value: "biblioteca",
              label: (
                <>
                  Rutinas y plantillas
                  <span className="sr-only"> (Biblioteca &amp; Plantillas)</span>
                </>
              ),
              testId: "tab-biblioteca-plantillas",
            },
            { value: "constructor", label: "Constructor visual", testId: "tab-constructor-visual" },
          ]}
        />
        </div>

        <StudioTabsPanel value="biblioteca" className="space-y-4 pt-3">
          <StudioTabsRaiz value={subTab} onValueChange={setSubTab} className="w-full space-y-4">
            {/* Header Unificado: Selectores de Pestañas ('De alumnos', 'Plantillas', ...) + Barra de Filtros (Búsqueda y Objetivos) */}
            <FiltrosRutinas
              subTab={subTab}
              setSubTab={setSubTab}
              misPlantillasFiltradas={misPlantillasFiltradas}
              vigentesFiltradas={vigentesFiltradas}
              compartidasFiltradas={compartidasFiltradas}
              borradoresFiltrados={borradoresFiltrados}
              archivadasFiltradas={archivadasFiltradas}
              busqueda={busqueda}
              setBusqueda={setBusqueda}
              selectedTag={selectedTag}
              setSelectedTag={setSelectedTag}
            />

            <StudioTabsPanel value="alumnos">
              {lista(vigentesFiltradas, { alumno: true }, "alumnos")}
            </StudioTabsPanel>
            <StudioTabsPanel value="plantillas">
              {lista(misPlantillasFiltradas, {}, "plantillas")}
            </StudioTabsPanel>
            <StudioTabsPanel value="compartidas">
              {lista(compartidasFiltradas, { compartida: true }, "compartidas")}
            </StudioTabsPanel>
            <StudioTabsPanel value="borradores">
              {lista(borradoresFiltrados, { alumno: true }, "borradores")}
            </StudioTabsPanel>
            <StudioTabsPanel value="archivadas">
              {lista(archivadasFiltradas, { alumno: true, archivada: true }, "archivadas")}
            </StudioTabsPanel>
          </StudioTabsRaiz>

          {error && !asignando && <Alert variant="destructive">{error}</Alert>}
        </StudioTabsPanel>

        <StudioTabsPanel value="constructor" className="space-y-4 pt-3">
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
                  : "Plantilla maestra"
              }
              planInicial={builder?.plan ?? null}
              nombresExistentes={nombresExistentes}
              soloLectura={builderSoloLectura}
              diasIniciales={dataset.dias}
              ejerciciosEnRutinaIniciales={dataset.ejerciciosEnRutina}
              onRoutineSaved={(guardada) => {
                aplicarRutinaGuardada(guardada);
                // GOZS-1408: una plantilla guardada desde el constructor se ve al volver a la biblioteca.
                if (tipoDePlan(guardada.plan) === "PLANTILLA") setSubTab("plantillas");
              }}
            />
          )}
        </StudioTabsPanel>
      </StudioTabsRaiz>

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
            <StudioButton variant="outline" onClick={cerrarAsignacion}>
              Cancelar
            </StudioButton>
            <StudioButton disabled={!alumnoElegido} loading={enCurso} onClick={confirmarAsignacion}>
              {enCurso ? "Asignando…" : "Asignar"}
            </StudioButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <DialogoCompartirPlantilla
        compartiendo={compartiendo}
        cerrarCompartir={cerrarCompartir}
        entrenadoresElegibles={entrenadoresElegibles}
        compartidosActualesSet={compartidosActualesSet}
        mutatingCoachId={mutatingCoachId}
        revocarAccesoCoach={revocarAccesoCoach}
        compartirConCoach={compartirConCoach}
        shareError={shareError}
      />

      <ConfirmacionStudio
        open={eliminando !== null}
        onOpenChange={(o) => !o && setEliminando(null)}
        title={`¿Eliminar «${ultimaEliminada?.nombre ?? ""}»?`}
        titleId="rutinas-eliminar-titulo"
        description="Se borra tu plantilla y la dejan de ver los entrenadores con quienes la compartiste."
        confirmLabel="Eliminar plantilla"
        busyLabel="Eliminando…"
        destructive
        busy={eliminandoEnCurso}
        onConfirm={() => void confirmarEliminacion()}
        testIds={{ confirm: "btn-confirmar-eliminar-plantilla" }}
        data-testid="dialog-eliminar-plantilla"
      />
    </section>
  );
}
