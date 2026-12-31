import * as React from "react";
import { addTransitionType } from "react";
import type { HistoricalLoadEntry } from "@/types/historial";
import type { EstadoAdherencia } from "@/components/coach/adherencia-card";
import { armarAdherencia, type Adherencia } from "@/lib/adherencia";
import { TIPO_REVELA } from "@/lib/ficha-carga";
import { reportarErrorApp } from "@/lib/reportar-error-app";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { AlumnoCuestionarioInicial, DiaRutina, Perfil, PlanEntrenamiento } from "@/types/database.types";

/** GOZS-1375 · Tipo de la Transition con la que se revela un dato diferido de la ficha (vive en `ficha-carga.ts`). */
export { TIPO_REVELA };

interface Entrada {
  alumno: Perfil;
  rutinaActiva: PlanEntrenamiento | null;
  dias: DiaRutina[];
  historialCargas?: HistoricalLoadEntry[];
  cuestionarioProp?: AlumnoCuestionarioInicial | null;
  isLiveDatabase: boolean;
}

/** Lo que llega en `ficha_alumno`: cuestionario inicial, adherencia, totales y marcas. */
export function useBloquesFicha({ alumno, rutinaActiva, dias, historialCargas, cuestionarioProp, isLiveDatabase }: Entrada) {
  "use no memo"; // Igual que la ficha antes de partirla: sin React Compiler.

  const [cuestionario, setCuestionario] = React.useState<AlumnoCuestionarioInicial | null>(
    cuestionarioProp ?? null,
  );
  const [cuestionarioError, setCuestionarioError] = React.useState<string | null>(null);
  // GOZS-1495: el dataset de Studio (RPC y directorio) no trae la bandera; se confirma en perfiles.
  const [cuestionarioRequerido, setCuestionarioRequerido] = React.useState(alumno.cuestionario_requerido === true);

  // OPT-03: el cuestionario y la bandera del perfil llegan en `ficha_alumno` (lo pide la vista de Studio
  // al abrir la ficha). La ficha ya no los consulta por su cuenta.
  const fichaBloques = useCoachStudioStore((s) => s.fichaAlumno[alumno.id]);
  const reintentarFicha = React.useCallback(() => {
    void useCoachStudioStore.getState().cargarFichaAlumno(alumno.id);
  }, [alumno.id]);
  const estadoFicha = fichaBloques?.estado;
  const cuestionarioFicha = fichaBloques?.cuestionario;
  const requeridoFicha = fichaBloques?.cuestionarioRequerido;
  React.useEffect(() => {
    setCuestionarioRequerido(alumno.cuestionario_requerido === true);
    if (cuestionarioProp !== undefined) {
      setCuestionario(cuestionarioProp);
      setCuestionarioError(null);
      return;
    }
    if (!estadoFicha) {
      setCuestionario(null);
      setCuestionarioError(null);
      return;
    }
    // Mientras se relee se sigue mostrando lo que había.
    if (estadoFicha === "cargando") return;
    if (estadoFicha === "error") {
      // G12: con alumno real, un fallo de lectura no se disfraza de "cuestionario pendiente".
      const mensaje = "No pudimos cargar el cuestionario inicial del alumno.";
      setCuestionario(null);
      setCuestionarioError(mensaje);
      void reportarErrorApp({
        contexto: "coach.student_detail.cuestionario",
        mensajeHumano: mensaje,
        error: new Error("ficha_alumno falló"),
        payloadResumen: { alumno_id: alumno.id },
      });
      return;
    }
    setCuestionarioError(null);
    setCuestionario(cuestionarioFicha ?? null);
    // Sin cuestionario: ¿lo pidió el coach en el alta? Si el perfil no lo informa, queda lo que trajo el directorio.
    if (typeof requeridoFicha === "boolean") setCuestionarioRequerido(requeridoFicha);
  }, [alumno.id, alumno.cuestionario_requerido, cuestionarioProp, estadoFicha, cuestionarioFicha, requeridoFicha]);

  // GOZS-163 (§5): calendario de adherencia. Lee registro_sesiones del alumno con el
  // cliente del coach (RLS lo permite) y arma el modelo con la función pura.
  // OPT-11 (d): el efecto guarda las fechas crudas; el modelo se arma en un memo. Así la llegada de
  // los días de rutina (cambia el objetivo) recalcula sin repetir las lecturas de registro_sesiones.
  const [fuenteAdherencia, setFuenteAdherencia] = React.useState<{
    sesiones: { fecha: string }[];
    primeraSesion: string | null;
  } | null>(null);
  const [estadoAdherencia, setEstadoAdherencia] =
    React.useState<EstadoAdherencia>("cargando");
  // GOZS-1711: el objetivo semanal son los días de la secuencia; con todos repetibles no hay objetivo.
  const diasRutinaActiva = rutinaActiva ? dias.filter((d) => d.plan_id === rutinaActiva.id) : [];
  const objetivoAdherencia =
    !rutinaActiva || (diasRutinaActiva.length > 0 && diasRutinaActiva.every((d) => d.repetible))
      ? null
      : diasRutinaActiva.filter((d) => !d.repetible).length;
  const adherencia = React.useMemo<Adherencia | null>(
    () =>
      fuenteAdherencia
        ? armarAdherencia(fuenteAdherencia.sesiones, new Date(), objetivoAdherencia, fuenteAdherencia.primeraSesion)
        : null,
    [fuenteAdherencia, objetivoAdherencia],
  );

  // OPT-03: las fechas llegan en el bloque `adherencia` de `ficha_alumno`; la ficha no lee registro_sesiones.
  const adherenciaFicha = fichaBloques?.adherencia;
  // OPT-03: totales y marcas de todo el historial (servidor); sin ficha en vivo quedan undefined y cada
  // isla cuenta lo cargado.
  const totalSesionesFicha = fichaBloques?.totalSesiones;
  const marcasFicha = fichaBloques?.marcas;
  const mejorPesoGlobalFicha = React.useMemo(
    () => (marcasFicha ? Math.max(0, ...marcasFicha.mejores.map((m) => m.peso_kg)) : undefined),
    [marcasFicha],
  );
  React.useEffect(() => {
    // GOZS-1375: el dato llega dentro de una Transition (tipo `revela`) para que el <ViewTransition
    // update> de la tarjeta funda el esqueleto en el contenido. Un setState suelto cambia sin animar.
    function revelarAdherencia(
      data: { sesiones: { fecha: string }[]; primeraSesion: string | null } | null,
      estado: EstadoAdherencia,
    ) {
      React.startTransition(() => {
        addTransitionType(TIPO_REVELA);
        if (data) setFuenteAdherencia(data);
        setEstadoAdherencia(estado);
      });
    }
    if (!isLiveDatabase) {
      // Sin base en vivo (demo o vista suelta) se arma con el historial que recibió la ficha.
      const sesiones = historialCargas ? historialCargas.map((e) => ({ fecha: e.sesion.fecha })) : [];
      revelarAdherencia({ sesiones, primeraSesion: sesiones[sesiones.length - 1]?.fecha ?? null }, "listo");
      return;
    }
    if (!estadoFicha) {
      setFuenteAdherencia(null);
      setEstadoAdherencia("cargando");
      return;
    }
    if (estadoFicha === "error") {
      revelarAdherencia(null, "error");
      return;
    }
    if (!adherenciaFicha) {
      if (estadoFicha === "cargando") setEstadoAdherencia("cargando");
      return;
    }
    const sesiones = adherenciaFicha.fechas.map((fecha) => ({ fecha }));
    revelarAdherencia(
      { sesiones, primeraSesion: adherenciaFicha.primera ?? sesiones[sesiones.length - 1]?.fecha ?? null },
      "listo",
    );
    // historialCargas solo alimenta el modo sin base: no hace falta re-ejecutar cuando pagina.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alumno.id, isLiveDatabase, estadoFicha, adherenciaFicha]);

  return {
    cuestionario,
    cuestionarioError,
    cuestionarioRequerido,
    estadoFicha,
    reintentarFicha,
    adherencia,
    estadoAdherencia,
    adherenciaFicha,
    totalSesionesFicha,
    marcasFicha,
    mejorPesoGlobalFicha,
  };
}
