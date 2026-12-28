"use client";

import * as React from "react";
import { supabase } from "@/lib/supabase/client";
import { idUsuarioValidado } from "@/lib/identidad-alumno";
import { nombreUnico } from "@/lib/rutinas-biblioteca";
import { normalizarSuperseries } from "@/lib/superseries";
import { claveDia } from "@/lib/validar-rutina";
import { guardarRutinaConArbol, type RutinaGuardada } from "@/services/rutinas-service";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { PlanEntrenamiento } from "@/types/database.types";
import type { SaveMode } from "./constructor-tipos";
import { buildGuardarRutinaPayload, clasificarErrorGuardado, esErrorDeRed, resumenPayload } from "./rutina-payload";
import type { BorradorRutina } from "./use-borrador-rutina";
import type { EdicionDias } from "./use-edicion-dias";
import type { ValidacionRutina } from "./use-validacion-rutina";

/** Candado, versión leída y avisos del guardado. Va aparte de la acción: la apertura del constructor lo reinicia. */
export function useEstadoGuardado(planInicial?: PlanEntrenamiento | null) {
  // Candado síncrono (el estado llega tarde al 2º/3er clic) que se mantiene hasta cerrar el modal
  const lockRef = React.useRef(false);
  // Guardado pendiente por falta de red: se reintenta una sola vez al volver `online`
  const pendienteRef = React.useRef<SaveMode | null>(null);
  // updated_at que leyó este cliente; se refresca tras cada guardado (GOZS-318)
  const versionRef = React.useRef<string | undefined>(planInicial?.updated_at);
  const [isSaving, setIsSaving] = React.useState(false);
  const [saveSuccess, setSaveSuccess] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [needsNewVersion, setNeedsNewVersion] = React.useState(false);
  const [asignarAlumno, setAsignarAlumno] = React.useState(false);
  // Nombre con el que quedó la copia en "Mis plantillas" (modo "plantilla")
  const [plantillaGuardada, setPlantillaGuardada] = React.useState<string | null>(null);
  // GOZS-1497: rutina nueva para un alumno + copia independiente en Plantillas
  const [tambienPlantilla, setTambienPlantilla] = React.useState(false);
  const [copiaPlantilla, setCopiaPlantilla] = React.useState<string | null>(null);

  const reiniciar = () => {
    versionRef.current = planInicial?.updated_at;
    setNeedsNewVersion(false);
    setAsignarAlumno(false);
    setTambienPlantilla(false);
    setErrorMessage(null);
  };

  return {
    lockRef,
    pendienteRef,
    versionRef,
    isSaving, setIsSaving,
    saveSuccess, setSaveSuccess,
    errorMessage, setErrorMessage,
    needsNewVersion, setNeedsNewVersion,
    asignarAlumno, setAsignarAlumno,
    plantillaGuardada, setPlantillaGuardada,
    tambienPlantilla, setTambienPlantilla,
    copiaPlantilla, setCopiaPlantilla,
    reiniciar,
  };
}

export type EstadoGuardado = ReturnType<typeof useEstadoGuardado>;

