import * as React from "react";
import { dolorActivoToCriticalAlert } from "@/components/coach/alerta-desde-dolor";
import type { CriticalAlert } from "@/components/coach/critical-alerts-data";
import type { StudentDetailProps } from "@/components/coach/student-detail";
import type { DolorActivo, EstadoDolor } from "@/lib/dolor";
import type { Perfil } from "@/types/database.types";

/** Dolor activo del alumno, con el cambio de estado optimista y su vuelta atrás. */
export function useDolorFicha(
  alumno: Perfil,
  dolorActivoProp: DolorActivo | null,
  onDolorEstadoChange: StudentDetailProps["onDolorEstadoChange"],
) {
  "use no memo"; // Igual que la ficha antes de partirla: sin React Compiler.

  const [dolorLocal, setDolorLocal] = React.useState<DolorActivo | null>(
    dolorActivoProp ?? null,
  );
  const mutatedDolorIdRef = React.useRef<string | null>(null);
  const prevAlumnoIdDolorRef = React.useRef<string>(alumno.id);

  React.useEffect(() => {
    const alumnoCambio = prevAlumnoIdDolorRef.current !== alumno.id;
    prevAlumnoIdDolorRef.current = alumno.id;

    if (alumnoCambio) {
      mutatedDolorIdRef.current = null;
      setDolorLocal(dolorActivoProp ?? null);
      return;
    }

    if (dolorActivoProp) {
      setDolorLocal(dolorActivoProp);
      return;
    }

    setDolorLocal((prev) => {
      if (prev && mutatedDolorIdRef.current === prev.id) {
        return prev;
      }
      return null;
    });
  }, [alumno.id, dolorActivoProp]);

  const handleDolorEstadoChange = React.useCallback(
    async (reporteId: string, nuevoEstado: EstadoDolor) => {
      const prevDolor = dolorLocal;
      mutatedDolorIdRef.current = reporteId;
      setDolorLocal((prev) =>
        prev && prev.id === reporteId ? { ...prev, estado: nuevoEstado } : prev,
      );
      if (onDolorEstadoChange) {
        const res = await onDolorEstadoChange(reporteId, nuevoEstado);
        if (res === false) {
          setDolorLocal(prevDolor);
          return false;
        }
      }
      return true;
    },
    [dolorLocal, onDolorEstadoChange],
  );

  const chatActivePainAlert = React.useMemo<CriticalAlert | undefined>(() => {
    if (!dolorLocal || dolorLocal.estado === "RESUELTO") return undefined;
    return dolorActivoToCriticalAlert(dolorLocal, alumno.nombre_completo);
  }, [dolorLocal, alumno.nombre_completo]);

  return { dolorLocal, chatActivePainAlert, handleDolorEstadoChange };
}
