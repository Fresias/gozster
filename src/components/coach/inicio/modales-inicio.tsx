"use client";

import * as React from "react";
import { abrirFichaEnUrl } from "@/lib/ficha-en-url";
import { puedeOperarFinanzas } from "@/lib/entrenador-apoyo";
import type { CoachStudioState } from "@/store/use-coach-studio";
import type { Ejercicio, Perfil, PlanEntrenamiento, EjercicioEnRutina } from "@/types/database.types";
import type { HistoricalLoadEntry } from "@/types/historial";
import { elegirConversacionChat } from "@/store/chat-store-registro";
import {
  QuickSwapModal,
  WhatsAppTemplateModal,
  AssignPlanModal,
  AssignRoutinePreviewModal,
  InviteStudentModal,
  RoutineBuilderModal,
  AthletePreviewModal,
  HistoricalLoadsDrawer,
  ChatFab,
} from "./diferidos";

interface PropsModalesInicio {
  quickSwapData: {
    isOpen: boolean;
    alumnoNombre: string;
    alumnoId: string;
    ejercicioActual: string;
    ejercicioActualId?: string;
    ejercicioEnRutinaId?: string;
    planId?: string;
    alertaId?: string;
    reporteDolorId?: string;
    dolorDetalle?: string;
    zona?: string;
  };
  setQuickSwapData: React.Dispatch<React.SetStateAction<{
    isOpen: boolean;
    alumnoNombre: string;
    alumnoId: string;
    ejercicioActual: string;
    ejercicioActualId?: string;
    ejercicioEnRutinaId?: string;
    planId?: string;
    alertaId?: string;
    reporteDolorId?: string;
    dolorDetalle?: string;
    zona?: string;
  }>>;
  ejercicios: Ejercicio[];
  handleSwapSuccess: (originalExercise: string, newExercise: string, motivo?: string) => void;
  whatsappData: {
    isOpen: boolean;
    alumnoNombre: string;
    phone?: string | null;
    exerciseName?: string;
  };
  setWhatsappData: React.Dispatch<React.SetStateAction<{
    isOpen: boolean;
    alumnoNombre: string;
    phone?: string | null;
    exerciseName?: string;
  }>>;
  isAssignModalOpen: boolean;
  setIsAssignModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  alumnosSinPlan: Perfil[];
  handleAssignPlan: (alumnoId: string) => Promise<void>;
  setAssignRoutineTarget: React.Dispatch<React.SetStateAction<Perfil | null>>;
  assignRoutineTarget: Perfil | null;
  datosRutinasAsignables: { planes: PlanEntrenamiento[]; dias: { created_at: string; id: string; nombre: string; orden: number; plan_id: string; updated_at: string; }[]; ejerciciosEnRutina: EjercicioEnRutina[]; ejercicios: Ejercicio[]; alumnos: Perfil[]; };
  asignarPlanDesdePlantilla: (alumnoId: string, plantillaId?: string) => Promise<PlanEntrenamiento | null>;
  setNuevaRutinaPara: React.Dispatch<React.SetStateAction<Perfil | null>>;
  isInviteModalOpen: boolean;
  setIsInviteModalOpen: (open: boolean) => void;
  altaPendienteRef: React.RefObject<string | null>;
  setAlumnoNuevoId: React.Dispatch<React.SetStateAction<string | null>>;
  activeRole: string;
  veFinanzas: boolean;
  sincronizarStudio: (opciones?: { forzar?: boolean; fresco?: boolean; }) => Promise<void>;
  isBuilderModalVisible: boolean;
  handleCloseBuilderModal: () => void;
  nuevaRutinaPara: Perfil | null;
  selectedAlumno: Perfil | null;
  activePlan: PlanEntrenamiento | null;
  nombresPlanes: string[];
  dias: { created_at: string; id: string; nombre: string; orden: number; plan_id: string; updated_at: string; }[];
  ejerciciosEnRutina: EjercicioEnRutina[];
  store: CoachStudioState;
  previewAlumno: Perfil | null;
  setPreviewAlumno: React.Dispatch<React.SetStateAction<Perfil | null>>;
  alumnos: Perfil[];
  planes: PlanEntrenamiento[];
  isHistoricalLoadsOpen: boolean;
  setHistoricalLoadsOpen: (open: boolean) => void;
  historialCargas: HistoricalLoadEntry[];
  isChatOpen: boolean;
  chatAlumno: Perfil | null;
  isLiveInicio: boolean;
  setChatAlumnoId: (alumnoId: string | null) => void;
  setChatOpen: (open: boolean) => void;
}