/** Guarda la rutina y reintenta una vez al volver la red. */
export function useGuardarRutina({
  isOpen,
  onClose,
  onRoutineSaved,
  planInicial,
  alumnoId,
  alumnoNombre,
  nombresExistentes,
  ofreceTambienPlantilla,
  borrador,
  edicion,
  validacion,
  guardado,
}: {
  isOpen: boolean;
  onClose: () => void;
  onRoutineSaved?: (guardada: RutinaGuardada) => void;
  planInicial?: PlanEntrenamiento | null;
  alumnoId?: string;
  alumnoNombre: string;
  nombresExistentes?: string[];
  ofreceTambienPlantilla: boolean;
  borrador: BorradorRutina;
  edicion: EdicionDias;
  validacion: ValidacionRutina;
  guardado: EstadoGuardado;
}) {
  const { planName, comentarios, selectedTags, estado, esPlantilla, days } = borrador;
  const { selectedDayIdx, irADia } = edicion;
  const { errores, setVerErrores } = validacion;
  const {
    lockRef,
    pendienteRef,
    versionRef,
    setIsSaving,
    setSaveSuccess,
    setErrorMessage,
    setNeedsNewVersion,
    asignarAlumno,
    setPlantillaGuardada,
    tambienPlantilla,
    setCopiaPlantilla,
  } = guardado;

  // El cierre automático es de esta apertura: si el coach cerró antes, no puede cerrar la rutina que abra después.
  const cierreRef = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  React.useEffect(() => () => clearTimeout(cierreRef.current), [isOpen]);

  const guardarRef = React.useRef<(modo: SaveMode) => Promise<void>>(async () => {});

  React.useEffect(() => {
    if (!isOpen) return;
    const alVolverRed = () => {
      const modo = pendienteRef.current;
      pendienteRef.current = null;
      if (modo) void guardarRef.current(modo);
    };
    window.addEventListener("online", alVolverRed);
    return () => window.removeEventListener("online", alVolverRed);
  }, [isOpen]);

  // Guardado transaccional vía RPC guardar_rutina; los errores se registran en errores_app
  const handleSaveToSupabase = async (modo: SaveMode = "guardar") => {
    if (lockRef.current) return;
    lockRef.current = true;
    pendienteRef.current = null;
    let liberar = true;
    setIsSaving(true);
    setErrorMessage(null);
    setPlantillaGuardada(null);
    setCopiaPlantilla(null);
    const comoPlantilla = modo === "plantilla";
    const payload = buildGuardarRutinaPayload({
      planId: planInicial?.id,
      version: versionRef.current,
      comoNueva: modo !== "guardar" && !comoPlantilla,
      comoPlantilla,
      nombre: (modo === "nueva" || comoPlantilla) && nombresExistentes ? nombreUnico(planName, nombresExistentes) : planName,
      comentarios,
      tags: selectedTags,
      alumnoId: comoPlantilla || (modo === "nueva" && !asignarAlumno) ? undefined : alumnoId,
      // guardar_rutina solo aplica payload.estado a plantillas; INACTIVO se conserva y una versión nueva no cambia el estado
      estado: comoPlantilla
        ? "ACTIVO"
        : modo === "version" || !esPlantilla || planInicial?.estado === "INACTIVO" ? undefined : estado,
      days: normalizarSuperseries(days, null, true),
    });

    let planesPreviosOptimista: PlanEntrenamiento[] | null = null;
    try {
      // Un campo inválido se rechaza acá, sin llamar a la RPC, y deja su fila en errores_app (catch)
      const claves = Object.keys(errores);
      if (claves.length > 0) {
        setVerErrores(true);
        // Llevar al coach al primer día con un error
        const diaIdx = days.findIndex((d) => errores[claveDia(d.id)] || d.ejercicios.some((e) => claves.some((c) => c.startsWith(`ej.${e.id}.`))));
        if (diaIdx >= 0 && diaIdx !== selectedDayIdx) irADia(diaIdx);
        throw { code: "GZ010", message: `Revisá los campos marcados en rojo (${claves.length}).`, details: claves.join(", ") };
      }
      // ADR-007 T06: actualización optimista in-place del plan antes de la RPC con rollback en catch.
      if (modo === "guardar" && planInicial?.id) {
        const actuales = useCoachStudioStore.getState().planes;
        if (actuales.some((p) => p.id === planInicial.id)) {
          planesPreviosOptimista = actuales;
          useCoachStudioStore.setState({
            planes: actuales.map((p) =>
              p.id === planInicial.id
                ? {
                    ...p,
                    nombre: payload.nombre,
                    comentarios: payload.comentarios ?? p.comentarios,
                    ...(payload.estado ? { estado: payload.estado } : {}),
                  }
                : p,
            ),
          });
        }
      }
      // GOZS-1497: la plantilla es un clon del plan recién guardado (otra fila, otros días): editar
      // una no cambia la otra. OPT-07: viaja en el mismo pedido; si falla, la rutina del alumno ya quedó
      // guardada, vuelve plantillaError y se avisa sin cerrar.
      const nombrePlantilla =
        ofreceTambienPlantilla && tambienPlantilla && "alumno_id" in payload
          ? nombreUnico(payload.nombre, nombresExistentes ?? [])
          : null;
      const guardada = await guardarRutinaConArbol(
        payload,
        nombrePlantilla ? { nombre: nombrePlantilla, estado: "ACTIVO" } : undefined,
        supabase,
      );

      // La plantilla es otro plan: la versión leída del plan del alumno no cambia
      if (comoPlantilla) setPlantillaGuardada(payload.nombre);
      else borrador.marcarGuardado();
      if (!comoPlantilla && guardada.plan.updated_at) versionRef.current = guardada.plan.updated_at;
      setNeedsNewVersion(false);
      setSaveSuccess(true);
      liberar = false; // tras éxito el candado sigue hasta cerrar: ningún clic re-guarda
      onRoutineSaved?.(guardada);

      let plantillaFallo = false;
      if (nombrePlantilla) {
        if (guardada.plantilla) {
          setCopiaPlantilla(nombrePlantilla);
          onRoutineSaved?.({ ...guardada.plantilla, otrosPlanes: [] });
        } else {
          plantillaFallo = true;
          setErrorMessage(
            `La rutina de ${alumnoNombre ?? "el alumno"} se guardó, pero no pudimos crear la plantilla. Podés crearla desde Rutinas › De alumnos con «Guardar como plantilla».`,
          );
        }
      }
      if (!plantillaFallo) {
        cierreRef.current = setTimeout(() => {
          setSaveSuccess(false);
          onClose();
        }, 1500);
      }
    } catch (err: any) {
      if (planesPreviosOptimista) {
        useCoachStudioStore.setState({ planes: planesPreviosOptimista });
      }
      const { mensaje, detalle, needsNewVersion: nueva } = clasificarErrorGuardado(err, modo);
      if (err?.code !== "GZ010" && esErrorDeRed(err)) pendienteRef.current = modo;
      setErrorMessage(mensaje);
      setNeedsNewVersion(nueva);
      try {
        // OPT-11 (c): identidad ya validada en esta carga, sin otro `GET /auth/v1/user`.
        const usuarioId = await idUsuarioValidado(supabase);
        if (usuarioId) {
          await supabase.from("errores_app").insert({
            usuario_id: usuarioId,
            contexto: "guardar_rutina",
            mensaje_humano: mensaje,
            detalle_tecnico: detalle,
            payload_resumen: resumenPayload(payload),
          });
        }
      } catch {
        // el registro de errores nunca debe tapar el error original
      }
    } finally {
      if (liberar) lockRef.current = false;
      setIsSaving(false);
    }
  };
  guardarRef.current = handleSaveToSupabase;

  return handleSaveToSupabase;
}
