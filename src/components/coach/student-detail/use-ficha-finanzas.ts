import * as React from "react";
import type { ActividadSelector } from "@/components/coach/actividades-frecuencia-selector";
import type { ValoresPago } from "@/components/coach/registrar-pago-hoja";
import type { StudentDetailProps } from "@/components/coach/student-detail";
import { derivarLabelsActividadAlumno } from "@/lib/alumno-actividades";
import {
  derivarActividadFrecuencia,
  derivarEstadoPagoAlumno,
  derivarMontoSuscripcion,
} from "@/lib/alumno-ficha";
import { esUuid } from "@/lib/athlete/uuid";
import { claveDia } from "@/lib/clases";
import {
  computeAnchoredRenewalDate,
  derivarContratacionDesdePerfil,
  derivarEstadoContratacion,
  toDateOnly,
} from "@/lib/contrataciones";
import { estadoCuotaDe, type EstadoCuota } from "@/lib/estado-cuota";
import { formatearDinero } from "@/lib/formato";
import { derivarMembresiaPorActividad } from "@/lib/membresia-por-actividad";
import { mensajeDeError } from "@/lib/mensaje-error";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useCobrosStore, vencimientoVisible } from "@/store/use-cobros-store";
import type { EstadoCuenta, MedioPago } from "@/types/database.types";

type Entrada = Pick<
  StudentDetailProps,
  "alumno" | "rutinaActiva" | "historialPlanes" | "onRegistrarRenovacion" | "onExtenderExcepcional"
> & {
  contratacionProp: StudentDetailProps["contratacion"];
  puedeVerFinanzas: boolean;
  isLiveDatabase: boolean;
  isLiveStudent: boolean;
  /** El error de acción se comparte con «Clonar última rutina»: lo guarda la ficha. */
  setErrorAccion: (mensaje: string | null) => void;
};

