"use client";

import * as React from "react";
import type { Perfil } from "@/types/database.types";
import { Alert } from "@/components/ui/alert";
import { Chip } from "@/components/ui/chip";
import { DescriptionItem, DescriptionList } from "@/components/ui/description-list";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AlertTriangle, ArrowLeft, ArrowRight, Check, Info, Plus, Zap } from "@/components/ui/icons";
import { OptionCard, OptionCardGroup } from "@/components/ui/option-card";
import { Field } from "@/components/ui/field";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { StudioButton } from "@/components/coach/glass";
import { useArbolDePlan } from "@/lib/arbol-de-plan";
import {
  PLANTILLAS_GENERICAS,
  type PlantillaGenerica,
} from "@/services/plantillas-genericas";
import { obtenerPlantillasGenericasDisponibles } from "@/services/rutinas-service";
import {
  etiquetasDeRutinas,
  filtrarRutinasAsignables,
  type FiltrosRutinasAsignables,
  type RutinaAsignable,
} from "@/lib/rutinas-asignables";
import { useVolverFoco } from "./use-volver-foco";
import { crearCacheFresca } from "@/lib/frescura";
import { getStorageUser } from "@/lib/user-storage";

/**
 * OPT-11 (e4): ids de las plantillas genéricas (catálogo fijo, GOZS-1381) por usuario, 5 minutos.
 * Las plantillas propias del coach no entran en esta lista, así que crearlas o editarlas no la cambia.
 * Una lista vacía no se guarda: la RPC devuelve [] también ante un error.
 */
const PLANTILLAS_GENERICAS_FRESCURA_MS = 5 * 60_000;
const cachePlantillasGenericas = crearCacheFresca<string[]>(PLANTILLAS_GENERICAS_FRESCURA_MS);

export interface AssignRoutinePreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  alumno: Perfil | null;
  onConfirmAssign: (alumnoId: string, plantillaId: string) => Promise<void>;
  plantillas?: PlantillaGenerica[];
  /**
   * Ids de plantillas que existen en la base (GOZS-1381). `undefined`: el modal los consulta al
   * abrirse; `null`: todavía cargando. Solo se ofrecen las plantillas cuyo id está en la lista.
   */
  idsDisponibles?: readonly string[] | null;
  /** GOZS-1497: plantillas propias y rutinas de otros alumnos (`construirRutinasAsignables`). */
  rutinas?: readonly RutinaAsignable[];
  /** GOZS-1497: abre el constructor vacío para este alumno (ofrece «Guardar también como plantilla»). */
  onCrearNueva?: (alumno: Perfil) => void;
}

const FILTROS_INICIALES: FiltrosRutinasAsignables = {
  busqueda: "",
  origen: "todas",
  alumnoId: "",
  etiqueta: "",
};
const SIN_RUTINAS: readonly RutinaAsignable[] = [];

/**
 * Modal de Previsualización y Confirmación de Rutinas Genéricas (GOZS-245).
 * Criterios de Aceptación:
 * - GIVEN un alumno sin rutina
 * - WHEN toca Asignar rutina (rayito)
 * - THEN se abre un preview con las rutinas genéricas, el coach elige una,
 *   se muestra confirmación y recién entonces se asigna.
 */
