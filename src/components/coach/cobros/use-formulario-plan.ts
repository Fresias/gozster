import * as React from "react";
import { sumarUnDiaIso } from "@/components/coach/cobros/fecha-vigencia";
import { claveDia } from "@/lib/clases";
import { mensajeDeError } from "@/lib/mensaje-error";
import { type ActividadPlanOpcion, type PlanMembresiaConVigencia, validarVigenciaFutura } from "@/lib/planes";
import { useCobrosStore } from "@/store/use-cobros-store";

export type DuracionPlan = 1 | 3 | 6 | 12;

export interface ValoresPlan {
  nombre: string;
  actividad: ActividadPlanOpcion;
  duracion: DuracionPlan;
  /** `null` es pase libre. */
  limiteSemanal: number | null;
  precio: number;
  notas: string;
  fechaVigencia: string;
}

/** Lo que se carga junto al abrir: qué plan se edita, sus valores y el error, que arranca vacío. */
interface EstadoFormulario {
  abierto: boolean;
  planEnEdicion: PlanMembresiaConVigencia | null;
  valores: ValoresPlan;
  error: string | null;
}

const VALORES_PLAN_NUEVO: ValoresPlan = {
  nombre: "",
  actividad: "FUNCIONAL",
  duracion: 1,
  limiteSemanal: null,
  precio: 30000,
  notas: "",
  fechaVigencia: "",
};

const mananaIso = () => sumarUnDiaIso(claveDia(new Date()));

function valoresDePlan(plan: PlanMembresiaConVigencia): ValoresPlan {
  const actividad = plan.actividad_tipo ?? (plan.cantidad_actividades === 2 ? "FUNCIONAL_BOXEO" : "FUNCIONAL");
  return {
    nombre: plan.nombre,
    actividad,
    duracion: (plan.duracion_meses as DuracionPlan) || 1,
    limiteSemanal: actividad === "RUTINAS" ? null : plan.limite_semanal,
    precio: plan.precio,
    notas: plan.notas ?? "",
    fechaVigencia: mananaIso(),
  };
}

/** Estado del formulario de crear o modificar un plan. */
export function useFormularioPlan(hoyIso: string) {
  const crearPlan = useCobrosStore((s) => s.crearPlan);
  const modificarPlan = useCobrosStore((s) => s.modificarPlan);

  const [{ abierto, planEnEdicion, valores, error }, setEstado] = React.useState<EstadoFormulario>({
    abierto: false,
    planEnEdicion: null,
    valores: VALORES_PLAN_NUEVO,
    error: null,
  });
  const [guardando, setGuardando] = React.useState(false);

  const abrirCrear = () => {
    setEstado({
      abierto: true,
      planEnEdicion: null,
      valores: { ...VALORES_PLAN_NUEVO, fechaVigencia: mananaIso() },
      error: null,
    });
  };

  const abrirEditar = (plan: PlanMembresiaConVigencia) => {
    setEstado({ abierto: true, planEnEdicion: plan, valores: valoresDePlan(plan), error: null });
  };

  /** Al cerrar, los valores quedan cargados: el diálogo no cambia durante la animación de salida. */
  const cambiarAbierto = (valor: boolean) => setEstado((prev) => ({ ...prev, abierto: valor }));

  const setError = (mensaje: string | null) => setEstado((prev) => ({ ...prev, error: mensaje }));

  const cambiar = (cambios: Partial<ValoresPlan>) =>
    setEstado((prev) => ({ ...prev, valores: { ...prev.valores, ...cambios } }));

  /** Rutinas es online: no lleva límite semanal de clases. */
  const cambiarActividad = (actividad: ActividadPlanOpcion) =>
    cambiar(actividad === "RUTINAS" ? { actividad, limiteSemanal: null } : { actividad });

  const cambiarFechaVigencia = (fechaVigencia: string) =>
    setEstado((prev) => ({ ...prev, valores: { ...prev.valores, fechaVigencia }, error: null }));

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (guardando) return;
    const validacion = validarVigenciaFutura(valores.fechaVigencia, hoyIso);
    if (!validacion.valida) {
      setError(validacion.error ?? "La fecha de vigencia debe ser posterior a hoy.");
      return;
    }

    setGuardando(true);
    try {
      const comunes = {
        nombre: valores.nombre.trim(),
        precio: Number(valores.precio),
        fechaVigencia: valores.fechaVigencia,
        duracionMeses: valores.duracion,
        limiteSemanal: valores.actividad === "RUTINAS" ? null : valores.limiteSemanal,
        notas: valores.notas.trim() || null,
      };
      if (planEnEdicion) {
        await modificarPlan({ planId: planEnEdicion.id, ...comunes });
      } else {
        await crearPlan({ actividad: valores.actividad, ...comunes });
      }
      cambiarAbierto(false);
    } catch (err: unknown) {
      if (err instanceof Error) {
        setError(mensajeDeError(err, "No pudimos guardar el plan.", "coach.cobros.guardar_plan"));
      }
    } finally {
      setGuardando(false);
    }
  };

  return {
    abierto,
    planEnEdicion,
    valores,
    error,
    guardando,
    abrirCrear,
    abrirEditar,
    cambiarAbierto,
    cambiar,
    cambiarActividad,
    cambiarFechaVigencia,
    guardar,
  };
}

export type FormularioPlan = ReturnType<typeof useFormularioPlan>;
