"use client";

import * as React from "react";
import { buildCancelacionAvisoTexto } from "@/lib/clases";
import type { Agenda } from "./use-agenda";
import type { AlumnosAgenda } from "./use-alumnos-agenda";
import type { StoreClases } from "./use-datos-agenda";

export type CancelarClase = ReturnType<typeof useCancelarClase>;

/** Cancelar una clase (motivo y aviso), el resultado para avisar por WhatsApp y la vuelta atrás. */
export function useCancelarClase(
  { cancelarClase, reactivarClase }: StoreClases,
  { seleccionada, inscriptosClase, setSheetDetalleAbierto }: Agenda,
  { studioAlumnos, listaAlumnos }: AlumnosAgenda,
  initialCancelDialogOpen?: boolean,
) {
  const [motivo, setMotivo] = React.useState("");
  const [pushearAvisoInicio, setPushearAvisoInicio] = React.useState(true);
  const [cancelandoClase, setCancelandoClase] = React.useState(false);
  const [cancelDialogAbierto, setCancelDialogAbierto] = React.useState<boolean>(
    initialCancelDialogOpen ?? false
  );
  const [cancelacionResultado, setCancelacionResultado] = React.useState<{
    claseId: string;
    mensajeAviso: string;
    alumnos: Array<{ id: string; nombre: string; telefono?: string | null }>;
  } | null>(null);
  const [avisoCopiado, setAvisoCopiado] = React.useState(false);

  const abrirDialogoCancelar = React.useCallback(() => {
    setMotivo("");
    setPushearAvisoInicio(true);
    setCancelDialogAbierto(true);
  }, []);

  const confirmarCancelacion = async () => {
    if (!seleccionada || cancelandoClase) return;
    const motivoLimpio = motivo.trim();
    const afectadosMap = new Map<
      string,
      { id: string; nombre: string; telefono?: string | null }
    >();
    for (const r of inscriptosClase) {
      if (!afectadosMap.has(r.alumno_id)) {
        const perfil =
          studioAlumnos.find((a) => a.id === r.alumno_id) ||
          listaAlumnos.find((a) => a.id === r.alumno_id);
        afectadosMap.set(r.alumno_id, {
          id: r.alumno_id,
          nombre: r.alumno_nombre || perfil?.nombre_completo || "Alumno",
          telefono: perfil?.telefono ?? null,
        });
      }
    }
    const afectados = Array.from(afectadosMap.values());
    const mensajeAviso = buildCancelacionAvisoTexto({
      actividad: seleccionada.actividad,
      inicio: seleccionada.inicio,
      motivo: motivoLimpio,
    });

    setCancelandoClase(true);
    try {
      if (await cancelarClase(seleccionada.id, motivoLimpio, pushearAvisoInicio)) {
        if (afectados.length > 0) {
          setCancelacionResultado({
            claseId: seleccionada.id,
            mensajeAviso,
            alumnos: afectados,
          });
          setAvisoCopiado(false);
          setSheetDetalleAbierto(true);
        } else {
          setCancelacionResultado(null);
        }
        setMotivo("");
        setCancelDialogAbierto(false);
      }
    } finally {
      setCancelandoClase(false);
    }
  };

  const handleReactivarClase = React.useCallback(
    async (idClase: string) => {
      const ok = await reactivarClase(idClase);
      if (ok) {
        setCancelacionResultado(null);
      }
    },
    [reactivarClase],
  );

  return {
    cancelDialogAbierto,
    setCancelDialogAbierto,
    cancelandoClase,
    motivo,
    setMotivo,
    pushearAvisoInicio,
    setPushearAvisoInicio,
    cancelacionResultado,
    avisoCopiado,
    setAvisoCopiado,
    abrirDialogoCancelar,
    confirmarCancelacion,
    handleReactivarClase,
  };
}