export function AssignRoutinePreviewModal({
  isOpen,
  onClose,
  alumno,
  onConfirmAssign,
  plantillas: catalogo = PLANTILLAS_GENERICAS,
  idsDisponibles: idsDisponiblesProp,
  rutinas = SIN_RUTINAS,
  onCrearNueva,
}: AssignRoutinePreviewModalProps) {
  const [idsCargados, setIdsCargados] = React.useState<readonly string[] | null>(null);
  const idsDisponibles = idsDisponiblesProp !== undefined ? idsDisponiblesProp : idsCargados;
  // Solo se ofrece lo que existe en la base: una plantilla sin fila da GZ010 al asignar.
  const todas = React.useMemo<RutinaAsignable[]>(
    () => [
      ...(idsDisponibles ? catalogo.filter((p) => idsDisponibles.includes(p.id)) : []).map(
        (p): RutinaAsignable => ({ ...p, origen: "generica" }),
      ),
      ...rutinas,
    ],
    [catalogo, idsDisponibles, rutinas],
  );
  const [filtros, setFiltros] = React.useState<FiltrosRutinasAsignables>(FILTROS_INICIALES);
  const plantillas = React.useMemo(() => filtrarRutinasAsignables(todas, filtros), [todas, filtros]);
  const alumnosConRutinas = React.useMemo(() => {
    const vistos = new Map<string, string>();
    for (const r of rutinas) if (r.alumnoId && r.alumnoNombre) vistos.set(r.alumnoId, r.alumnoNombre);
    return [...vistos].sort((a, b) => a[1].localeCompare(b[1], "es"));
  }, [rutinas]);
  const etiquetas = React.useMemo(() => etiquetasDeRutinas(todas), [todas]);
  const cargando = idsDisponibles === null;
  const [selectedPlantillaId, setSelectedPlantillaId] = React.useState<string>(
    plantillas[0]?.id || "",
  );
  const [showConfirmation, setShowConfirmation] = React.useState(false);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [errorAsignacion, setErrorAsignacion] = React.useState<string | null>(null);
  /** M19: el paso 1 entra desde la izquierda solo cuando se vuelve desde la confirmación. */
  const [volvio, setVolvio] = React.useState(false);

  React.useEffect(() => {
    if (!isOpen || idsDisponiblesProp !== undefined) return;
    let vigente = true;
    const clave = getStorageUser();
    if (cachePlantillasGenericas.faltaParaVencer(clave) > 0) {
      setIdsCargados(cachePlantillasGenericas.leer(clave));
      return;
    }
    setIdsCargados(null);
    obtenerPlantillasGenericasDisponibles().then((ids) => {
      if (ids.length > 0) cachePlantillasGenericas.guardar(clave, ids);
      if (vigente) setIdsCargados(ids);
    });
    return () => {
      vigente = false;
    };
  }, [isOpen, idsDisponiblesProp]);

  // Al abrir: sin selección (cae en la primera visible), sin filtros y en el paso 1
  React.useEffect(() => {
    if (isOpen) {
      setSelectedPlantillaId("");
      setFiltros(FILTROS_INICIALES);
      setShowConfirmation(false);
      setIsSubmitting(false);
      setErrorAsignacion(null);
      setVolvio(false);
    }
  }, [isOpen]);

  // Si un filtro oculta la elegida, queda elegida la primera visible
  const plantillaSeleccionada: RutinaAsignable | undefined =
    plantillas.find((p) => p.id === selectedPlantillaId) || plantillas[0];
  // OPT-15 (GOZS-1667): el detalle de días de una plantilla propia o de alumno se pide al elegirla.
  // Las genéricas son del catálogo fijo y ya traen sus días.
  const arbolSeleccionada = useArbolDePlan(
    isOpen && plantillaSeleccionada && plantillaSeleccionada.origen !== "generica" ? plantillaSeleccionada.id : null,
  );

  const abierto = isOpen && alumno !== null;
  useVolverFoco(abierto);
  // Durante la salida (M3) el padre ya pudo soltar al alumno: se dibuja el último.
  const ultimoAlumno = React.useRef<Perfil | null>(alumno);
  if (alumno) ultimoAlumno.current = alumno;
  const alumnoVisible = alumno ?? ultimoAlumno.current;

  if (!isOpen && !ultimoAlumno.current) return null;
  if (!alumnoVisible) return null;

  const handleProcederConfirmacion = () => {
    if (!plantillaSeleccionada) return;
    setShowConfirmation(true);
  };

  const handleVolverAlPreview = () => {
    setVolvio(true);
    setShowConfirmation(false);
  };

  const handleEjecutarAsignacion = async () => {
    if (!plantillaSeleccionada) return;
    setIsSubmitting(true);
    setErrorAsignacion(null);
    try {
      await onConfirmAssign(alumnoVisible.id, plantillaSeleccionada.id);
      onClose();
    } catch (err) {
      setErrorAsignacion(
        err instanceof Error ? err.message : "No pudimos asignar la rutina. Intenta de nuevo.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const totalEjercicios =
    plantillaSeleccionada?.dias.reduce((acc, d) => acc + d.ejercicios.length, 0) ?? 0;

  return (
    <Dialog open={abierto} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        layout="sections"
        size="lg"
        fullOnMobile
        aria-labelledby="assign-routine-preview-title"
      >
        <DialogHeader>
          <DialogTitle id="assign-routine-preview-title" className="inline-flex items-center gap-2">
            <Zap className="s-ic s-ic-20" aria-hidden="true" />
            Asignar Rutina a {alumnoVisible.nombre_completo}
          </DialogTitle>
          <DialogDescription>
            Previsualizá y elegí una plantilla o la rutina de otro alumno antes de confirmar la asignación.
          </DialogDescription>
        </DialogHeader>

        <DialogBody>
          {!showConfirmation || !plantillaSeleccionada ? (
            /* PASO 1: SELECCIÓN Y PREVIEW (genéricas, mis plantillas y rutinas de alumnos) */
            <div
              className={volvio ? "s-paso-vista space-y-5" : "space-y-5"}
              data-dir={volvio ? "atras" : undefined}
              data-testid="seccion-preview-rutinas"
            >
              <p className="s-t-sec flex items-start gap-1.5 text-muted-foreground" data-testid="ayuda-plantilla-vs-rutina">
                <Info className="s-ic s-ic-16 mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  Una <strong className="s-t-strong text-foreground">plantilla</strong> es una rutina base sin alumno,
                  para reutilizar. Una <strong className="s-t-strong text-foreground">rutina de alumno</strong> es la
                  que ya tiene asignada un atleta. Elijas la que elijas, {alumnoVisible.nombre_completo} recibe una
                  copia propia: editarla no cambia el original.
                </span>
              </p>

              {todas.length > 0 && (
                <div className="grid gap-3 sm:grid-cols-2" data-testid="filtros-rutinas-asignables">
                  <Field label="Buscar por nombre">
                    <SearchInput
                      value={filtros.busqueda}
                      onChange={(e) => setFiltros((f) => ({ ...f, busqueda: e.target.value }))}
                      onClear={() => setFiltros((f) => ({ ...f, busqueda: "" }))}
                      placeholder="Ej. Fuerza"
                      data-testid="buscar-rutina-asignable"
                    />
                  </Field>
                  <Field label="Origen">
                    <Select
                      value={filtros.origen}
                      onChange={(e) => {
                        const origen = e.target.value as FiltrosRutinasAsignables["origen"];
                        setFiltros((f) => ({ ...f, origen, alumnoId: origen === "alumno" || origen === "todas" ? f.alumnoId : "" }));
                      }}
                      data-testid="filtro-origen-rutina"
                      options={[
                        { value: "todas", label: "Todas" },
                        { value: "generica", label: "Genéricas" },
                        { value: "mia", label: "Mis plantillas" },
                        { value: "alumno", label: "De alumnos" },
                      ]}
                    />
                  </Field>
                  {alumnosConRutinas.length > 0 && (
                    <Field label="Alumno">
                      <Select
                        value={filtros.alumnoId}
                        onChange={(e) => {
                          const alumnoId = e.target.value;
                          setFiltros((f) => ({ ...f, alumnoId, origen: alumnoId ? "alumno" : f.origen }));
                        }}
                        data-testid="filtro-alumno-rutina"
                        options={[
                          { value: "", label: "Todos" },
                          ...alumnosConRutinas.map(([id, nombre]) => ({ value: id, label: nombre })),
                        ]}
                      />
                    </Field>
                  )}
                  {etiquetas.length > 0 && (
                    <Field label="Enfoque">
                      <Select
                        value={filtros.etiqueta}
                        onChange={(e) => setFiltros((f) => ({ ...f, etiqueta: e.target.value }))}
                        data-testid="filtro-etiqueta-rutina"
                        options={[
                          { value: "", label: "Todos" },
                          ...etiquetas.map((t) => ({ value: t, label: t })),
                        ]}
                      />
                    </Field>
                  )}
                </div>
              )}

              <div className="space-y-2">
                <p id="assign-routine-plantillas-rotulo" className="s-t-label text-muted-foreground">
                  Rutinas para asignar ({plantillas.length})
                </p>
                {cargando && (
                  <p className="s-t-sec text-muted-foreground" role="status" data-testid="plantillas-genericas-cargando">
                    Buscando plantillas disponibles…
                  </p>
                )}
                {!cargando && todas.length === 0 && (
                  <Alert data-testid="plantillas-genericas-vacio">
                    No hay plantillas genéricas cargadas en esta base. Asigná una rutina desde «Mis Plantillas».
                  </Alert>
                )}
                {todas.length > 0 && plantillas.length === 0 && (
                  <p className="s-t-sec text-muted-foreground" role="status" data-testid="rutinas-asignables-sin-resultados">
                    Ninguna rutina coincide con la búsqueda o los filtros.
                  </p>
                )}
                <OptionCardGroup aria-labelledby="assign-routine-plantillas-rotulo">
                  {plantillas.map((plantilla) => {
                    const isSelected = plantilla.id === plantillaSeleccionada?.id;
                    return (
                      <OptionCard
                        key={plantilla.id}
                        name="assign-routine-plantilla"
                        value={plantilla.id}
                        checked={isSelected}
                        onChange={() => setSelectedPlantillaId(plantilla.id)}
                        data-testid={`opcion-plantilla-${plantilla.id}`}
                        title={
                          <span className="inline-flex flex-wrap items-center gap-2">
                            {plantilla.nombre}
                            <Chip>{plantilla.categoria}</Chip>
                            {isSelected && (
                              <span className="s-t-sec inline-flex items-center gap-1 text-foreground">
                                <Check className="s-ic s-ic-16" aria-hidden="true" />
                                Seleccionada
                              </span>
                            )}
                          </span>
                        }
                        description={plantilla.descripcion}
                      />
                    );
                  })}
                </OptionCardGroup>
              </div>

              {/* Caja de Previsualización Quirúrgica de la Rutina (M21: fundido al cambiar de opción) */}
              {plantillaSeleccionada && (
                <div
                  key={plantillaSeleccionada.id}
                  className="s-bloque--borde s-cambia space-y-4"
                  data-testid="preview-rutina-generica"
                >
                  <div className="border-b border-border pb-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="s-t-label text-muted-foreground">
                        Previsualización de la Rutina
                      </span>
                      {arbolSeleccionada.listo && (
                        <span className="s-t-sec text-subtle-foreground">
                          {plantillaSeleccionada.dias.length} Día(s) · {totalEjercicios} Ejercicios
                        </span>
                      )}
                    </div>
                    <h3 className="s-t-bs mt-1 text-foreground">{plantillaSeleccionada.nombre}</h3>
                    {plantillaSeleccionada.comentarios && (
                      <p className="s-t-sec mt-1 text-muted-foreground">
                        "{plantillaSeleccionada.comentarios}"
                      </p>
                    )}
                  </div>

                  {!arbolSeleccionada.listo && (
                    <div className="s-t-sec flex flex-col items-start gap-2 text-muted-foreground" role="status" data-testid="preview-rutina-cargando">
                      <p>{arbolSeleccionada.error ? "No pudimos cargar los días de esta rutina." : "Cargando los días de la rutina…"}</p>
                      {arbolSeleccionada.error && (
                        <StudioButton variant="secondary" size="sm" onClick={arbolSeleccionada.reintentar}>
                          Reintentar
                        </StudioButton>
                      )}
                    </div>
                  )}

                  {/* Detalle de Días y Ejercicios */}
                  <div className="space-y-4">
                    {plantillaSeleccionada.dias.map((dia) => (
                      <div key={dia.id} className="s-bloque space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="s-t-strong flex items-center gap-1.5 text-foreground">
                            <span className="s-dot" aria-hidden="true" />
                            {dia.nombre}
                            {dia.repetible && <Chip>Repetible</Chip>}
                          </h4>
                          <span className="s-t-sec text-subtle-foreground">
                            {dia.ejercicios.length} ejercicios
                          </span>
                        </div>

                        <div className="divide-y divide-border">
                          {dia.ejercicios.map((ej) => (
                            <div
                              key={ej.orden}
                              className="s-t-body flex flex-col justify-between gap-1 py-2.5 first:pt-1 last:pb-1 sm:flex-row sm:items-center"
                            >
                              <div className="flex min-w-0 items-start gap-2.5">
                                <span className="s-t-num shrink-0 text-muted-foreground">{ej.orden}</span>
                                <div className="min-w-0">
                                  <span className="s-t-strong text-foreground">{ej.nombre}</span>
                                  {ej.notas && (
                                    <p className="s-t-sec text-subtle-foreground">{ej.notas}</p>
                                  )}
                                </div>
                              </div>

                              <div className="flex shrink-0 items-center gap-2 pl-7 text-muted-foreground sm:pl-0">
                                <span className="s-t-num text-foreground">
                                  {ej.series} × {ej.repeticiones}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>{ej.descanso_segundos}s desc.</span>
                                {ej.rpe_objetivo && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <Chip>RPE {ej.rpe_objetivo}</Chip>
                                  </>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* PASO 2: CONFIRMACIÓN EXPLÍCITA ANTES DE ASIGNAR (M19: avanza sobre el eje X) */
            <div
              className="s-paso-vista s-bloque space-y-4 text-center"
              data-testid="seccion-confirmacion-asignacion"
            >
              <AlertTriangle className="s-ic s-ic-24 s-c-aviso mx-auto" aria-hidden="true" />

              <div>
                <h3 className="s-t-bs text-foreground">¿Confirmar asignación de rutina?</h3>
                <p className="s-t-body mx-auto mt-1 max-w-md text-muted-foreground">
                  Estás a punto de asignar una copia de «{plantillaSeleccionada.nombre}» a{" "}
                  <strong className="s-t-strong text-foreground">{alumnoVisible.nombre_completo}</strong>.
                </p>
              </div>

              <div className="s-card mx-auto max-w-md space-y-2 p-3 text-left">
                <DescriptionList>
                  <DescriptionItem label="Atleta:">{alumnoVisible.nombre_completo}</DescriptionItem>
                  <DescriptionItem label="Rutina a clonar:">{plantillaSeleccionada.nombre}</DescriptionItem>
                  <DescriptionItem label="Estado resultante:">
                    <Chip variant="success">ACTIVO</Chip>
                  </DescriptionItem>
                </DescriptionList>
                <p className="s-t-sec flex items-start gap-1.5 border-t border-border pt-2 text-subtle-foreground">
                  <Info className="s-ic s-ic-16 shrink-0" aria-hidden="true" />
                  Esta rutina se clonará de forma independiente para el atleta. Podrás ajustarla luego según su evolución.
                </p>
              </div>
            </div>
          )}

          {errorAsignacion && (
            <Alert variant="destructive" className="mt-4">
              {errorAsignacion}
            </Alert>
          )}
        </DialogBody>

        <DialogFooter className="s-dialogo__pie--entre">
          {!showConfirmation ? (
            <>
              <StudioButton
                variant="secondary"
                onClick={onClose}
                data-testid="btn-cancelar-preview"
              >
                Cancelar
              </StudioButton>
              {onCrearNueva && (
                <StudioButton
                  variant="outline"
                  onClick={() => onCrearNueva(alumnoVisible)}
                  data-testid="btn-crear-rutina-nueva"
                >
                  <Plus className="s-ic s-ic-16" aria-hidden="true" />
                  Crear rutina nueva
                </StudioButton>
              )}
              <StudioButton
                variant="default"
                disabled={!plantillaSeleccionada}
                onClick={handleProcederConfirmacion}
                data-testid="btn-continuar-confirmacion"
              >
                Elegir esta rutina
                <ArrowRight className="s-ic s-ic-16" aria-hidden="true" />
              </StudioButton>
            </>
          ) : (
            <>
              <StudioButton
                variant="secondary"
                disabled={isSubmitting}
                onClick={handleVolverAlPreview}
                data-testid="btn-volver-preview"
              >
                <ArrowLeft className="s-ic s-ic-16" aria-hidden="true" />
                Volver al Preview
              </StudioButton>
              <StudioButton
                variant="default"
                loading={isSubmitting}
                onClick={handleEjecutarAsignacion}
                data-testid="btn-confirmar-asignacion"
              >
                {isSubmitting ? "Asignando rutina..." : "Confirmar y Asignar"}
              </StudioButton>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
