"use client";

import * as React from "react";
import { ViewTransition, addTransitionType } from "react";
import { FunctionsHttpError } from "@supabase/supabase-js";
import { AlertTriangle, Check, Copy, Target, UserPlus, WhatsApp, X } from "@/components/ui/icons";
import { createClient } from "@/lib/supabase/browser";
import { useCerrarConAtras } from "@/components/athlete/use-cerrar-con-atras";
import { Alert } from "@/components/ui/alert";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogForm,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/icon-button";
import { OptionCard } from "@/components/ui/option-card";
import { Stepper, type StepStatus } from "@/components/ui/stepper";
import { ConfirmacionStudio, ConfirmarDescarte } from "@/components/coach/confirmaciones";
import { StudioButton } from "@/components/coach/glass";
import { useCobrosStore } from "@/store/use-cobros-store";
import { listarHorariosActivos } from "@/services/clases-fijas-service";
import { esUuid } from "@/lib/athlete/uuid";
import { cerrarPorSesionVencida, esSesionVencida, MENSAJE_SESION_VENCIDA } from "@/lib/sesion-vencida";
import { getHoyFechaString } from "@/lib/planes";
import { sugerirPlanActividad } from "@/lib/plan-sugerido";
import { ActividadesFrecuenciaSelector } from "@/components/coach/actividades-frecuencia-selector";
import {
  type ActividadTipo,
  type ActividadConfiguracion,
  type HorarioClaseDisponible,
  horariosDesdeAgenda,
  topeClasesFijas,
  type AltaExitosa,
  EMAIL_RE,
  mensajePorStatus,
  esMontoSuscripcionValido,
  esFechaPagoAltaValida,
  type CampoFaltanteAlta,
  type SuscripcionAlta,
  obtenerCamposFaltantesAlta,
  enfocarElementoFormulario,
  mensajeWhatsApp,
  type ConfigActividadAlta,
  SECCION_DATOS,
  SECCION_ACTIVIDADES,
  SECCION_CLASES,
  SECCION_COBRO,
  ACTIVIDADES_INICIALES,
} from "@/components/coach/alta-alumno/datos-alta";
import {
  type DatosPostAlta,
  type ResultadoPostAlta,
  persistirDatosPostAlta,
  aplicarResultadoPostAlta,
  pedirCuestionarioInicial,
} from "@/components/coach/alta-alumno/persistir-alta";
import { type AccesoCompartido, accesoDelAlta } from "@/components/coach/alta-alumno/pasos-alta";
import { AltaExitosaResumen } from "@/components/coach/alta-alumno/alta-exitosa-resumen";
import { SeccionDatosAlta } from "@/components/coach/alta-alumno/seccion-datos-alta";
import { SeccionClasesAlta } from "@/components/coach/alta-alumno/seccion-clases-alta";
import { SeccionCobroAlta } from "@/components/coach/alta-alumno/seccion-cobro-alta";

export {
  type ActividadTipo,
  type ActividadConfiguracion,
  type HorarioClaseDisponible,
  horariosDesdeAgenda,
  topeClasesFijas,
  type AltaExitosa,
  resolverUrlLogin,
  resolverMensajeAlta,
  esMontoSuscripcionValido,
  esFechaPagoAltaValida,
  type CampoFaltanteAlta,
  CHIPS_ARANCEL_RAPIDO,
  notaBeca,
  type SuscripcionAlta,
  obtenerCamposFaltantesAlta,
  enfocarElementoFormulario,
  mensajeWhatsApp,
} from "@/components/coach/alta-alumno/datos-alta";
export {
  type DatosPostAlta,
  type ResultadoPostAlta,
  persistirDatosPostAlta,
  aplicarResultadoPostAlta,
} from "@/components/coach/alta-alumno/persistir-alta";
export { AltaExitosaResumen } from "@/components/coach/alta-alumno/alta-exitosa-resumen";

export interface InviteStudentModalProps {
  isOpen: boolean;
  onClose: () => void;
  /**
   * Se invoca tras un alta exitosa (201) para recargar la lista de alumnos del entrenador. Recibe el id del alumno
   * creado (si la función lo devolvió) para que la lista marque la fila nueva (M11, GOZS-1379 fila 19).
   */
  onInvited: (alumnoId?: string) => void | Promise<void>;
  /** Horarios para clases fijas; sin este prop se leen las clases semanales activas de la agenda. */
  horariosDisponibles?: HorarioClaseDisponible[];
  /** GOZS-1412: solo el ADMIN puede elegir el rol «Entrenador auxiliar» (la Edge Function lo revalida). */
  puedeAltaAuxiliar?: boolean;
  /**
   * GOZS-1575: el usuario puede registrar cobros (`puedeVerFinanzas`: ADMIN o ENTRENADOR con
   * `acceso_financiero`). Sin permiso, el alta no ofrece el cobro inicial ni llama a la RPC de cobro.
   */
  puedeRegistrarCobro?: boolean;
  /**
   * Paso «Asignar una rutina» del resultado: la pantalla que tiene la asignación de rutinas la abre para el
   * alumno nuevo. El alta ya se cerró cuando se llama. Sin este prop, el paso lleva a la ficha.
   */
  onAsignarRutina?: (alumnoId: string) => void;
  /** Pasos del resultado que se resuelven en la ficha (rutina, pago): abre la ficha con el alta ya cerrada. */
  onAbrirFicha?: (alumnoId: string) => void;
}

