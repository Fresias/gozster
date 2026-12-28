"use client";

import * as React from "react";
import { CloudOff } from "@/components/ui/icons";
import { Alert } from "@/components/ui/alert";
import { ErrorSeccion } from "@/components/coach/error-seccion";
import { useEsMovil } from "@/components/coach/glass/studio-button";
import type { ProfesorClaseInfo, ReservaAgenda } from "@/store/use-clases-store";
import type { Clase, Perfil } from "@/types/database.types";
import { CabeceraAgenda } from "./agenda/cabecera-agenda";
import type { AccionesDetalleClase } from "./agenda/detalle-clase";
import { DialogoAnotarAlumno } from "./agenda/dialogo-anotar-alumno";
import { DialogoCancelarClase } from "./agenda/dialogo-cancelar-clase";
import { DialogoCrearClase } from "./agenda/dialogo-crear-clase";
import { DialogoEditarClase } from "./agenda/dialogo-editar-clase";
import { HojaClaseDia } from "./agenda/hoja-clase-dia";
import { HojaDetalleClase } from "./agenda/hoja-detalle-clase";
import { LineaTiempoDia } from "./agenda/linea-tiempo-dia";
import { ListaSemanaMovil } from "./agenda/lista-semana-movil";
import { useAgenda } from "./agenda/use-agenda";
import { useAlumnosAgenda } from "./agenda/use-alumnos-agenda";
import { useAnotarAlumno } from "./agenda/use-anotar-alumno";
import { useAtajosAgenda } from "./agenda/use-atajos-agenda";
import { useCancelarClase } from "./agenda/use-cancelar-clase";
import { useCrearClase } from "./agenda/use-crear-clase";
import { useCrearClasePedida } from "./agenda/use-crear-clase-pedida";
import { useDatosAgenda } from "./agenda/use-datos-agenda";
import { useEditarClase } from "./agenda/use-editar-clase";
import { useGrillaHoraria } from "./agenda/use-grilla-horaria";
import { useNotaClase } from "./agenda/use-nota-clase";
import { VistaDia } from "./agenda/vista-dia";
import { VistaMes } from "./agenda/vista-mes";
import { VistaSemana } from "./agenda/vista-semana";

