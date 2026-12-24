"use client";

import * as React from "react";
import { supabase } from "@/lib/supabase/client";
import { normalizarSuperseries } from "@/lib/superseries";
import { copiarDiaARutina } from "@/services/rutinas-service";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { PlanEntrenamiento } from "@/types/database.types";
import type { BuilderDay } from "./constructor-tipos";
import { buildGuardarRutinaPayload, clasificarErrorGuardado } from "./rutina-payload";

/** Copiar el día actual al final de otra rutina del coach. */
export function useCopiarDia(currentDay: BuilderDay | undefined, planInicial?: PlanEntrenamiento | null) {
  // GOZS-1498: "Copiar día a otra rutina" (null = ventana cerrada)
  const [copiaDia, setCopiaDia] = React.useState<{
    destino: string;
    copiando: boolean;
    error: string | null;
    hecho: string | null;
  } | null>(null);
  const planesCoach = useCoachStudioStore((s) => s.planes) ?? [];
  const alumnosCoach = useCoachStudioStore((s) => s.alumnos) ?? [];
  const coachId = useCoachStudioStore((s) => s.currentUserId);

  // Rutinas propias donde se puede pegar el día: ni esta, ni las archivadas (INACTIVO)
  const rutinasDestino = planesCoach
    .filter((p) => p.id !== planInicial?.id && p.estado !== "INACTIVO" && (!coachId || p.profesor_id === coachId))
    .map((p) => {
      const alumno = p.alumno_id ? alumnosCoach.find((a) => a.id === p.alumno_id) : null;
      const duenio = p.alumno_id ? alumno?.nombre_completo ?? "Alumno" : "Plantilla";
      return { value: p.id, label: `${p.nombre} · ${duenio}` };
    })
    .sort((a, b) => a.label.localeCompare(b.label, "es"));

  // GOZS-1498 + OPT-07: un solo viaje. La RPC agrega el día al final de la rutina destino (con superseries
  // propias), chequea la versión que conoce este Studio (GZ011 si cambió en otra pestaña) y devuelve el árbol.
  const handleCopyDayToRoutine = async () => {
    const dia = currentDay;
    if (!copiaDia?.destino || !dia || copiaDia.copiando) return;
    setCopiaDia({ ...copiaDia, copiando: true, error: null, hecho: null });
    try {
      const [diaLimpio] = normalizarSuperseries([dia], null, true);
      const [diaPayload] = buildGuardarRutinaPayload({
        comoNueva: true,
        nombre: "",
        comentarios: "",
        days: [diaLimpio!],
      }).dias;
      const version = planesCoach.find((p) => p.id === copiaDia.destino)?.updated_at ?? null;
      const destino = await copiarDiaARutina(copiaDia.destino, diaPayload!, version, supabase);
      void useCoachStudioStore.getState().aplicarRutinaGuardada?.(destino);
      setCopiaDia({ destino: copiaDia.destino, copiando: false, error: null, hecho: destino.plan.nombre });
    } catch (err: any) {
      setCopiaDia({
        destino: copiaDia.destino,
        copiando: false,
        error: clasificarErrorGuardado(err, "nueva").mensaje,
        hecho: null,
      });
    }
  };

  return { copiaDia, setCopiaDia, rutinasDestino, handleCopyDayToRoutine };
}

export type CopiarDia = ReturnType<typeof useCopiarDia>;