/** Ventanas y paneles que se abren desde Inicio y desde la ficha. */
export function ModalesInicio({
  quickSwapData,
  setQuickSwapData,
  ejercicios,
  handleSwapSuccess,
  whatsappData,
  setWhatsappData,
  isAssignModalOpen,
  setIsAssignModalOpen,
  alumnosSinPlan,
  handleAssignPlan,
  setAssignRoutineTarget,
  assignRoutineTarget,
  datosRutinasAsignables,
  asignarPlanDesdePlantilla,
  setNuevaRutinaPara,
  isInviteModalOpen,
  setIsInviteModalOpen,
  altaPendienteRef,
  setAlumnoNuevoId,
  activeRole,
  veFinanzas,
  sincronizarStudio,
  isBuilderModalVisible,
  handleCloseBuilderModal,
  nuevaRutinaPara,
  selectedAlumno,
  activePlan,
  nombresPlanes,
  dias,
  ejerciciosEnRutina,
  store,
  previewAlumno,
  setPreviewAlumno,
  alumnos,
  planes,
  isHistoricalLoadsOpen,
  setHistoricalLoadsOpen,
  historialCargas,
  isChatOpen,
  chatAlumno,
  isLiveInicio,
  setChatAlumnoId,
  setChatOpen,
}: PropsModalesInicio) {
  "use no memo"; // Igual que Inicio antes de partirlo: sin React Compiler.
  return (
    <>
      {/* Modal de Sustitución Rápida ante Dolor (Quick Swap) */}
      {quickSwapData.isOpen && (
        <QuickSwapModal
          isOpen={quickSwapData.isOpen}
          onClose={() => setQuickSwapData((prev) => ({ ...prev, isOpen: false }))}
          alumnoNombre={quickSwapData.alumnoNombre}
          alumnoId={quickSwapData.alumnoId}
          ejercicioActual={quickSwapData.ejercicioActual}
          ejercicioActualId={quickSwapData.ejercicioActualId}
          ejercicioEnRutinaId={quickSwapData.ejercicioEnRutinaId}
          planId={quickSwapData.planId}
          alertaId={quickSwapData.alertaId}
          reporteDolorId={quickSwapData.reporteDolorId}
          dolorDetalle={quickSwapData.dolorDetalle}
          zona={quickSwapData.zona}
          catalogoEjercicios={ejercicios}
          onSwapSuccess={handleSwapSuccess}
        />
      )}

      {/* Modal de Templates WhatsApp en Tono Argentino (Fat-Finger Friendly) */}
      {whatsappData.isOpen && (
        <WhatsAppTemplateModal
          isOpen={whatsappData.isOpen}
          onClose={() => setWhatsappData((prev) => ({ ...prev, isOpen: false }))}
          alumnoNombre={whatsappData.alumnoNombre}
          phone={whatsappData.phone}
          exerciseName={whatsappData.exerciseName}
        />
      )}

      {/* Modal de Asignación Urgente de Rutinas */}
      {isAssignModalOpen && (
        <AssignPlanModal
          isOpen={isAssignModalOpen}
          onClose={() => setIsAssignModalOpen(false)}
          alumnosSinPlan={alumnosSinPlan}
          onAssignPlan={handleAssignPlan}
          onSelectAlumno={(id) => abrirFichaEnUrl(id)}
          onOpenAssignRoutine={(alumno) => {
            setIsAssignModalOpen(false);
            setAssignRoutineTarget(alumno);
          }}
        />
      )}

      {/* Modal de Previsualización y Confirmación de Rutinas Genéricas (GOZS-245) */}
      {assignRoutineTarget !== null && (
        <AssignRoutinePreviewModal
          isOpen={true}
          onClose={() => setAssignRoutineTarget(null)}
          alumno={assignRoutineTarget}
          datosRutinas={datosRutinasAsignables}
          onConfirmAssign={async (alumnoId, plantillaId) => {
            await asignarPlanDesdePlantilla(alumnoId, plantillaId);
            setAssignRoutineTarget(null);
          }}
          onCrearNueva={(alumno) => {
            setAssignRoutineTarget(null);
            setNuevaRutinaPara(alumno);
          }}
        />
      )}

      {/* Modal "Alta de alumno": alta directa + tarjeta de contingencia + recarga de alumnos */}
      {isInviteModalOpen && (
        <InviteStudentModal
          isOpen={isInviteModalOpen}
          onClose={() => {
            setIsInviteModalOpen(false);
            if (altaPendienteRef.current) setAlumnoNuevoId(altaPendienteRef.current);
            altaPendienteRef.current = null;
          }}
          puedeAltaAuxiliar={activeRole === "ADMIN"}
          puedeRegistrarCobro={veFinanzas && puedeOperarFinanzas(activeRole)}
          onInvited={(alumnoId) => {
            if (alumnoId) altaPendienteRef.current = alumnoId;
            return sincronizarStudio({ forzar: true });
          }}
          // Pasos del resultado: el alta ya se cerró. La rutina se asigna con la ventana de siempre; si el
          // alumno nuevo todavía no llegó a la lista, se abre su ficha (ahí también se asigna).
          onAsignarRutina={(alumnoId) => {
            const alumno = alumnos.find((a) => a.id === alumnoId);
            if (alumno) setAssignRoutineTarget(alumno);
            else abrirFichaEnUrl(alumnoId);
          }}
          onAbrirFicha={(alumnoId) => abrirFichaEnUrl(alumnoId)}
        />
      )}

      {/* Constructor Visual de Rutinas Drag & Drop + Superseries */}
      {isBuilderModalVisible && (
        <RoutineBuilderModal
          isOpen={isBuilderModalVisible}
          onClose={handleCloseBuilderModal}
          catalogoEjercicios={ejercicios}
          alumnoId={nuevaRutinaPara?.id ?? selectedAlumno?.id}
          alumnoNombre={(nuevaRutinaPara ?? selectedAlumno)?.nombre_completo || "Plantilla maestra"}
          planInicial={nuevaRutinaPara ? null : activePlan}
          nombresExistentes={nombresPlanes}
          diasIniciales={dias}
          ejerciciosEnRutinaIniciales={ejerciciosEnRutina}
          onRoutineSaved={(guardada) =>
            // OPT-07: el plan y su árbol vienen en la respuesta del guardado; no se relee nada.
            void store.aplicarRutinaGuardada(guardada)
          }
        />
      )}

      {/* Modal Simulador / Vista Previa de Atleta en marco móvil (GOZS-345) */}
      {previewAlumno !== null && (
        <AthletePreviewModal
          isOpen={true}
          onClose={() => setPreviewAlumno(null)}
          alumnoId={previewAlumno?.id}
          alumnoNombre={previewAlumno?.nombre_completo}
          dataset={{
            alumnos,
            planes,
            dias,
            ejerciciosEnRutina,
            ejercicios,
          }}
          onSelectAlumno={(id) => {
            const found = alumnos.find((a) => a.id === id);
            if (found) setPreviewAlumno(found);
          }}
        />
      )}

      {/* Lateral Panel / Modal: Historical Loads & RPE */}
      {isHistoricalLoadsOpen && (
        <HistoricalLoadsDrawer
          isOpen={isHistoricalLoadsOpen}
          onClose={() => setHistoricalLoadsOpen(false)}
          alumno={selectedAlumno}
          historial={historialCargas}
        />
      )}

      {/* Floating Action Button (FAB) of Chat */}
      {isChatOpen && (
        <ChatFab
          alumno={chatAlumno}
          isOpen={isChatOpen}
          isLiveMode={isLiveInicio}
          onToggle={() => {
            if (isChatOpen) {
              setChatAlumnoId(null);
              // ADR-007 T07: el store de chat no viaja en el JS inicial (registro liviano).
              elegirConversacionChat(null);
            }
            setChatOpen(!isChatOpen);
          }}
        />
      )}
    </>
  );
}
