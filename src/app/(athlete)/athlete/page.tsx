"use client";

import * as React from "react";
import { DEFAULT_ATHLETE_ID, useAthleteStore } from "@/store/use-athlete-store";
import { getStorageUser } from "@/lib/user-storage";
import { createClient } from "@/lib/supabase/browser";
import { obtenerIdentidadAlumno } from "@/lib/identidad-alumno";
import { MembershipExpiredNotice } from "@/components/athlete/membership-paywall";
import { LiveWorkout } from "@/components/athlete/live-workout";
import { RutinaDelDia } from "@/components/athlete/rutina-del-dia";
import { RestTimer } from "@/components/athlete/rest-timer";
import { AthleteChat } from "@/components/athlete/athlete-chat";
import { InicioMisDias } from "@/components/athlete/inicio-mis-dias";
import { useCerrarConAtras } from "@/components/athlete/use-cerrar-con-atras";

export default function AthleteAppPage() {
  const {
    membershipStatus,
    diaActivoId,
    ejercicioAbiertoId,
    planAlumno,
    currentSession,
    nombrePreferido,
  } = useAthleteStore();

  const [authUserId, setAuthUserId] = React.useState<string | null>(() => getStorageUser());

  React.useEffect(() => {
    if (authUserId) return;
    let active = true;
    void obtenerIdentidadAlumno(createClient()).then(({ userId }) => {
      if (active && userId) {
        setAuthUserId(userId);
      }
    });
    return () => {
      active = false;
    };
  }, [authUserId]);

  const alumno = planAlumno?.alumnos[0];
  const sessionStudentId =
    currentSession.studentId && currentSession.studentId !== DEFAULT_ATHLETE_ID
      ? currentSession.studentId
      : undefined;
  const athleteId = alumno?.id || authUserId || sessionStudentId;
  const athleteName =
    nombrePreferido ||
    alumno?.nombre_completo ||
    (sessionStudentId ? currentSession.studentName : undefined);

  // ADR-001: una suscripción vencida NO bloquea la app. El alumno mantiene
  // acceso completo (entrenamiento, historial y chat) y sólo recibe un aviso
  // prominente al inicio con acceso rápido al Chat GOZS.
  const isExpired = membershipStatus === "EXPIRED_PAYMENT_PENDING";

  // GOZS-1382: Día y Ejercicio reservan su entrada de historial; Atrás vuelve un nivel sin salir de la app.
  const cerrarDia = React.useCallback(() => useAthleteStore.getState().volverAlInicio(), []);
  const cerrarEjercicio = React.useCallback(
    () => useAthleteStore.getState().setEjercicioAbiertoId(null),
    [],
  );
  useCerrarConAtras(diaActivoId !== null, cerrarDia);
  useCerrarConAtras(diaActivoId !== null && ejercicioAbiertoId !== null, cerrarEjercicio);

  // Profundidad de la vista (0 Inicio · 1 Rutina · 2 Ejercicio) → dirección de la transición.
  const profundidad = diaActivoId ? (ejercicioAbiertoId ? 2 : 1) : 0;
  const [nav, setNav] = React.useState<{ profundidad: number; dir: "none" | "fwd" | "back" }>({
    profundidad,
    dir: "none",
  });
  if (nav.profundidad !== profundidad) {
    setNav({ profundidad, dir: profundidad > nav.profundidad ? "fwd" : "back" });
  }

  return (
    <>
      {isExpired && <MembershipExpiredNotice />}
      <div className="a-stage" data-dir={nav.dir} key={profundidad}>
        {diaActivoId ? (
          ejercicioAbiertoId ? (
            <LiveWorkout />
          ) : (
            <RutinaDelDia />
          )
        ) : (
          <InicioMisDias />
        )}
      </div>
      <RestTimer />
      <AthleteChat athleteId={athleteId} athleteName={athleteName} />
    </>
  );
}
