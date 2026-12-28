import * as React from "react";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import {
  esEntrenadorDeApoyo,
  puedeGestionarEntrenadorApoyo,
  puedeGestionarPermisoFinanciero,
  puedeVerFinanzas as calcularPuedeVerFinanzas,
} from "@/lib/entrenador-apoyo";
import type { Perfil } from "@/types/database.types";
import type { StudentDetailProps } from "@/components/coach/student-detail";

type Entrada = Pick<StudentDetailProps, "alumno" | "onActualizarEntrenadorApoyo" | "onActualizarPermisoFinanciero"> & {
  currentUserId: string | null;
  currentUserRole: string | null;
  currentUserAccesoFinanciero: boolean | null;
};

/** Quién mira la ficha y qué puede hacer: permisos, entrenador de apoyo y permiso para ver montos. */
export function useEquipoFicha({
  alumno,
  currentUserId,
  currentUserRole,
  currentUserAccesoFinanciero,
  onActualizarEntrenadorApoyo,
  onActualizarPermisoFinanciero,
}: Entrada) {
  "use no memo"; // Igual que la ficha antes de partirla: sin React Compiler.

  // Estado local sincronizado de entrenador de apoyo (GOZS-760)
  const [apoyoState, setApoyoState] = React.useState<{ profesor_apoyo_id: string | null }>({
    profesor_apoyo_id: alumno.profesor_apoyo_id ?? null,
  });

  React.useEffect(() => {
    setApoyoState({ profesor_apoyo_id: alumno.profesor_apoyo_id ?? null });
  }, [alumno.id, alumno.profesor_apoyo_id]);

  const alumnoConApoyo = React.useMemo<Perfil>(
    () => ({ ...alumno, profesor_apoyo_id: apoyoState.profesor_apoyo_id }),
    [alumno, apoyoState],
  );

  const viewerPermisos = React.useMemo(
    () => ({ userId: currentUserId, rol: currentUserRole, accesoFinanciero: currentUserAccesoFinanciero }),
    [currentUserId, currentUserRole, currentUserAccesoFinanciero],
  );
  // GOZS-1412: el permiso financiero es del perfil del usuario, no del alumno.
  const puedeVerFinanzas = calcularPuedeVerFinanzas(viewerPermisos);
  // GOZS-1412: baja, reactivación y membresía no dependen del permiso financiero (fn_proteger_campos_perfil
  // las deja a cualquier entrenador del alumno); un alumno nunca opera su propia cuenta.
  const puedeOperarCuenta = currentUserRole !== "ALUMNO";
  const gestionaPermisoMontos = puedeGestionarPermisoFinanciero(alumno, viewerPermisos);
  const [permisoMontos, setPermisoMontos] = React.useState(alumno.acceso_financiero === true);
  React.useEffect(() => {
    setPermisoMontos(alumno.acceso_financiero === true);
  }, [alumno.id, alumno.acceso_financiero]);
  const puedeGestionarApoyo = React.useMemo(
    () => puedeGestionarEntrenadorApoyo(alumnoConApoyo, viewerPermisos),
    [alumnoConApoyo, viewerPermisos],
  );
  const esApoyoViewer = React.useMemo(
    () => esEntrenadorDeApoyo(alumnoConApoyo, viewerPermisos),
    [alumnoConApoyo, viewerPermisos],
  );

  const actualizarEntrenadorApoyoStore = useCoachStudioStore((s) => s.actualizarEntrenadorApoyo);
  const actualizarPermisoFinancieroStore = useCoachStudioStore((s) => s.actualizarPermisoFinanciero);

  const handleAsignarEntrenadorApoyo = React.useCallback(
    async (profesorApoyoId: string) => {
      const fn = onActualizarEntrenadorApoyo ?? actualizarEntrenadorApoyoStore;
      const res = await fn(alumno.id, profesorApoyoId);
      if (res.ok) {
        setApoyoState({ profesor_apoyo_id: profesorApoyoId });
      }
      return res;
    },
    [alumno.id, onActualizarEntrenadorApoyo, actualizarEntrenadorApoyoStore],
  );

  const handleQuitarEntrenadorApoyo = React.useCallback(async () => {
    const fn = onActualizarEntrenadorApoyo ?? actualizarEntrenadorApoyoStore;
    const res = await fn(alumno.id, null);
    if (res.ok) {
      setApoyoState({ profesor_apoyo_id: null });
    }
    return res;
  }, [alumno.id, onActualizarEntrenadorApoyo, actualizarEntrenadorApoyoStore]);

  const handleCambiarPermisoMontos = React.useCallback(
    async (permitido: boolean) => {
      const fn = onActualizarPermisoFinanciero ?? actualizarPermisoFinancieroStore;
      const res = await fn(alumno.id, permitido);
      if (res.ok) setPermisoMontos(permitido);
      return res;
    },
    [alumno.id, onActualizarPermisoFinanciero, actualizarPermisoFinancieroStore],
  );

  return {
    alumnoConApoyo,
    puedeVerFinanzas,
    puedeOperarCuenta,
    gestionaPermisoMontos,
    permisoMontos,
    puedeGestionarApoyo,
    esApoyoViewer,
    handleAsignarEntrenadorApoyo,
    handleQuitarEntrenadorApoyo,
    handleCambiarPermisoMontos,
  };
}
