"use client";

import * as React from "react";
import { Card } from "@/components/ui/card";
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ArrowLeft } from "@/components/ui/icons";
import { StudioButton } from "@/components/coach/glass";
import { ConfirmarDescarte } from "@/components/coach/confirmaciones";
import type { RutinaGuardada } from "@/services/rutinas-service";
import { numerosSuperserieDelDia } from "@/lib/superseries";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { Ejercicio, DiaRutina, EjercicioEnRutina, PlanEntrenamiento } from "@/types/database.types";
import { useCatalogoBajoDemanda } from "@/lib/studio-hidratacion";
import { useArbolDePlan } from "@/lib/arbol-de-plan";
import { CabeceraConstructor } from "./cabecera-constructor";
import { ConfirmarBorrarDia } from "./confirmar-borrar-dia";
import type { BuilderExercise } from "./constructor-tipos";
import { AccionesDia, ComentariosYEtiquetas } from "./detalles-rutina";
import { PieConstructor } from "./pie-constructor";
import { RoutineBuilderWeeklyBoard } from "./routine-builder-weekly-board";
import { TarjetaEjercicio } from "./tarjeta-ejercicio";
import { useBorradorRutina } from "./use-borrador-rutina";
import { useCatalogoDeRutina } from "./use-catalogo-de-rutina";
import { useCopiarDia } from "./use-copiar-dia";
import { useEdicionDias } from "./use-edicion-dias";
import { useFiltrosCatalogo } from "./use-filtros-catalogo";
import { useEstadoGuardado, useGuardarRutina } from "./use-guardado-rutina";
import { useSalidaSinGuardar, type ConfirmacionConstructor } from "./use-salida-sin-guardar";
import { useValidacionRutina } from "./use-validacion-rutina";
import { useVentanasConstructor } from "./use-ventanas-constructor";
import { VentanasConstructor } from "./ventanas-constructor";
import { VistaDiaria } from "./vista-diaria";

export { DEFAULT_BUILDER_DAYS, TAGS_RUTINA_PREDEFINIDAS } from "./constructor-tipos";
export type { BuilderDay, BuilderExercise, SaveMode, TagRutina } from "./constructor-tipos";
export {
  buildGuardarRutinaPayload,
  clasificarErrorGuardado,
  esErrorDeRed,
  mapPlanToBuilderDays,
  resumenPayload,
} from "./rutina-payload";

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

/**
 * OPT-15 (GOZS-1667): el árbol de cada plan se pide al abrirlo. El editor se monta recién cuando el árbol
 * de `planInicial` está en el store: abrirlo antes lo mostraría vacío y guardar borraría los días.
 */