export { ClaseBlock } from "./agenda/bloque-clase";
export { AGENDA_PREFETCH_STABILIZE_MS } from "./agenda/use-carga-agenda";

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
// Cada diálogo guarda su estado en un hook de esta pantalla, no en el diálogo: sobrevive a cerrarlo.
// El orden de los hooks es el orden de sus efectos (datos, alumnos, lecturas, atajos y nota).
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
  const datos = useDatosAgenda({
    clases: clasesProp,
    initialClases,
    initialReservas,
    initialProfesoresPorClase,
    initialError,
  });
  const { store, profesoresPorClase, errorVisible, cerrarError, reintentarCarga } = datos;
  const { cargando, accionEnCurso, feedbacksPorReserva, marcarAusente, quitarAnotadoCoach } = store;
  const alumnos = useAlumnosAgenda(alumnosDisponibles);
  const agenda = useAgenda(datos, { testAhora: testAhoraProp, initialClaseId, initialSheetOpen });
  const { vista, isOnline, anotados, inscriptosClase, seleccionada, sheetDetalleAbierto } = agenda;
  const grilla = useGrillaHoraria(agenda);
  // GOZS-1740: en el celular la Semana es una lista agrupada por día (opción C), no la grilla de 7 columnas.
  const esMovil = useEsMovil();

  const crear = useCrearClase(store, agenda);
  useCrearClasePedida(agenda, crear);
  const anotar = useAnotarAlumno(store, agenda, alumnos, isLiveModeProp);
  const cancelacion = useCancelarClase(store, agenda, alumnos, initialCancelDialogOpen);
  const editar = useEditarClase(datos, agenda, { initialClaseId, initialEditDialogOpen });

  useAtajosAgenda({
    setVista: agenda.setVista,
    irAHoy: agenda.irAHoy,
    navegarFecha: agenda.navegarFecha,
    crearAbierto: crear.crearAbierto,
    anotarAbierto: anotar.anotarAbierto,
    cancelDialogAbierto: cancelacion.cancelDialogAbierto,
    editDialogAbierto: editar.editDialogAbierto,
    hojaDetalleAbierta: sheetDetalleAbierto,
  });

  const nota = useNotaClase(store, agenda);

  const profesores = (seleccionada && profesoresPorClase[seleccionada.id]) || [];

  const detalle: AccionesDetalleClase = {
    anotados,
    entrenadorNombre: profesores.map((p) => p.nombre_completo || "Entrenador asignado").join(", ") || "Sin asignar",
    ahoraFijoMs: agenda.ahoraFijoMs,
    abrirAnotarAlumno: anotar.abrirAnotarAlumno,
    abrirDialogoCancelar: cancelacion.abrirDialogoCancelar,
    abrirDialogoEditar: editar.abrirDialogoEditar,
    onReactivarClase: cancelacion.handleReactivarClase,
    marcarAusente,
    accionEnCurso,
    quitarAnotadoCoach,
    feedbacksPorReserva,
    nota,
  };

  return (
    <section className="space-y-6" aria-labelledby="agenda-seccion agenda-titulo" data-testid="class-agenda" suppressHydrationWarning>
      <CabeceraAgenda agenda={agenda} abrirCrearClase={crear.abrirCrearClase} esMovil={esMovil} />

      {!isOnline && !(esMovil && vista === "dia") && (
        <Alert
          role="status"
          variant="warning"
          icon={<CloudOff className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />}
          data-testid="agenda-offline-banner"
        >
          Sin conexión. Podés ver la agenda guardada; para crear, editar o cancelar clases y anotar alumnos, esperá a recuperar la señal.
        </Alert>
      )}

      {/* Alertas */}
      {errorVisible && (
        <ErrorSeccion
          titulo={errorVisible}
          detalle={null}
          onReintentar={reintentarCarga}
          reintentando={cargando}
          onCerrar={cerrarError}
          data-testid="agenda-error-alert"
          testIdReintentar="agenda-error-reintentar"
        />
      )}

      {vista === "mes" && <VistaMes agenda={agenda} />}
      {vista === "semana" && esMovil && <ListaSemanaMovil agenda={agenda} cargando={cargando} />}
      {vista === "semana" && !esMovil && (
        <VistaSemana agenda={agenda} grilla={grilla} detalle={detalle} abrirDialogoEditar={editar.abrirDialogoEditar} />
      )}
      {/* GOZS-1748: en el celular el Día es una línea de tiempo y la clase se abre en la hoja inferior. */}
      {vista === "dia" && esMovil && (
        <LineaTiempoDia
          agenda={agenda}
          cargando={cargando}
          reservas={datos.agendaReservas}
          profesoresPorClase={profesoresPorClase}
          abrirCrearClase={crear.abrirCrearClase}
        />
      )}
      {vista === "dia" && !esMovil && (
        <VistaDia
          agenda={agenda}
          grilla={grilla}
          detalle={detalle}
          abrirDialogoEditar={editar.abrirDialogoEditar}
          abrirCrearClase={crear.abrirCrearClase}
        />
      )}

      <DialogoCrearClase form={crear} />
      <DialogoAnotarAlumno anotar={anotar} listaAlumnos={alumnos.listaAlumnos} />
      <HojaDetalleClase
        agenda={agenda}
        detalle={detalle}
        alumnos={alumnos}
        cancelacion={cancelacion}
        esMovil={esMovil}
      />
      {esMovil && vista === "dia" && <HojaClaseDia agenda={agenda} detalle={detalle} />}
      <DialogoCancelarClase cancelacion={cancelacion} inscriptosClase={inscriptosClase} />
      <DialogoEditarClase form={editar} />
    </section>
  );
}