/** Cobros, pagos y membresía de la ficha: contratación vigente, cuota, renovación, extensión y planes. */
export function useFichaFinanzas({
  alumno,
  rutinaActiva,
  historialPlanes,
  contratacionProp,
  onRegistrarRenovacion,
  onExtenderExcepcional,
  puedeVerFinanzas,
  isLiveDatabase,
  isLiveStudent,
  setErrorAccion,
}: Entrada) {
  "use no memo"; // Igual que la ficha antes de partirla: sin React Compiler.

  // Contratación (ADR-001): si el padre no la inyecta, se deriva del perfil sin
  // inventar datos fuera del esquema generado por @backend-eng.
  const contratacion = React.useMemo(() => {
    if (contratacionProp) return contratacionProp;
    const base = derivarContratacionDesdePerfil(alumno);
    // Si el alumno no tiene fecha_vencimiento_cuota explícita pero tiene rutinaActiva con fecha_fin, sincronizar
    if (!alumno.fecha_vencimiento_cuota && rutinaActiva?.fecha_fin) {
      const finDate = rutinaActiva.fecha_fin.slice(0, 10);
      return {
        ...base,
        fecha_fin: finDate,
        dia_vencimiento: toDateOnly(finDate).getUTCDate(),
        estado: derivarEstadoContratacion(finDate, 5),
      };
    }
    return base;
  }, [contratacionProp, alumno, rutinaActiva]);

  const estadoCuenta: EstadoCuenta =
    alumno.estado_cuenta ??
    (alumno.estado_membresia === "BAJA"
      ? "BAJA_ADMINISTRATIVA"
      : alumno.estado_membresia === "INACTIVA"
      ? "SUSPENDIDO"
      : "ACTIVO");

  // Fecha de corte anclada que resultará de la próxima renovación ("no se corre
  // la fecha": mantiene el día de vencimiento original).
  const proximaFechaAnclada = computeAnchoredRenewalDate(
    contratacion.fecha_fin,
    contratacion.dia_vencimiento,
  );

  const [renovMedio, setRenovMedio] = React.useState<MedioPago>("TRANSFERENCIA");
  const [renovMonto, setRenovMonto] = React.useState("");
  const [isRenovando, setIsRenovando] = React.useState(false);
  const [extFecha, setExtFecha] = React.useState("");
  const [extMotivo, setExtMotivo] = React.useState("");
  const [isExtendiendoExc, setIsExtendiendoExc] = React.useState(false);

  // GOZS-247 + GOZS-1102: Integración con Cobros Store y v_estado_alumno
  const cobros = useCobrosStore((s) => s.cobros);
  const registrarPagoStore = useCobrosStore((s) => s.registrarPago);
  const estadosAlumnoStudio = useCoachStudioStore((s) => s.estadosAlumno);
  const hoyIsoAr = React.useMemo(() => claveDia(new Date()), []);

  const estadoAlumnoVista = React.useMemo(
    () => estadosAlumnoStudio?.find((e) => e.alumno_id === alumno.id) ?? null,
    [estadosAlumnoStudio, alumno.id],
  );

  const cobroItem = React.useMemo(() => {
    const delAlumno = cobros.filter(
      (c) => c.alumnoId === alumno.id || c.contratacionId === contratacion.id,
    );
    if (delAlumno.length === 0) return null;
    const esVenc = (c: (typeof delAlumno)[number]) =>
      c.estado === "VENCIDO" ||
      (Boolean(c.fechaVencimiento) && c.fechaVencimiento.slice(0, 10) < hoyIsoAr && c.estado !== "PAGADO");
    return (
      delAlumno.find(esVenc) ??
      delAlumno.find((c) => c.estado === "PENDIENTE") ??
      delAlumno[0] ??
      null
    );
  }, [cobros, alumno.id, contratacion.id, hoyIsoAr]);

  const historialCobros = React.useMemo(
    () =>
      cobros
        .filter((c) => c.alumnoId === alumno.id)
        .sort((a, b) => b.fechaVencimiento.localeCompare(a.fechaVencimiento)),
    [cobros, alumno.id],
  );

  const [pagoRegistradoEnSesion, setPagoRegistradoEnSesion] = React.useState(false);
  const [isRegistrandoPago, setIsRegistrandoPago] = React.useState(false);
  const [avisoPago, setAvisoPago] = React.useState<string | null>(null);

  // Multiactividad y asignación de planes (GOZS-362 / GOZS-642)
  const contratacionesStudio = useCoachStudioStore((s) => s.contrataciones);
  const alumnoActividadesStudio = useCoachStudioStore((s) => s.alumnoActividades);
  const vincularPlanMembresiaAlumno = useCoachStudioStore((s) => s.vincularPlanMembresiaAlumno);
  const planesCobros = useCobrosStore((s) => s.planes);
  const [modalAsignarPlanAbierto, setModalAsignarPlanAbierto] = React.useState(false);
  const [modalAgregarActividadAbierto, setModalAgregarActividadAbierto] = React.useState(false);

  const contratacionesRealesAlumno = React.useMemo(
    () =>
      contratacionesStudio.filter(
        (c) => c.alumno_id === alumno.id && c.estado !== "VENCIDA",
      ),
    [contratacionesStudio, alumno.id],
  );

  const todasContratacionesAlumno = React.useMemo(() => {
    if (contratacionesRealesAlumno.length > 0) return contratacionesRealesAlumno;
    if (contratacionProp) return [contratacionProp];
    if (!isLiveDatabase && !esUuid(alumno.id)) return [contratacion];
    return [];
  }, [contratacionesRealesAlumno, contratacionProp, isLiveDatabase, alumno.id, contratacion]);

  // GOZS-1586: una fila por suscripción (actividad) con su vencimiento.
  const membresiaPorActividad = React.useMemo(
    () => derivarMembresiaPorActividad(todasContratacionesAlumno, cobros, planesCobros),
    [todasContratacionesAlumno, cobros, planesCobros],
  );
  const actividadesContratadas = React.useMemo(
    () =>
      membresiaPorActividad
        .map((m) => m.actividad)
        .filter((a): a is ActividadSelector => a === "FUNCIONAL" || a === "BOXEO" || a === "RUTINAS"),
    [membresiaPorActividad],
  );

  const tienePlanComercialReal = Boolean(
    cobroItem || contratacionProp || contratacionesRealesAlumno.length > 0,
  );

  const labelsActividad = React.useMemo(() => {
    const planesActivosAlumno = [
      ...(rutinaActiva ? [rutinaActiva] : []),
      ...historialPlanes,
    ];
    return derivarLabelsActividadAlumno({
      alumnoId: alumno.id,
      alumnoActividades: alumnoActividadesStudio,
      contrataciones: contratacionesRealesAlumno,
      planes: planesActivosAlumno,
      planesMembresia: planesCobros,
    });
  }, [
    alumno.id,
    alumnoActividadesStudio,
    contratacionesRealesAlumno,
    rutinaActiva,
    historialPlanes,
    planesCobros,
  ]);

  const actividadFrecuencia = React.useMemo(() => {
    return derivarActividadFrecuencia({
      contratacion,
      rutinaActiva,
      cobroItem,
    });
  }, [contratacion, rutinaActiva, cobroItem]);

  // GOZS-1095 (B2) + GOZS-1102 (B-N2): fuente comercial unificada entre header e isla Membresía.
  const sinPlanComercialReal =
    (isLiveStudent && !tienePlanComercialReal) ||
    (!tienePlanComercialReal && estadoAlumnoVista?.estado === "SIN_CONTRATACION");
  const estadoPagoInfo = React.useMemo(() => {
    const base = derivarEstadoPagoAlumno({
      cobroItem,
      contratacion: sinPlanComercialReal ? null : contratacion,
      alumno: sinPlanComercialReal ? null : alumno,
      pagoRegistradoEnSesion,
    });
    if (pagoRegistradoEnSesion || cobroItem || sinPlanComercialReal || !estadoAlumnoVista) {
      return base;
    }
    if (estadoAlumnoVista.estado === "VENCIDA") {
      return {
        pago: false,
        estado: "VENCIDO" as const,
        etiquetaPrincipal: "No pagó",
        etiquetaDetalle: "Vencida",
      };
    }
    if (estadoAlumnoVista.estado === "PENDIENTE") {
      return {
        pago: false,
        estado: "PENDIENTE" as const,
        etiquetaPrincipal: "No pagó",
        etiquetaDetalle: "Por vencer",
      };
    }
    return base;
  }, [cobroItem, contratacion, alumno, pagoRegistradoEnSesion, sinPlanComercialReal, estadoAlumnoVista]);

  /** Estado de la cuota de la insignia del encabezado y del resumen. */
  const estadoCuotaFicha = React.useMemo<EstadoCuota>(() => {
    if (sinPlanComercialReal) {
      return "SIN_PLAN";
    }
    if (alumno.estado_membresia === "BAJA" || alumno.estado_membresia === "INACTIVA") {
      return estadoCuotaDe(alumno.estado_membresia);
    }
    if (pagoRegistradoEnSesion) {
      return "AL_DIA";
    }
    if (cobroItem) {
      const esVenc =
        cobroItem.estado === "VENCIDO" ||
        (Boolean(cobroItem.fechaVencimiento) &&
          cobroItem.fechaVencimiento.slice(0, 10) < hoyIsoAr &&
          cobroItem.estado !== "PAGADO");
      if (esVenc) {
        return "VENCIDA";
      }
      if (cobroItem.estado === "PENDIENTE") {
        return "POR_VENCER";
      }
    }
    if (estadoAlumnoVista) {
      if (estadoAlumnoVista.estado === "VENCIDA") {
        return "VENCIDA";
      }
      if (estadoAlumnoVista.estado === "PENDIENTE") {
        return "POR_VENCER";
      }
      if (estadoAlumnoVista.estado === "EN_PAUSA") {
        return "EN_PAUSA";
      }
      if (estadoAlumnoVista.estado === "SIN_CONTRATACION") {
        return "SIN_PLAN";
      }
      if (estadoAlumnoVista.al_dia === true) {
        return "AL_DIA";
      }
    }
    if (cobroItem?.estado === "PAGADO") {
      return "AL_DIA";
    }
    return estadoCuotaDe(alumno.estado_membresia);
  }, [sinPlanComercialReal, alumno.estado_membresia, pagoRegistradoEnSesion, cobroItem, hoyIsoAr, estadoAlumnoVista]);

  const montoSuscripcion = React.useMemo(() => {
    return derivarMontoSuscripcion({
      cobroItem,
      contratacion,
    });
  }, [cobroItem, contratacion]);

  const [pagoAbierto, setPagoAbierto] = React.useState(false);
  const [errorPago, setErrorPago] = React.useState<string | null>(null);

  const handleAbrirDialogoPago = () => {
    if (!puedeVerFinanzas) return;
    setErrorPago(null);
    setPagoAbierto(true);
  };

  const handleConfirmarRegistroPago = async ({ monto, medio, nota }: ValoresPago) => {
    if (isRegistrandoPago) return;
    setErrorPago(null);
    setIsRegistrandoPago(true);
    setAvisoPago(null);
    try {
      if (onRegistrarRenovacion) {
        // La RPC renovar_contratacion crea la cuota, registra el pago y extiende, todo en una transacción.
        await onRegistrarRenovacion({
          contratacion,
          monto,
          medioPago: medio,
        });
      } else if (cobroItem) {
        await registrarPagoStore({
          contratacionId: cobroItem.contratacionId,
          monto,
          montoLista: cobroItem.montoLista,
          medioPago: medio,
          notas: nota,
        });
      }

      setPagoRegistradoEnSesion(true);
      setAvisoPago(`Registraste el pago de ${formatearDinero(monto)}.`);
      setPagoAbierto(false);
    } catch {
      setErrorPago("No pudimos registrar el pago. Revisá tu conexión e intentá de nuevo.");
    } finally {
      setIsRegistrandoPago(false);
    }
  };

  const handleRegistrarRenovacion = async () => {
    if (!onRegistrarRenovacion) return;
    setIsRenovando(true);
    setErrorAccion(null);
    try {
      const monto = Number.parseFloat(renovMonto);
      await onRegistrarRenovacion({
        contratacion,
        monto: Number.isFinite(monto) ? monto : 0,
        medioPago: renovMedio,
      });
      setRenovMonto("");
    } catch (e) {
      setErrorAccion(mensajeDeError(e, "No pudimos completar la acción. Intentá de nuevo.", "coach.ficha.accion"));
    } finally {
      setIsRenovando(false);
    }
  };

  const handleExtenderExcepcional = async () => {
    if (!onExtenderExcepcional) return;
    if (!extFecha || !extMotivo.trim()) return;
    setIsExtendiendoExc(true);
    setErrorAccion(null);
    try {
      await onExtenderExcepcional({
        contratacion,
        nuevaFechaFin: extFecha,
        motivo: extMotivo.trim(),
      });
      setExtFecha("");
      setExtMotivo("");
    } catch (e) {
      setErrorAccion(mensajeDeError(e, "No pudimos completar la acción. Intentá de nuevo.", "coach.ficha.accion"));
    } finally {
      setIsExtendiendoExc(false);
    }
  };

  // Plan, vencimiento y monto de la membresía: los usan el resumen y la isla «Membresía».
  const primeraContratacion = todasContratacionesAlumno[0];
  const planPrincipal = primeraContratacion?.plan_membresia_id
    ? planesCobros.find((p) => p.id === primeraContratacion.plan_membresia_id)
    : undefined;
  const nombrePlanReal =
    cobroItem?.servicioNombre ||
    planPrincipal?.nombre ||
    (primeraContratacion?.actividad === "BOXEO"
      ? "Boxeo"
      : primeraContratacion?.actividad === "FUNCIONAL"
      ? "Funcional"
      : primeraContratacion?.tipo_servicio === "ASESORIA_ONLINE"
      ? "Rutina online"
      : undefined);
  // GOZS-1423: una cuota pagada vence cuando termina la vigencia persistida de su contratación.
  const fechaFinReal = (cobroItem ? vencimientoVisible(cobroItem) : null) ?? primeraContratacion?.fecha_fin ?? null;
  const montoReal = cobroItem
    ? montoSuscripcion.formateado
    : primeraContratacion?.precio_pactado != null
    ? formatearDinero(primeraContratacion.precio_pactado)
    : undefined;

  return {
    contratacion,
    estadoCuenta,
    proximaFechaAnclada,
    cobroItem,
    historialCobros,
    planesCobros,
    alumnoActividadesStudio,
    contratacionesRealesAlumno,
    todasContratacionesAlumno,
    membresiaPorActividad,
    actividadesContratadas,
    tienePlanComercialReal,
    labelsActividad,
    actividadFrecuencia,
    estadoPagoInfo,
    estadoCuotaFicha,
    montoSuscripcion,
    nombrePlanReal,
    fechaFinReal,
    montoReal,
    pago: {
      abierto: pagoAbierto,
      setAbierto: setPagoAbierto,
      abrir: handleAbrirDialogoPago,
      registrando: isRegistrandoPago,
      error: errorPago,
      aviso: avisoPago,
      confirmar: handleConfirmarRegistroPago,
    },
    renovacion: {
      medio: renovMedio,
      setMedio: setRenovMedio,
      monto: renovMonto,
      setMonto: setRenovMonto,
      guardando: isRenovando,
      confirmar: handleRegistrarRenovacion,
    },
    extension: {
      fecha: extFecha,
      setFecha: setExtFecha,
      motivo: extMotivo,
      setMotivo: setExtMotivo,
      guardando: isExtendiendoExc,
      confirmar: handleExtenderExcepcional,
    },
    planes: {
      asignarAbierto: modalAsignarPlanAbierto,
      setAsignarAbierto: setModalAsignarPlanAbierto,
      agregarAbierto: modalAgregarActividadAbierto,
      setAgregarAbierto: setModalAgregarActividadAbierto,
      vincular: vincularPlanMembresiaAlumno,
    },
  };
}

export type FichaFinanzas = ReturnType<typeof useFichaFinanzas>;
