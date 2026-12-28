import * as React from "react";
import type { StudentDetailProps } from "@/components/coach/student-detail";
import { supabase } from "@/lib/supabase/client";
import type { NivelVistaAlumno, Perfil } from "@/types/database.types";

/** Vista recomendada del alumno (simple o técnica), con guardado optimista. */
export function useNivelVistaFicha(alumno: Perfil, onActualizarNivelVista: StudentDetailProps["onActualizarNivelVista"]) {
  "use no memo"; // Igual que la ficha antes de partirla: sin React Compiler.

  const [nivelVista, setNivelVista] = React.useState<NivelVistaAlumno>(
    alumno.nivel_vista_alumno ?? "SIMPLE",
  );
  const [isUpdatingNivel, setIsUpdatingNivel] = React.useState(false);
  const [errorNivelVista, setErrorNivelVista] = React.useState<string | null>(null);

  React.useEffect(() => {
    setNivelVista(alumno.nivel_vista_alumno ?? "SIMPLE");
  }, [alumno.id, alumno.nivel_vista_alumno]);

  const handleToggleNivelVista = async (nuevoNivel: NivelVistaAlumno) => {
    if (nuevoNivel === nivelVista) return;
    const nivelAnterior = nivelVista;
    setErrorNivelVista(null);
    setNivelVista(nuevoNivel);
    setIsUpdatingNivel(true);
    try {
      if (onActualizarNivelVista) {
        const ok = await onActualizarNivelVista(alumno.id, nuevoNivel);
        if (ok === false) {
          throw new Error("No pudimos guardar, intentá de nuevo");
        }
      } else if (supabase) {
        const { error } = await supabase
          .from("perfiles")
          .update({ nivel_vista_alumno: nuevoNivel })
          .eq("id", alumno.id);
        if (error) {
          throw error;
        }
      }
    } catch {
      setNivelVista(nivelAnterior);
      setErrorNivelVista("No pudimos guardar, intentá de nuevo");
    } finally {
      setIsUpdatingNivel(false);
    }
  };

  return { nivelVista, isUpdatingNivel, errorNivelVista, handleToggleNivelVista };
}

export type NivelVistaFicha = ReturnType<typeof useNivelVistaFicha>;
