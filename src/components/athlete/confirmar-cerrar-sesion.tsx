"use client";

import * as React from "react";
import { AthleteSheet } from "@/components/athlete/athlete-sheet";
import { useAthleteStore } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { cerrarSesion } from "@/lib/session-scope";

/**
 * GOZS-1593: cambios guardados en el teléfono que todavía no llegaron al servidor. `cerrarSesion()`
 * purga el almacenamiento local, así que se perderían: series y demás eventos de la cola offline,
 * molestias fuera de sesión, nombre preferido, onboarding y consentimiento pendientes.
 */
export function contarPendientesSinSincronizar(p: {
  colaOffline: number;
  molestiasFueraDeSesion: number;
  nombrePreferidoPendiente: string | null | undefined;
  onboardingCompletadoPendiente: boolean;
  consentimientoDatosPendiente: unknown;
}): number {
  return (
    p.colaOffline +
    p.molestiasFueraDeSesion +
    (p.nombrePreferidoPendiente !== undefined ? 1 : 0) +
    (p.onboardingCompletadoPendiente ? 1 : 0) +
    (p.consentimientoDatosPendiente ? 1 : 0)
  );
}

export interface ConfirmarCerrarSesionSheetProps {
  isOpen: boolean;
  onClose: () => void;
}

/** GOZS-1593: confirmación antes de cerrar sesión; avisa si hay datos sin sincronizar. */
export function ConfirmarCerrarSesionSheet({ isOpen, onClose }: ConfirmarCerrarSesionSheetProps) {
  const colaOffline = useOfflineQueueStore((s) => s.pendingEvents.length);
  const molestiasFueraDeSesion = useAthleteStore((s) => s.molestiasPendientesFueraDeSesion?.length ?? 0);
  const nombrePreferidoPendiente = useAthleteStore((s) => s.nombrePreferidoPendiente);
  const onboardingCompletadoPendiente = useAthleteStore((s) => s.onboardingCompletadoPendiente);
  const consentimientoDatosPendiente = useAthleteStore((s) => s.consentimientoDatosPendiente);
  const [cerrando, setCerrando] = React.useState(false);
  const pendientes = contarPendientesSinSincronizar({
    colaOffline,
    molestiasFueraDeSesion,
    nombrePreferidoPendiente,
    onboardingCompletadoPendiente,
    consentimientoDatosPendiente,
  });

  const confirmar = () => {
    if (cerrando) return;
    setCerrando(true);
    void cerrarSesion();
  };

  return (
    <AthleteSheet
      isOpen={isOpen}
      onClose={onClose}
      center
      title="¿Cerrar sesión?"
      subtitle="Salís de tu cuenta en este teléfono."
      closeAriaLabel="Cancelar"
      dialogTestId="confirmar-cerrar-sesion"
    >
      {pendientes > 0 && (
        <p className="a-t-sec" role="alert" data-testid="confirmar-cerrar-sesion-pendientes">
          {pendientes === 1
            ? "Tenés 1 cambio sin sincronizar."
            : `Tenés ${pendientes} cambios sin sincronizar.`}{" "}
          Si cerrás sesión ahora, se pierden. Conectate y esperá a que se envíen.
        </p>
      )}
      <button
        type="button"
        className="a-btn a-danger"
        onClick={confirmar}
        disabled={cerrando}
        data-testid="confirmar-cerrar-sesion-btn"
      >
        {pendientes > 0 ? "Cerrar sesión igual" : "Cerrar sesión"}
      </button>
      <button
        type="button"
        className="a-btn a-soft"
        onClick={onClose}
        data-testid="cancelar-cerrar-sesion-btn"
      >
        Cancelar
      </button>
    </AthleteSheet>
  );
}
