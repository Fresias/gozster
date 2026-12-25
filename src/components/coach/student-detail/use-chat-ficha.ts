import * as React from "react";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { AVAILABLE_COACH_SENDERS, useChatStore } from "@/store/use-chat-store";
import { mensajeDeError } from "@/lib/mensaje-error";
import type { Perfil } from "@/types/database.types";

/** Conversación del alumno y transferencia del responsable. */
export function useChatFicha(alumno: Perfil) {
  // Sin React Compiler: `getConversation` lee el store en cada render; memoizada quedaría con datos viejos.
  "use no memo";

  // Integración Chat GOZS (ADR-004)
  const { getConversation, transferirConversacion, staffCoaches, loadStaffCoaches } = useChatStore();
  const isLiveDatabase = useCoachStudioStore((s) => s.isLiveDatabase);
  const isLiveStudent = React.useMemo(
    () => isLiveDatabase || /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(alumno.id),
    [isLiveDatabase, alumno.id],
  );
  const chatConv = getConversation(alumno.id, alumno.nombre_completo);

  // TODO(OPT-04): pasar a la lista de staff del arranque (`sync_studio.staff`) cuando traiga el rol; hoy sin
  // rol un ADMIN figuraría como «Entrenador» en los selectores de transferencia y de apoyo (decisión del PM).
  React.useEffect(() => {
    if (isLiveStudent && staffCoaches.length === 0) {
      void loadStaffCoaches();
    }
  }, [isLiveStudent, staffCoaches.length, loadStaffCoaches]);

  const availableTransferCoaches = React.useMemo(() => {
    if (isLiveStudent) {
      return staffCoaches;
    }
    return AVAILABLE_COACH_SENDERS;
  }, [isLiveStudent, staffCoaches]);

  const [transferTargetCoachId, setTransferTargetCoachId] = React.useState<string>("");

  React.useEffect(() => {
    if (!transferTargetCoachId && availableTransferCoaches.length > 0) {
      setTransferTargetCoachId(
        availableTransferCoaches[1]?.id || availableTransferCoaches[0]?.id || "",
      );
    }
  }, [availableTransferCoaches, transferTargetCoachId]);
  const [transferMotivo, setTransferMotivo] = React.useState("");
  const [isTransferring, setIsTransferring] = React.useState(false);
  const [transferSuccess, setTransferSuccess] = React.useState<string | null>(null);
  const [transferError, setTransferError] = React.useState<string | null>(null);

  const handleTransferirConversacion = async () => {
    setIsTransferring(true);
    setTransferSuccess(null);
    setTransferError(null);

    const targetCoach = availableTransferCoaches.find(
      (c) => c.id === transferTargetCoachId,
    );
    const targetNombre = targetCoach?.nombre || "Profesor asignado";

    try {
      const res = await transferirConversacion({
        conversacionId: chatConv.id,
        nuevoResponsableId: transferTargetCoachId,
        motivo: transferMotivo.trim() || undefined,
        alumnoId: alumno.id,
      });

      if (!res.success && res.error) {
        setTransferError(res.error);
      } else {
        setTransferSuccess(`Responsable actualizado a ${targetNombre}`);
        setTransferMotivo("");
        setTimeout(() => {
          setTransferSuccess(null);
        }, 3000);
      }
    } catch (err: any) {
      setTransferError(mensajeDeError(err, "No pudimos transferir la conversación.", "coach.ficha.accion"));
    } finally {
      setIsTransferring(false);
    }
  };

  return {
    isLiveDatabase,
    isLiveStudent,
    chatConv,
    availableTransferCoaches,
    transferTargetCoachId,
    setTransferTargetCoachId,
    transferMotivo,
    setTransferMotivo,
    isTransferring,
    transferSuccess,
    transferError,
    handleTransferirConversacion,
  };
}

export type ChatFicha = ReturnType<typeof useChatFicha>;