/** Preguntas antes de perder la contraseña temporal sin haberla compartido (no se vuelve a mostrar). */
const PREGUNTA_ACCESO = {
  cerrar: {
    titulo: "¿Cerrar sin compartir el acceso?",
    descripcion:
      "La contraseña temporal no se vuelve a mostrar. Si cerrás sin copiarla ni mandarla, vas a tener que generar otra desde su ficha.",
    confirmar: "Cerrar sin compartir",
    cancelar: "Volver al alta",
  },
  seguir: {
    titulo: "¿Seguir sin compartir el acceso?",
    descripcion:
      "La contraseña temporal no se vuelve a mostrar. Si seguís sin copiarla ni mandarla, vas a tener que generar otra desde su ficha.",
    confirmar: "Seguir sin compartir",
    cancelar: "Volver al paso",
  },
  otra: {
    titulo: "¿Empezar otra alta sin compartir el acceso?",
    descripcion:
      "La contraseña temporal no se vuelve a mostrar. Si empezás otra alta sin copiarla ni mandarla, vas a tener que generar otra desde su ficha.",
    confirmar: "Empezar otra alta",
    cancelar: "Volver al alta",
  },
} as const;

export function InviteStudentModal({
  isOpen,
  onClose,
  onInvited,
  horariosDisponibles: horariosProp,
  puedeAltaAuxiliar = false,
  puedeRegistrarCobro = true,
  onAsignarRutina,
  onAbrirFicha,
}: InviteStudentModalProps) {
  const [rolAlta, setRolAlta] = React.useState<"ALUMNO" | "ENTRENADOR_AUXILIAR">("ALUMNO");
  // Un auxiliar no lleva actividades, clases fijas ni cobro: queda ENTRENADOR sin permiso financiero.
  const esAuxiliar = puedeAltaAuxiliar && rolAlta === "ENTRENADOR_AUXILIAR";
  // GOZS-1575: el bloque de cobro solo aparece (y se valida) si el alta lo lleva y el usuario puede cobrar.
  const conCobro = !esAuxiliar && puedeRegistrarCobro;
  const [nombreCompleto, setNombreCompleto] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [telefono, setTelefono] = React.useState("");
  const [sexo, setSexo] = React.useState<"F" | "M">("F");
  const [pesoCorporalKg, setPesoCorporalKg] = React.useState<string>("");
  const [pedirCuestionario, setPedirCuestionario] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [alta, setAlta] = React.useState<AltaExitosa | null>(null);
  const [copiado, setCopiado] = React.useState(false);
  // Resultado del alta: qué hizo el coach con el acceso y si ya avanzó de ese paso (la contraseña sale del DOM).
  const [acceso, setAcceso] = React.useState<AccesoCompartido | null>(null);
  const [accesoCerrado, setAccesoCerrado] = React.useState(false);
  // La pregunta conserva su tipo al cerrarse: mientras sale, el texto no cambia.
  const [preguntaAcceso, setPreguntaAcceso] = React.useState<{ tipo: keyof typeof PREGUNTA_ACCESO; abierta: boolean }>({
    tipo: "cerrar",
    abierta: false,
  });
  const preguntarAcceso = (tipo: keyof typeof PREGUNTA_ACCESO) => setPreguntaAcceso({ tipo, abierta: true });
  const cerrarPreguntaAcceso = () => setPreguntaAcceso((p) => ({ ...p, abierta: false }));
  const [loading, setLoading] = React.useState(false);
  const submittingRef = React.useRef(false);
  const emailInputRef = React.useRef<HTMLInputElement | null>(null);
  const montoInputRef = React.useRef<HTMLInputElement | null>(null);
  const fechaPagoInputRef = React.useRef<HTMLInputElement | null>(null);

  // Estado de actividades y frecuencias (GOZS-224 / GOZS-246)
  const [actividades, setActividades] = React.useState<
    Record<ActividadTipo, ConfigActividadAlta>
  >(ACTIVIDADES_INICIALES);

  // Estado de clases fijas vinculadas (GOZS-225 / GOZS-246)
  const [clasesFijasSeleccionadas, setClasesFijasSeleccionadas] = React.useState<string[]>([]);
  // GOZS-1585: clases semanales activas de la agenda, leídas al abrir el alta (no en el boot de /studio).
  const [horariosAgenda, setHorariosAgenda] = React.useState<HorarioClaseDisponible[]>([]);
  React.useEffect(() => {
    if (!isOpen || horariosProp) return;
    let vigente = true;
    listarHorariosActivos()
      .then((hs) => {
        if (vigente) setHorariosAgenda(horariosDesdeAgenda(hs));
      })
      // Las clases fijas son opcionales: si la lectura falla, la sección no aparece y el alta sigue.
      .catch(() => {
        if (vigente) setHorariosAgenda([]);
      });
    return () => {
      vigente = false;
    };
  }, [isOpen, horariosProp]);
  const horariosDisponibles = horariosProp ?? horariosAgenda;

  // Estado de cobro inicial y suscripción (GOZS-351 / GOZS-642)
  const planesCobros = useCobrosStore((s) => s.planes);
  // GOZS-1584: arancel por actividad. Mientras el coach no lo edita, se muestra el del plan sugerido.
  const [montosEditados, setMontosEditados] = React.useState<Partial<Record<ActividadTipo, string>>>({});
  const [beca, setBeca] = React.useState<boolean>(false);
  const [pagoInicialRealizado, setPagoInicialRealizado] = React.useState<boolean>(false);
  const [medioPagoInicial, setMedioPagoInicial] = React.useState<"TRANSFERENCIA" | "EFECTIVO">("TRANSFERENCIA");
  const [notaPagoInicial, setNotaPagoInicial] = React.useState<string>("");
  const [fechaPagoInicial, setFechaPagoInicial] = React.useState<string>(getHoyFechaString);

  // GOZS-1584: un plan sugerido por actividad elegida (exacto o inmediato superior; si no, pase libre).
  const suscripcionesAlta = React.useMemo(
    () =>
      (Object.keys(actividades) as ActividadTipo[])
        .filter((act) => actividades[act].habilitada)
        .map((act) => {
          const cfg = actividades[act];
          const plan = sugerirPlanActividad(planesCobros, act, {
            vecesPorSemana: act === "RUTINAS" ? null : cfg.veces_por_semana,
            paseLibre: act !== "RUTINAS" && cfg.pase_libre,
          });
          const precioSugerido = plan && plan.precio != null ? plan.precio : null;
          const editado = montosEditados[act];
          return {
            actividad: act,
            plan,
            precioSugerido,
            monto: editado ?? (precioSugerido !== null ? String(precioSugerido) : ""),
          };
        }),
    [planesCobros, actividades, montosEditados],
  );

  const reset = React.useCallback(() => {
    setNombreCompleto("");
    setEmail("");
    setTelefono("");
    setSexo("F");
    setPesoCorporalKg("");
    setPedirCuestionario(false);
    setError(null);
    setAlta(null);
    setCopiado(false);
    setAcceso(null);
    setAccesoCerrado(false);
    setPreguntaAcceso((p) => ({ ...p, abierta: false }));
    setLoading(false);
    setMontosEditados({});
    setBeca(false);
    setPagoInicialRealizado(false);
    setMedioPagoInicial("TRANSFERENCIA");
    setNotaPagoInicial("");
    setFechaPagoInicial(getHoyFechaString());
    setActividades(ACTIVIDADES_INICIALES);
    setClasesFijasSeleccionadas([]);
  }, []);

  const handleClose = React.useCallback(() => {
    if (loading) return;
    reset();
    onClose();
  }, [loading, reset, onClose]);
  // Con algo cargado, salir por cualquier vía (Escape, Cancelar, la X o Atrás) pregunta antes de perderlo.
  const [confirmarDescarte, setConfirmarDescarte] = React.useState(false);
  const conDatos =
    alta === null &&
    ([nombreCompleto, email, telefono, pesoCorporalKg, notaPagoInicial].some((v) => v.trim() !== "") ||
      pedirCuestionario ||
      beca ||
      pagoInicialRealizado ||
      sexo !== "F" ||
      clasesFijasSeleccionadas.length > 0 ||
      Object.keys(montosEditados).length > 0 ||
      JSON.stringify(actividades) !== JSON.stringify(ACTIVIDADES_INICIALES));
  // Resultado: la contraseña temporal sigue a la vista y nadie la compartió (ni el coach ni el mail del servidor).
  // No se guarda en ningún lado: perderla obliga a generar otra desde la ficha.
  const sinCompartir = alta !== null && !accesoCerrado && accesoDelAlta(alta, { acceso }) === null;
  const pedirCierre = () => {
    if (loading) return;
    if (conDatos) setConfirmarDescarte(true);
    else if (sinCompartir) preguntarAcceso("cerrar");
    else handleClose();
  };
  // GOZS-1577 (C4): Atrás del navegador cierra solo el modal; la pestaña de Studio no cambia. Con una
  // pregunta abierta, Atrás la cierra a ella y vuelve a la ventana.
  const conPregunta = confirmarDescarte || preguntaAcceso.abierta;
  useCerrarConAtras(isOpen && !conPregunta, pedirCierre);
  useCerrarConAtras(isOpen && confirmarDescarte, () => setConfirmarDescarte(false));
  useCerrarConAtras(isOpen && preguntaAcceso.abierta, cerrarPreguntaAcceso);

  const toggleActividad = (act: ActividadTipo) => {
    setActividades((prev) => {
      const actual = prev[act];
      const nuevaHabilitada = !actual.habilitada;
      // Si se deshabilita una actividad presencial, quitar sus clases fijas
      if (!nuevaHabilitada && (act === "FUNCIONAL" || act === "BOXEO")) {
        setClasesFijasSeleccionadas((prevFijas) =>
          prevFijas.filter((id) => {
            const h = horariosDisponibles.find((item) => item.id === id);
            return h?.actividad !== act;
          }),
        );
      }
      return {
        ...prev,
        [act]: { ...actual, habilitada: nuevaHabilitada },
      };
    });
  };

  const setFrecuenciaPaseLibre = (act: ActividadTipo, paseLibre: boolean) => {
    setActividades((prev) => ({
      ...prev,
      [act]: { ...prev[act], pase_libre: paseLibre },
    }));
  };

  const setFrecuenciaVeces = (act: ActividadTipo, veces: number) => {
    setActividades((prev) => ({
      ...prev,
      [act]: { ...prev[act], veces_por_semana: veces, pase_libre: false },
    }));
    // GOZS-1585: al bajar la frecuencia, se conservan solo las primeras clases fijas hasta el nuevo tope.
    setClasesFijasSeleccionadas((prevFijas) => {
      let deLaActividad = 0;
      return prevFijas.filter((id) => {
        if (horariosDisponibles.find((item) => item.id === id)?.actividad !== act) return true;
        deLaActividad += 1;
        return deLaActividad <= veces;
      });
    });
  };

  // GOZS-1494: sin días fijos, la actividad no lleva clases fijas (se quitan las elegidas).
  const setSinDiasFijos = (act: ActividadTipo, sinDiasFijos: boolean) => {
    setActividades((prev) => ({
      ...prev,
      [act]: { ...prev[act], sin_dias_fijos: sinDiasFijos },
    }));
    if (sinDiasFijos) {
      setClasesFijasSeleccionadas((prevFijas) =>
        prevFijas.filter((id) => horariosDisponibles.find((item) => item.id === id)?.actividad !== act),
      );
    }
  };

  const fijasDeActividad = (ids: string[], act: ActividadTipo) =>
    ids.filter((id) => horariosDisponibles.find((item) => item.id === id)?.actividad === act).length;

  const toggleClaseFija = (horarioId: string) => {
    setClasesFijasSeleccionadas((prev) => {
      if (prev.includes(horarioId)) return prev.filter((id) => id !== horarioId);
      const act = horariosDisponibles.find((item) => item.id === horarioId)?.actividad;
      // GOZS-1585: el tope es la frecuencia de la actividad (el pase libre no tiene tope).
      if (act && fijasDeActividad(prev, act) >= topeClasesFijas(actividades[act])) return prev;
      return [...prev, horarioId];
    });
  };

  // El foco inicial es el email (como antes con `autoFocus`): el diálogo se abre después de montar.
  React.useEffect(() => {
    if (isOpen && !alta) emailInputRef.current?.focus();
  }, [isOpen, alta]);

  // Paso «actual» del índice: la sección que está a la vista (solo presentación).
  const [pasoActual, setPasoActual] = React.useState<string>(SECCION_DATOS);
  if (!isOpen) return null;

  const emailLimpio = email.trim().toLowerCase();
  const nombreLimpio = nombreCompleto.trim();
  // El nombre es opcional: basta un email válido para dar de alta.
  const esValido = EMAIL_RE.test(emailLimpio);
  const montoValido = suscripcionesAlta.every((s) => esMontoSuscripcionValido(s.monto));
  const hoyFecha = getHoyFechaString();
  const fechaPagoValida = esFechaPagoAltaValida(fechaPagoInicial, hoyFecha);
  const camposFaltantes = obtenerCamposFaltantesAlta(
    esValido,
    !conCobro || montoValido,
    !conCobro || fechaPagoValida,
  );
  const primerCampoFaltante = camposFaltantes[0] ?? null;

  const enfocarCampoFaltante = (campoId: CampoFaltanteAlta["id"]) => {
    const target =
      campoId === "alta-email"
        ? emailInputRef.current
        : campoId === "alta-fecha-pago"
          ? fechaPagoInputRef.current
          : montoInputRef.current;
    enfocarElementoFormulario(target);
  };

  // Filtrar horarios según las actividades presenciales habilitadas
  const horariosFiltrados = horariosDisponibles.filter(
    (h) => actividades[h.actividad]?.habilitada && !actividades[h.actividad]?.sin_dias_fijos,
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || submittingRef.current) return;
    setError(null);

    if (!esValido) {
      setError("Ingresá un email válido.");
      return;
    }

    if (conCobro && !montoValido) {
      setError("Ingresá un monto de suscripción válido.");
      return;
    }

    if (conCobro && !fechaPagoValida) {
      setError("Ingresá la fecha de pago: puede ser hoy o pasada, no futura.");
      return;
    }

    submittingRef.current = true;
    setLoading(true);
    try {
      const pesoNum = pesoCorporalKg.trim() ? parseFloat(pesoCorporalKg.trim()) : undefined;
      const supabase = createClient();
      const { data, error: fnError } = await supabase.functions.invoke<AltaExitosa>(
        "alta-alumno-directa",
        {
          body: {
            email: emailLimpio,
            nombre_completo: nombreLimpio || undefined,
            telefono: telefono.trim() || undefined,
            sexo: sexo || undefined,
            peso_corporal_kg: pesoNum && !isNaN(pesoNum) ? pesoNum : undefined,
            ...(esAuxiliar ? { rol: "ENTRENADOR_AUXILIAR" } : {}),
          },
        },
      );

      if (fnError) {
        if (fnError instanceof FunctionsHttpError) {
          const status = fnError.context?.status ?? 0;
          let serverMsg: string | undefined;
          try {
            const body = await fnError.context.json();
            serverMsg = body?.error;
          } catch {
            // Respuesta sin JSON legible; usamos el mensaje por status.
          }
          // GOZS-1576: un 401 (o un 403 sin sesión detrás) es sesión vencida, no falta de permiso.
          if (await esSesionVencida(fnError, supabase)) {
            setError(MENSAJE_SESION_VENCIDA);
            void cerrarPorSesionVencida();
            return;
          }
          setError(mensajePorStatus(status, serverMsg));
        } else {
          setError("No pudimos conectar con el servidor. Revisá tu conexión e intentá otra vez.");
        }
        setLoading(false);
        return;
      }

      if (!data?.password_temporal) {
        setError("El alta se procesó pero no recibimos las credenciales. Recargá la lista de alumnos.");
        setLoading(false);
        return;
      }

      if (esAuxiliar) {
        React.startTransition(() => {
          addTransitionType("alta-ok");
          setAlta(data);
        });
        await onInvited(data.alumno_id || undefined);
        return;
      }

      // Preparar actividades seleccionadas
      const actividadesConfiguradas: ActividadConfiguracion[] = (
        Object.entries(actividades) as [ActividadTipo, ConfigActividadAlta][]
      )
        .filter(([_, cfg]) => cfg.habilitada)
        .map(([act, cfg]) =>
          // Rutina online: precio fijo mensual, sin cantidad de días (GOZS-1494).
          act === "RUTINAS"
            ? { actividad: act, veces_por_semana: null, pase_libre: false, sin_dias_fijos: false }
            : {
                actividad: act,
                veces_por_semana: cfg.pase_libre ? null : cfg.veces_por_semana,
                pase_libre: cfg.pase_libre,
                sin_dias_fijos: !cfg.pase_libre && cfg.sin_dias_fijos,
              },
        );

      // Preparar clases fijas asignadas
      const clasesFijasAsignadas = horariosDisponibles.filter((h) =>
        clasesFijasSeleccionadas.includes(h.id),
      );

      // Persistir sexo/peso, actividades, clases fijas y cobro inicial (G12)
      const suscripciones: SuscripcionAlta[] = suscripcionesAlta.map((s) => {
        const cfg = actividadesConfiguradas.find((a) => a.actividad === s.actividad);
        return {
          actividad: s.actividad,
          planId: esUuid(s.plan?.id) ? s.plan!.id : null,
          planNombre: s.plan?.nombre ?? null,
          monto: Number(s.monto),
          vecesPorSemana: cfg?.veces_por_semana ?? null,
          paseLibre: Boolean(cfg?.pase_libre),
        };
      });
      const montoNum = beca ? 0 : suscripciones.reduce((total, s) => total + s.monto, 0);
      const primera = suscripcionesAlta[0];
      const datosPostAlta: DatosPostAlta = {
        alumnoId: data.alumno_id,
        alumnoNombre: nombreLimpio || emailLimpio,
        alumnoEmail: emailLimpio,
        alumnoTelefono: telefono.trim() || null,
        sexo,
        pesoNum,
        cuestionarioRequerido: pedirCuestionario,
        actividades: actividadesConfiguradas,
        clasesFijas: clasesFijasAsignadas,
        monto: montoNum,
        pagado: beca || pagoInicialRealizado,
        medioPago: medioPagoInicial,
        nota: notaPagoInicial.trim() || null,
        fechaPago: fechaPagoInicial,
        planId: esUuid(primera?.plan?.id) ? primera!.plan!.id : null,
        planNombre: primera?.plan?.nombre ?? null,
        registrarCobro: puedeRegistrarCobro,
        suscripciones,
        beca,
      };
      const resultado: ResultadoPostAlta = data.alumno_id
        ? await persistirDatosPostAlta(supabase, datosPostAlta)
        : {
            advertencias: [
              "No recibimos el identificador del alumno: completá actividades, clases fijas y cobro desde su ficha.",
            ],
            actividadesGuardadas: false,
            clasesFijasGuardadas: [],
            cobroRegistrado: false,
            cuestionarioPedido: false,
          };

      const altaLista = aplicarResultadoPostAlta(
        { ...data, sexo, peso_corporal_kg: pesoNum && !isNaN(pesoNum) ? pesoNum : null },
        datosPostAlta,
        resultado,
      );
      // GOZS-1379 (fila 18): el paso a «resultado» llega después de varios `await`. Fuera de una Transition el
      // contenido cambiaría sin animación; con el tipo `alta-ok` la caja pasa del formulario al resultado (ficha 14).
      React.startTransition(() => {
        addTransitionType("alta-ok");
        setAlta(altaLista);
      });
      await onInvited(data.alumno_id || undefined);
    } catch {
      setError("No pudimos conectar con el servidor. Revisá tu conexión e intentá otra vez.");
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  };

  const handleCopiar = async () => {
    if (!alta) return;
    const texto = `Email: ${alta.email}\nContraseña temporal: ${alta.password_temporal}`;
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(texto);
        setCopiado(true);
        setAcceso("copiado");
        window.setTimeout(() => setCopiado(false), 2500);
      }
    } catch {
      setError("No pudimos copiar al portapapeles. Copiá las credenciales manualmente.");
    }
  };

  const whatsappHref = alta
    ? (() => {
        const digits = telefono.replace(/\D/g, "");
        const text = encodeURIComponent(
          mensajeWhatsApp(alta, nombreLimpio, alta.actividades || [], alta.clases_fijas || []),
        );
        return digits ? `https://wa.me/${digits}?text=${text}` : `https://wa.me/?text=${text}`;
      })()
    : "#";

  // Avanzar del paso de acceso: la contraseña temporal sale del documento y del estado de la ventana.
  const cerrarAcceso = () => {
    setAccesoCerrado(true);
    setCopiado(false);
    setError(null);
    setAlta((previa) => (previa ? { ...previa, password_temporal: "" } : previa));
  };
  const confirmarPreguntaAcceso = () => {
    cerrarPreguntaAcceso();
    if (preguntaAcceso.tipo === "cerrar") handleClose();
    else if (preguntaAcceso.tipo === "seguir") cerrarAcceso();
    else reset();
  };
  // Pasos que se resuelven en otra pantalla: primero se cierra el alta (nada de ventanas encima de ventanas).
  const salirHacia = (destino: ((alumnoId: string) => void) | undefined) => {
    const alumnoId = alta?.alumno_id;
    if (!destino || !alumnoId) return undefined;
    return () => {
      if (loading) return;
      handleClose();
      destino(alumnoId);
    };
  };
  const tituloExito = nombreLimpio ? `${nombreLimpio} ya tiene su cuenta` : "La cuenta ya está creada";

  const pasosDelIndice: { id: string; titulo: string; falta: boolean }[] = esAuxiliar
    ? [{ id: SECCION_DATOS, titulo: "Datos personales", falta: !esValido }]
    : [
    { id: SECCION_DATOS, titulo: "Datos personales", falta: !esValido },
    { id: SECCION_ACTIVIDADES, titulo: "Actividades y frecuencia semanal", falta: false },
    ...(horariosFiltrados.length > 0
      ? [{ id: SECCION_CLASES, titulo: "Clases fijas semanales", falta: false }]
      : []),
    ...(conCobro
      ? [{ id: SECCION_COBRO, titulo: "Cobro inicial y suscripción", falta: !montoValido }]
      : []),
    ];

  const estadoDelPaso = (id: string, index: number, falta: boolean): StepStatus => {
    // GOZS-1889: el paso actual manda; «falta» solo marca pasos que el coach ya dejó atrás. Un paso que
    // todavía no alcanzó (p. ej. el cobro sin monto) queda pendiente: si no, se ve resaltado estando en el 1.
    const actual = pasosDelIndice.findIndex((p) => p.id === pasoActual);
    if (index === actual) return "current";
    if (index > actual) return "pending";
    return falta ? "incomplete" : "done";
  };

  const irASeccion = (id: string) => {
    const reducir =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.getElementById(id)?.scrollIntoView({ behavior: reducir ? "auto" : "smooth", block: "start" });
    setPasoActual(id);
  };

  const alDesplazar = (ev: React.UIEvent<HTMLElement>) => {
    const arriba = ev.currentTarget.getBoundingClientRect().top;
    let visible = pasosDelIndice[0]?.id ?? SECCION_DATOS;
    for (const p of pasosDelIndice) {
      const el = document.getElementById(p.id);
      if (el && el.getBoundingClientRect().top - arriba <= 96) visible = p.id;
    }
    if (visible !== pasoActual) setPasoActual(visible);
  };

  return (
    <>
    <Dialog
      open={isOpen}
      onOpenChange={(abierto) => {
        if (!abierto) pedirCierre();
      }}
      busy={loading}
    >
      <DialogContent
        layout="sections"
        size="md"
        dismissible={false}
        closeOnEscape
        hideClose
        className="s-dialogo--proceso"
        aria-labelledby="alta-alumno-modal-title"
        data-testid="alta-alumno-dialog"
      >
        {/* GOZS-1379 (fila 18, receta 8): el límite está en el contenido porque el diálogo no se toca (D10).
            Solo anima en `alta-ok`; ese tipo le pasa el nombre a la caja (`data-vt-caja`, 13-transiciones-vista.css). */}
        <ViewTransition update={{ "alta-ok": "s-vt-caja", default: "none" }} default="none">
        <div data-testid="alta-alumno-sheet" data-vt-caja="" className="flex min-h-0 flex-1 flex-col">
          {/* La manija de la hoja inferior la dibuja el diálogo; este elemento conserva su `data-testid`. */}
          <span aria-hidden="true" data-testid="alta-sheet-handle" className="hidden" />

          <DialogHeader>
            <DialogTitle id="alta-alumno-modal-title" className="flex items-center gap-2">
              {alta ? (
                <>
                  <span className="s-proximos__sello" aria-hidden="true">
                    <Check className="s-ic s-ic-20" />
                  </span>
                  <span className="min-w-0">{tituloExito}</span>
                </>
              ) : (
                <>
                  <UserPlus className="s-ic s-ic-24 shrink-0" aria-hidden="true" /> Alta de alumno
                </>
              )}
            </DialogTitle>
            <DialogDescription>
              {alta
                ? "Compartí el acceso y seguí con los próximos pasos."
                : "Creá la cuenta al instante, configurá actividades y vinculá sus clases fijas."}
            </DialogDescription>
          </DialogHeader>
          <IconButton
            onClick={pedirCierre}
            disabled={loading}
            aria-label="Cerrar alta de alumno"
            className="s-dialogo__cerrar"
          >
            <X className="s-ic s-ic-20" aria-hidden="true" />
          </IconButton>

          {alta ? (
            /* Resultado: próximos pasos (cuenta creada, acceso, rutina, cobro y cuestionario) */
            <AltaExitosaResumen
              alta={alta}
              nombre={nombreLimpio}
              esAuxiliar={esAuxiliar}
              conCobro={conCobro}
              acceso={accesoDelAlta(alta, { acceso })}
              accesoCerrado={accesoCerrado}
              ocupado={loading}
              onAccesoCompartido={setAcceso}
              onCerrarAcceso={() => (sinCompartir ? preguntarAcceso("seguir") : cerrarAcceso())}
              onListo={handleClose}
              onOtraAlta={() => (sinCompartir ? preguntarAcceso("otra") : reset())}
              onAsignarRutina={salirHacia(onAsignarRutina)}
              onAbrirFicha={salirHacia(onAbrirFicha)}
              onPedirCuestionario={
                alta.alumno_id ? () => pedirCuestionarioInicial(createClient(), alta.alumno_id) : undefined
              }
            >
              <div className="flex flex-wrap gap-2">
                <StudioButton
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleCopiar}
                  data-testid="alta-alumno-copiar"
                >
                  {copiado ? (
                    <>
                      <Check className="s-ic s-ic-16" aria-hidden="true" />
                      Credenciales copiadas
                    </>
                  ) : (
                    <>
                      <Copy className="s-ic s-ic-16" aria-hidden="true" />
                      Copiar credenciales
                    </>
                  )}
                </StudioButton>
                {/* Botón dibujado como enlace (L10 §4.9): `Button` solo dibuja `<button>`. Abrir WhatsApp no
                    prueba que el mensaje se haya mandado: el paso queda como «WhatsApp abierto». */}
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="alta-alumno-whatsapp"
                  className="s-btn s-btn--contorno s-btn--sm"
                  onClick={() => setAcceso("whatsapp")}
                >
                  <WhatsApp className="s-ic s-ic-16" aria-hidden="true" />
                  Enviar por WhatsApp
                </a>
              </div>

              {error && (
                <Alert
                  variant="destructive"
                  icon={<AlertTriangle className="s-ic s-ic-16" aria-hidden="true" />}
                  className="w-full text-left"
                >
                  {error}
                </Alert>
              )}
            </AltaExitosaResumen>
          ) : (
            /* Formulario de alta completa con actividades, frecuencia y clases fijas */
            <>
              <div className="s-dialogo__pasos">
                <Stepper
                  mode="index"
                  aria-label="Pasos del alta"
                  data-testid="alta-pasos"
                  current={pasoActual}
                  steps={pasosDelIndice.map((p, i) => ({
                    id: p.id,
                    label: <span className="s-sr">{p.titulo}</span>,
                    status: estadoDelPaso(p.id, i, p.falta),
                  }))}
                  onStepSelect={(id, ev) => {
                    ev.preventDefault();
                    irASeccion(id);
                  }}
                />
              </div>

              <DialogForm onSubmit={handleSubmit} noValidate>
                <DialogBody data-testid="alta-modal-body" onScroll={alDesplazar}>
                  {/* 1. Datos personales */}
                  <SeccionDatosAlta
                    puedeAltaAuxiliar={puedeAltaAuxiliar}
                    rolAlta={rolAlta}
                    setRolAlta={setRolAlta}
                    loading={loading}
                    esAuxiliar={esAuxiliar}
                    emailInputRef={emailInputRef}
                    email={email}
                    setEmail={setEmail}
                    nombreCompleto={nombreCompleto}
                    setNombreCompleto={setNombreCompleto}
                    telefono={telefono}
                    setTelefono={setTelefono}
                    sexo={sexo}
                    setSexo={setSexo}
                    pesoCorporalKg={pesoCorporalKg}
                    setPesoCorporalKg={setPesoCorporalKg}
                  />

                  {!esAuxiliar && (
                  <>
                  {/* GOZS-1495: cuestionario inicial obligatorio en la Athlete App */}
                  <div className="s-opciones">
                    <OptionCard
                      type="checkbox"
                      checked={pedirCuestionario}
                      onChange={(ev) => setPedirCuestionario(ev.target.checked)}
                      data-testid="alta-pedir-cuestionario"
                      title="Pedir cuestionario inicial"
                      description="Al entrar a la app, el alumno completa objetivo, disponibilidad, lesiones y lugar antes de poder usarla. Lo ves en su ficha."
                    />
                  </div>

                  {/* 2. Actividades y frecuencia semanal */}
                  <section id={SECCION_ACTIVIDADES} className="s-bloque s-bloque--borde grid gap-3">
                    <div>
                      <h3 className="s-bloque__tit">
                        <Target className="s-ic s-ic-20" aria-hidden="true" /> Actividades y frecuencia semanal
                      </h3>
                      <p className="s-t-sec text-muted-foreground">
                        Elegí las disciplinas que realizará el alumno y definí su frecuencia o pase libre.
                      </p>
                    </div>

                    <ActividadesFrecuenciaSelector
                      actividades={actividades}
                      onToggle={toggleActividad}
                      onPaseLibre={setFrecuenciaPaseLibre}
                      onVeces={setFrecuenciaVeces}
                      onSinDiasFijos={setSinDiasFijos}
                    />
                  </section>

                  {/* 3. Clases fijas semanales */}
                  {horariosFiltrados.length > 0 && (
                    <SeccionClasesAlta
                      clasesFijasSeleccionadas={clasesFijasSeleccionadas}
                      horariosFiltrados={horariosFiltrados}
                      fijasDeActividad={fijasDeActividad}
                      actividades={actividades}
                      toggleClaseFija={toggleClaseFija}
                    />
                  )}

                  {/* 4. Cobro inicial y suscripción (GOZS-351); sin acceso financiero, solo un aviso (GOZS-1575) */}
                  {!conCobro ? (
                    <p className="s-t-sec m-0 text-muted-foreground" data-testid="alta-cobro-sin-permiso">
                      El cobro inicial lo registra quien tiene acceso financiero.
                    </p>
                  ) : (
                  <SeccionCobroAlta
                    suscripcionesAlta={suscripcionesAlta}
                    montoInputRef={montoInputRef}
                    setMontosEditados={setMontosEditados}
                    montoValido={montoValido}
                    beca={beca}
                    setBeca={setBeca}
                    pagoInicialRealizado={pagoInicialRealizado}
                    setPagoInicialRealizado={setPagoInicialRealizado}
                    fechaPagoInputRef={fechaPagoInputRef}
                    hoyFecha={hoyFecha}
                    fechaPagoValida={fechaPagoValida}
                    fechaPagoInicial={fechaPagoInicial}
                    setFechaPagoInicial={setFechaPagoInicial}
                    medioPagoInicial={medioPagoInicial}
                    setMedioPagoInicial={setMedioPagoInicial}
                    notaPagoInicial={notaPagoInicial}
                    setNotaPagoInicial={setNotaPagoInicial}
                  />
                  )}
                  </>
                  )}
                </DialogBody>

                {/* Pie fijo fuera del scroll: aviso accionable, error del envío y acciones */}
                <DialogFooter data-testid="alta-modal-footer" className="flex-wrap">
                  {error && (
                    <Alert
                      variant="destructive"
                      icon={<AlertTriangle className="s-ic s-ic-16" aria-hidden="true" />}
                      className="w-full"
                    >
                      {error}
                    </Alert>
                  )}
                  {primerCampoFaltante && (
                    <Alert
                      variant="warning"
                      role="status"
                      icon={<AlertTriangle className="s-ic s-ic-16" aria-hidden="true" />}
                      className="w-full"
                    >
                      <span className="block min-w-0">
                        <StudioButton
                          type="button"
                          variant="link"
                          data-testid="alta-footer-faltantes-btn"
                          data-target-field={primerCampoFaltante.id}
                          onClick={() => enfocarCampoFaltante(primerCampoFaltante.id)}
                        >
                          Falta completar:{" "}
                          <strong>{camposFaltantes.map((c) => c.label).join(", ")}</strong>
                        </StudioButton>
                      </span>
                    </Alert>
                  )}
                  <StudioButton type="button" variant="outline" onClick={pedirCierre} disabled={loading}>
                    Cancelar
                  </StudioButton>
                  <StudioButton
                    type="submit"
                    loading={loading}
                    disabled={loading || !esValido || (conCobro && (!montoValido || !fechaPagoValida))}
                    data-testid="invite-student-submit"
                  >
                    <Check className="s-ic s-ic-16" aria-hidden="true" />
                    {loading ? "Dando de alta…" : "Dar de alta"}
                  </StudioButton>
                </DialogFooter>
              </DialogForm>
            </>
          )}
        </div>
        </ViewTransition>
      </DialogContent>
    </Dialog>
    <ConfirmarDescarte
      open={isOpen && confirmarDescarte}
      onSeguir={() => setConfirmarDescarte(false)}
      descripcion="Todavía no diste de alta al alumno. Si salís ahora, se pierde lo que cargaste."
      onDescartar={() => {
        setConfirmarDescarte(false);
        handleClose();
      }}
      data-testid="alta-descartar"
    />
    <ConfirmacionStudio
      open={isOpen && preguntaAcceso.abierta}
      onOpenChange={(abierta) => !abierta && cerrarPreguntaAcceso()}
      title={PREGUNTA_ACCESO[preguntaAcceso.tipo].titulo}
      description={PREGUNTA_ACCESO[preguntaAcceso.tipo].descripcion}
      confirmLabel={PREGUNTA_ACCESO[preguntaAcceso.tipo].confirmar}
      cancelLabel={PREGUNTA_ACCESO[preguntaAcceso.tipo].cancelar}
      destructive
      onConfirm={confirmarPreguntaAcceso}
      data-testid="alta-sin-compartir"
    />
    </>
  );
}
