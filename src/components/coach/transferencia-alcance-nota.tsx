import { usePermisosStudio } from "@/store/use-organizacion";

/**
 * GOZS-1783 (ADR-008 §2.5, fila 11): solo el head coach reasigna un alumno al transferir el chat.
 * Al COACH no se le ofrece la reasignación: la transferencia solo cambia el responsable del chat
 * (la RPC `transferir_conversacion_gozs` lo hace cumplir en la base).
 */
export function TransferenciaAlcanceNota({ className }: { className?: string }) {
  const { gestionarEquipo } = usePermisosStudio();
  return (
    <p className={className} data-testid="transfer-alcance-nota">
      {gestionarEquipo
        ? "Si el nuevo responsable es coach, también pasa a ser el profesor asignado del alumno."
        : "Solo pasás el chat: el alumno conserva su profesor asignado. Para reasignarlo, pedíselo al head coach."}
    </p>
  );
}