export function RoutineBuilderModal(props: RoutineBuilderModalProps) {
  const { isOpen, embedded = false, onClose, planInicial, onRoutineSaved } = props;
  const arbol = useArbolDePlan(isOpen && planInicial ? planInicial.id : null);
  // Rutina cuyo editor ya se montó con su árbol ("" = rutina nueva). Guardar cambia `updated_at` y `listo` da
  // false un instante: el editor abierto sigue montado; si no, pierde el aviso, el candado y los errores.
  const rutina = isOpen ? (planInicial?.id ?? "") : null;
  const [rutinaMontada, setRutinaMontada] = React.useState<string | null>(null);
  if (rutinaMontada !== rutina && (rutina === null || arbol.listo)) setRutinaMontada(rutina);
  // Al crear una rutina (o una versión) la pantalla pasa a la recién guardada: también es la de este editor.
  // Va en un ref porque el store avisa antes que un estado de React puesto en el mismo momento.
  const recienGuardadaRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!isOpen) recienGuardadaRef.current = null;
  }, [isOpen]);
  if (!isOpen || arbol.listo || rutinaMontada === rutina || recienGuardadaRef.current === rutina) {
    return (
      <RoutineBuilderEditor
        {...props}
        arbolListo={arbol.listo}
        onRoutineSaved={(guardada) => {
          recienGuardadaRef.current = guardada.plan.id;
          onRoutineSaved?.(guardada);
        }}
      />
    );
  }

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
            Volver a la biblioteca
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
  alumnoNombre = "Plantilla maestra",
  planInicial,
  nombresExistentes,
  soloLectura = false,
  diasIniciales,
  ejerciciosEnRutinaIniciales,
  catalogoEjercicios,
  onRoutineSaved,
  embedded = false,
  initialMode = "modal",
  arbolListo,
}: RoutineBuilderModalProps & { arbolListo: boolean }) {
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

  const borrador = useBorradorRutina({
    planInicial,
    alumnoId,
    diasIniciales,
    ejerciciosEnRutinaIniciales,
    catalogoEjercicios,
  });
  const { planName, setPlanName, comentarios, setComentarios, selectedTags, handleToggleTag, estado, setEstado, days, setDays } =
    borrador;
  const guardado = useEstadoGuardado(planInicial);
  const validacion = useValidacionRutina(planName, days);

  /** Rutina que está en pantalla ("" = nueva); null hasta la primera carga. */
  const cargadaRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!isOpen) {
      cargadaRef.current = null;
      borrador.setBaselineLista(false);
      guardado.lockRef.current = false;
      guardado.pendienteRef.current = null;
      return;
    }
    if (guardado.lockRef.current) return; // guardando o ya guardado: no pisar lo que hay en pantalla
    // OPT-15: con el editor ya montado, un árbol que se vació o que se está releyendo no reemplaza los días.
    if (!arbolListo) return;
    // Un sync o el catálogo que llega tarde no pisan lo que el coach ya escribió en esta misma rutina.
    const rutina = planInicial?.id ?? "";
    if (cargadaRef.current === rutina && borrador.difiereDeLaBase()) {
      borrador.completarNombres();
      return;
    }
    cargadaRef.current = rutina;
    guardado.reiniciar();
    validacion.reiniciar();
    borrador.cargar();
    borrador.setBaselineLista(true);
  }, [isOpen, arbolListo, planInicial, diasIniciales, ejerciciosEnRutinaIniciales, catalogoEjercicios]);

  const [confirmacion, setConfirmacion] = React.useState<ConfirmacionConstructor>(null);
  const edicion = useEdicionDias({
    days,
    setDays,
    onPedirBorrarDia: (index) => setConfirmacion({ tipo: "borrar-dia", index }),
  });
  const { currentDay } = edicion;

  const ofreceTambienPlantilla = Boolean(alumnoId) && !planInicial && !soloLectura;
  // Editando el plan asignado de un alumno: los cambios aplican solo a ese plan
  const esEdicionAlumno = Boolean(planInicial?.alumno_id) && !soloLectura;

  const handleSaveToSupabase = useGuardarRutina({
    isOpen,
    onClose,
    onRoutineSaved,
    planInicial,
    alumnoId,
    alumnoNombre,
    nombresExistentes,
    ofreceTambienPlantilla,
    borrador,
    edicion,
    validacion,
    guardado,
  });

  const salirPorAtrasRef = useSalidaSinGuardar({
    isOpen,
    saveSuccess: guardado.saveSuccess,
    borrador,
    onClose,
    setConfirmacion,
  });

  const ventanas = useVentanasConstructor(catalogoEjercicios);
  const copia = useCopiarDia(currentDay, planInicial);
  const filtros = useFiltrosCatalogo(catalogoEjercicios, "");
  const { catalogoPorId, ejerciciosArchivadosEnRutina } = useCatalogoDeRutina(days, catalogoEjercicios);

  if (!isOpen && embedded) return null;

  const handleClose = () => {
    if (borrador.difiereDeLaBase()) {
      setConfirmacion({ tipo: "salir", desdeAtras: false });
      return;
    }
    onClose();
  };

  const abrirCatalogo = () => ventanas.setShowCatalogModal(true);

  const handleAddExerciseToCurrentDay = (ej: Ejercicio) => {
    if (!currentDay) return;
    edicion.agregarEjercicioAlDia(ej);
    // GOZS-1486: la próxima búsqueda arranca vacía (el campo toma el foco al reabrir el catálogo).
    filtros.setBusqueda("");
    ventanas.setShowCatalogModal(false);
  };

  // Etiqueta visible por día (A1, A2…): cada día reinicia aunque el número interno del grupo sea global
  const numerosSuperserie = numerosSuperserieDelDia(currentDay?.ejercicios ?? []);
  const renderTarjetaEjercicio = (ej: BuilderExercise, index: number) => (
    <TarjetaEjercicio
      key={ej.id}
      ej={ej}
      index={index}
      soloLectura={soloLectura}
      numerosSuperserie={numerosSuperserie}
      catalogoPorId={catalogoPorId}
      edicion={edicion}
      validacion={validacion}
      ventanas={ventanas}
    />
  );

  const comentariosYEtiquetas = <ComentariosYEtiquetas borrador={borrador} />;

  const accionesDia = (
    <AccionesDia
      dias={days.length}
      soloLectura={soloLectura}
      edicion={edicion}
      onCopiarARutina={() => copia.setCopiaDia({ destino: "", copiando: false, error: null, hecho: null })}
    />
  );

  const ventanasDelConstructor = (
    <VentanasConstructor
      ventanas={ventanas}
      filtros={filtros}
      edicion={edicion}
      copia={copia}
      catalogoEjercicios={catalogoEjercicios}
      catalogoPorId={catalogoPorId}
      alumnoId={alumnoId}
      alumnoNombre={alumnoNombre}
      soloLectura={soloLectura}
      onAgregar={handleAddExerciseToCurrentDay}
    />
  );

  const diaABorrar = confirmacion?.tipo === "borrar-dia" ? days[confirmacion.index] : undefined;
  const confirmaciones = (
    <>
      <ConfirmarDescarte
        open={confirmacion?.tipo === "salir"}
        onSeguir={() => setConfirmacion(null)}
        descripcion="Tenés cambios sin guardar en esta rutina. Si salís ahora, se pierden."
        onDescartar={() => {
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
          if (confirmacion?.tipo === "borrar-dia") edicion.borrarDia(confirmacion.index);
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
        selectedDayIdx={edicion.selectedDayIdx}
        onSelectDayIdx={edicion.irADia}
        onAddDay={edicion.handleAddDay}
        onRemoveDay={edicion.handleRemoveDay}
        onAddExerciseToCurrentDay={handleAddExerciseToCurrentDay}
        onUpdateExercise={edicion.handleUpdateExercise}
        onUpdateSeries={edicion.handleUpdateSeries}
        onUpdateReps={edicion.handleUpdateReps}
        onUpdateDescanso={(exId, val) => edicion.handleUpdateExercise(exId, "descanso_segundos", val)}
        onRemoveExercise={edicion.handleRemoveExercise}
        onMoveExercise={(exId, dir) => {
          if (!currentDay) return;
          const idx = currentDay.ejercicios.findIndex((e) => e.id === exId);
          if (idx >= 0) edicion.handleMoveExercise(idx, dir);
        }}
        onDropExercise={edicion.handleDropExercise}
        onToggleSuperserie={edicion.handleToggleSuperset}
        onSave={handleSaveToSupabase}
        isSaving={guardado.isSaving}
        saveSuccess={guardado.saveSuccess}
        plantillaGuardada={guardado.plantillaGuardada}
        copiaPlantilla={guardado.copiaPlantilla}
        tambienPlantilla={ofreceTambienPlantilla ? guardado.tambienPlantilla : undefined}
        onTambienPlantillaChange={guardado.setTambienPlantilla}
        errorMessage={guardado.errorMessage}
        onSwitchToClassic={() => handleSetViewMode("modal")}
        renderEjercicio={renderTarjetaEjercicio}
        onOpenCatalog={abrirCatalogo}
        extrasPlan={comentariosYEtiquetas}
        accionesDia={accionesDia}
        ventanas={
          <>
            {ventanasDelConstructor}
            {confirmaciones}
          </>
        }
      />
    );
  }

  const cabecera = (
    <CabeceraConstructor
      embedded={embedded}
      esEdicionAlumno={esEdicionAlumno}
      alumnoNombre={alumnoNombre}
      onCambiarVista={handleSetViewMode}
      onCerrar={handleClose}
    />
  );

  const cuerpo = (
    <VistaDiaria
      embedded={embedded}
      borrador={borrador}
      edicion={edicion}
      validacion={validacion}
      ejerciciosArchivados={ejerciciosArchivadosEnRutina}
      comentariosYEtiquetas={comentariosYEtiquetas}
      accionesDia={accionesDia}
      renderEjercicio={renderTarjetaEjercicio}
      onAbrirCatalogo={abrirCatalogo}
      bloqueado={soloLectura || guardado.isSaving}
    />
  );

  const pie = (
    <PieConstructor
      borrador={borrador}
      guardado={guardado}
      planInicial={planInicial}
      alumnoId={alumnoId}
      alumnoNombre={alumnoNombre}
      soloLectura={soloLectura}
      esEdicionAlumno={esEdicionAlumno}
      ofreceTambienPlantilla={ofreceTambienPlantilla}
      onCancelar={handleClose}
      onGuardar={handleSaveToSupabase}
    />
  );

  if (embedded) {
    return (
      <Card className="flex w-full flex-col" data-testid="routine-builder-modal" data-constructor-rutina="">
        <div className="border-b border-border p-4 lg:p-5">{cabecera}</div>
        <div className="p-4 lg:p-5">{cuerpo}</div>
        {ventanasDelConstructor}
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
        {ventanasDelConstructor}
        {confirmaciones}
        {pie}
      </DialogContent>
    </Dialog>
  );
}
