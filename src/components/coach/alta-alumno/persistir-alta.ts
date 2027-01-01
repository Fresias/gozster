// Lo que se guarda después de crear la cuenta: actividades, clases fijas, suscripciones y primer pago.
import type { createClient } from "@/lib/supabase/browser";
import { useClasesStore } from "@/store/use-clases-store";
import { useCobrosStore } from "@/store/use-cobros-store";
import { asignarSuscripcionYCobro } from "@/services/cobros-service";
import { esUuid } from "@/lib/athlete/uuid";
import { reportarErrorApp } from "@/lib/reportar-error-app";
import {
  type ActividadConfiguracion,
  type HorarioClaseDisponible,
  type SuscripcionAlta,
  nombreActividad,
  notaBeca,
  type AltaExitosa,
} from "./datos-alta";

/** Datos secundarios que se persisten después de crear la cuenta en Auth (G12). */
export interface DatosPostAlta {
  alumnoId: string;
  alumnoNombre: string;
  alumnoEmail: string;
  alumnoTelefono: string | null;
  sexo?: "F" | "M";
  pesoNum?: number;
  /** GOZS-1495: el coach pide el cuestionario inicial (obligatorio en la Athlete App). */
  cuestionarioRequerido?: boolean;
  actividades: ActividadConfiguracion[];
  clasesFijas: HorarioClaseDisponible[];
  monto: number;
  pagado: boolean;
  medioPago: "TRANSFERENCIA" | "EFECTIVO";
  nota: string | null;
  /** GOZS-1493: fecha del pago (`YYYY-MM-DD`); el ciclo y su vencimiento arrancan ese día. */
  fechaPago?: string | null;
  planId: string | null;
  planNombre: string | null;
  /** GOZS-1575: false si el usuario no tiene acceso financiero; se omite el paso de cobro inicial. */
  registrarCobro?: boolean;
  /**
   * GOZS-1584: una suscripción por actividad (sin combos). Si viene, reemplaza la suscripción única
   * armada con `monto`/`planId`/`planNombre`.
   */
  suscripciones?: SuscripcionAlta[];
  /**
   * GOZS-1584: beca. La suscripción queda por el arancel del plan (`precio_pactado`) y solo la primera
   * cuota se bonifica al 100 % (cobro $0 liquidado con nota "Beca"); las siguientes se cobran normal.
   */
  beca?: boolean;
}

/** Qué quedó realmente guardado tras el alta, y qué hay que avisarle al coach. */
export interface ResultadoPostAlta {
  advertencias: string[];
  actividadesGuardadas: boolean;
  clasesFijasGuardadas: HorarioClaseDisponible[];
  cobroRegistrado: boolean;
  /** El pedido del cuestionario inicial quedó guardado en el perfil (viaja con sexo y peso). */
  cuestionarioPedido: boolean;
}

/**
 * Persiste sexo/peso, actividades, clases fijas y cobro inicial tras el alta.
 * Nunca lanza: cada paso que falla suma una advertencia humana y se reporta
 * best-effort a `errores_app`, para no perder las credenciales ya creadas.
 */
export async function persistirDatosPostAlta(
  supabase: ReturnType<typeof createClient>,
  d: DatosPostAlta,
): Promise<ResultadoPostAlta> {
  const advertencias: string[] = [];
  const fallo = (paso: string, mensajeHumano: string, error: unknown) => {
    advertencias.push(mensajeHumano);
    void reportarErrorApp({
      contexto: "alta_alumno_post_creacion",
      mensajeHumano,
      error,
      payloadResumen: { paso, alumno_id: d.alumnoId },
    }).catch(() => {});
  };

  // GOZS-1656 (OPT-08): 3 viajes en este orden. (a) perfil y actividades en una transacción,
  // (b) suscripción y cobro, (c) clases fijas en lote. Las clases fijas van después de la suscripción
  // porque `asignar_clase_fija` exige una contratación con plan de membresía (si no, GZ004).

  // (a) Sexo, peso corporal, pedido de cuestionario y actividades habilitadas
  const perfilUpdate: { sexo?: "F" | "M"; peso_corporal_kg?: number; cuestionario_requerido?: boolean } = {};
  const { sexo, pesoNum } = d;
  if (sexo === "F" || sexo === "M") perfilUpdate.sexo = sexo;
  if (pesoNum && !isNaN(pesoNum) && pesoNum > 0) perfilUpdate.peso_corporal_kg = pesoNum;
  if (d.cuestionarioRequerido) perfilUpdate.cuestionario_requerido = true;
  const conPerfil = Object.keys(perfilUpdate).length > 0;
  const conActividades = d.actividades.length > 0;
  let actividadesGuardadas = true;
  let perfilGuardado = true;
  if (conPerfil || conActividades) {
    try {
      const { error } = await supabase.rpc("actualizar_perfil_alumno", {
        p_alumno_id: d.alumnoId,
        p_cambios: {
          ...(conPerfil ? { perfil: perfilUpdate } : {}),
          ...(conActividades
            ? {
                actividades: d.actividades.map((a) => ({
                  actividad: a.actividad,
                  veces_por_semana: a.veces_por_semana,
                  pase_libre: a.pase_libre,
                  sin_dias_fijos: Boolean(a.sin_dias_fijos),
                })),
              }
            : {}),
        },
      });
      if (error) throw error;
    } catch (e) {
      // Una sola transacción: si falla, no quedó guardado ni el perfil ni las actividades.
      perfilGuardado = false;
      if (conPerfil) {
        fallo(
          "perfil",
          d.cuestionarioRequerido
            ? "No pudimos guardar el sexo/peso ni el pedido del cuestionario inicial en el perfil."
            : "No pudimos guardar el sexo/peso en el perfil.",
          e,
        );
      }
      if (conActividades) {
        actividadesGuardadas = false;
        fallo("actividades", "No pudimos guardar las actividades seleccionadas.", e);
      }
    }
  }

  // (b) Cobro inicial y suscripción vía RPC transaccional (GOZS-642)
  let cobroRegistrado = false;
  if (d.registrarCobro !== false && d.suscripciones && esUuid(d.alumnoId)) {
    // GOZS-1584: una suscripción por actividad. `esAdicional` evita que la segunda pause la primera
    // o borre las actividades ya guardadas en el paso 2.
    const fallidas: string[] = [];
    let errorSuscripcion: unknown = null;
    for (const s of d.suscripciones) {
      try {
        const res = await asignarSuscripcionYCobro(
          {
            alumnoId: d.alumnoId,
            planId: s.planId,
            actividad: s.actividad,
            monto: d.beca ? 0 : s.monto,
            pagado: d.beca ? true : d.pagado,
            medioPago: d.beca ? "OTRO" : d.medioPago,
            esAdicional: true,
            concepto: s.planNombre ?? nombreActividad(s.actividad),
            nota: d.beca ? notaBeca(d.nota) : d.nota,
            vecesPorSemana: s.vecesPorSemana,
            paseLibre: s.paseLibre,
            fechaPago: d.fechaPago ?? null,
          },
          supabase,
        );
        cobroRegistrado = true;
        if (d.beca && s.monto > 0) {
          // La cuota bonificada no cambia el precio de la suscripción: las siguientes salen de precio_pactado.
          const { error } = await supabase
            .from("contrataciones")
            .update({ precio_pactado: s.monto })
            .eq("id", res.contratacion_id);
          if (error) {
            fallo(
              "beca_precio_pactado",
              `${nombreActividad(s.actividad)}: la beca quedó registrada, pero no pudimos fijar el arancel de las cuotas siguientes.`,
              error,
            );
          }
        }
      } catch (e) {
        fallidas.push(nombreActividad(s.actividad));
        errorSuscripcion = e;
      }
    }
    if (fallidas.length > 0) {
      fallo("cobro_inicial", `No pudimos registrar la suscripción de ${fallidas.join(", ")}.`, errorSuscripcion);
    }
    if (cobroRegistrado) {
      try {
        await fusionarCobrosDelAlta(supabase, d);
      } catch (cacheErr) {
        console.warn("Aviso al refrescar cobros tras el alta:", cacheErr);
      }
    }
  } else if (d.registrarCobro !== false && d.monto >= 0 && (d.monto > 0 || d.actividades.length > 0)) {
    const actividadPrincipal = d.actividades[0] ?? null;
    const cobroLocal = {
      alumnoId: d.alumnoId,
      alumnoNombre: d.alumnoNombre,
      alumnoEmail: d.alumnoEmail,
      alumnoTelefono: d.alumnoTelefono,
      monto: d.monto,
      pagado: d.pagado,
      medioPago: d.medioPago,
      notas: d.nota || undefined,
      actividad: actividadPrincipal?.actividad,
    };
    try {
      if (esUuid(d.alumnoId)) {
        const resRpc = await asignarSuscripcionYCobro(
          {
            alumnoId: d.alumnoId,
            planId: d.planId,
            actividad: d.actividades.length > 1 ? null : (actividadPrincipal?.actividad ?? null),
            monto: d.monto,
            pagado: d.pagado,
            medioPago: d.medioPago,
            esAdicional: false,
            concepto:
              d.planNombre ??
              (d.actividades.length > 0
                ? d.actividades.map((a) => nombreActividad(a.actividad)).join(" + ")
                : "Rutina online"),
            nota: d.nota,
            vecesPorSemana: actividadPrincipal?.veces_por_semana ?? null,
            paseLibre: d.actividades.length > 1 || Boolean(actividadPrincipal?.pase_libre),
            fechaPago: d.fechaPago ?? null,
          },
          supabase,
        );
        cobroRegistrado = true;
        // El cobro ya está en la base: refrescar la caché local es secundario.
        try {
          await fusionarCobrosDelAlta(supabase, d);
          if (!useCobrosStore.getState().cobros.some((c) => c.id === resRpc.cobro_id)) {
            await useCobrosStore.getState().registrarCobroInicial(cobroLocal);
          }
        } catch (cacheErr) {
          console.warn("Aviso al refrescar cobros tras el alta:", cacheErr);
        }
      } else if (d.monto > 0) {
        await useCobrosStore.getState().registrarCobroInicial(cobroLocal);
        cobroRegistrado = true;
      }
    } catch (e) {
      fallo("cobro_inicial", "No pudimos registrar el cobro inicial.", e);
    }
  }

  // (c) Clases fijas en un viaje (éxito parcial por horario)
  const clasesFijasGuardadas: HorarioClaseDisponible[] = [];
  if (d.clasesFijas.length > 0) {
    const r = await useClasesStore.getState().asignarClasesFijas(
      d.clasesFijas.map((cf) => cf.id),
      d.alumnoId,
    );
    const asignadas = new Set(r.asignadas);
    const fallidas = d.clasesFijas.filter((cf) => !asignadas.has(cf.id));
    clasesFijasGuardadas.push(...d.clasesFijas.filter((cf) => asignadas.has(cf.id)));
    if (fallidas.length > 0) {
      const detalle = fallidas.map((c) => `${c.dia_nombre} ${c.hora_inicio} hs`).join(", ");
      fallo("clases_fijas", `No pudimos asignar las clases fijas (${detalle}).`, r.fallidas);
    }
  }

  return {
    advertencias,
    actividadesGuardadas,
    clasesFijasGuardadas,
    cobroRegistrado,
    cuestionarioPedido: Boolean(d.cuestionarioRequerido) && perfilGuardado,
  };
}

/**
 * Pide el cuestionario inicial después del alta (paso «Pedir el cuestionario inicial»): la misma escritura
 * que hace el formulario cuando se tilda la opción. Devuelve si quedó pedido; no lanza.
 */
export async function pedirCuestionarioInicial(
  supabase: ReturnType<typeof createClient>,
  alumnoId: string,
): Promise<boolean> {
  try {
    const { error } = await supabase.rpc("actualizar_perfil_alumno", {
      p_alumno_id: alumnoId,
      p_cambios: { perfil: { cuestionario_requerido: true } },
    });
    if (error) throw error;
    return true;
  } catch (e) {
    void reportarErrorApp({
      contexto: "alta_alumno_post_creacion",
      mensajeHumano: "No pudimos pedir el cuestionario inicial.",
      error: e,
      payloadResumen: { paso: "cuestionario", alumno_id: alumnoId },
    }).catch(() => {});
    return false;
  }
}

/**
 * GOZS-1656 (OPT-08): tras el alta, en vez de releer todos los cobros, contrataciones y pagos del
 * entrenador, lee solo las filas del alumno nuevo (columnas explícitas) y las fusiona en Cobros.
 */
export async function fusionarCobrosDelAlta(supabase: ReturnType<typeof createClient>, d: DatosPostAlta): Promise<void> {
  const { fetchFichaAlumnoComercialLazy } = await import("@/services/alumnos-service");
  const ficha = await fetchFichaAlumnoComercialLazy(d.alumnoId, supabase);
  if (!ficha) return;
  useCobrosStore.getState().fusionarCobrosAlumno({
    alumnoId: d.alumnoId,
    cobros: ficha.cobros,
    contrataciones: ficha.contrataciones,
    perfiles: [{ id: d.alumnoId, nombre_completo: d.alumnoNombre, email: d.alumnoEmail, telefono: d.alumnoTelefono }],
  });
}

/** Arma el resumen mostrando como confirmado solo lo que realmente se guardó (G12). */
export function aplicarResultadoPostAlta(
  base: AltaExitosa,
  d: Pick<DatosPostAlta, "actividades" | "monto" | "pagado" | "medioPago" | "nota" | "beca">,
  r: ResultadoPostAlta,
): AltaExitosa {
  return {
    ...base,
    actividades: r.actividadesGuardadas ? d.actividades : [],
    clases_fijas: r.clasesFijasGuardadas,
    suscripcion_registrada: r.cobroRegistrado,
    beca: Boolean(d.beca) && r.cobroRegistrado,
    cuestionario_pedido: r.cuestionarioPedido,
    cobro_inicial:
      d.monto > 0 && r.cobroRegistrado
        ? {
            monto: d.monto,
            pagado: d.pagado,
            medio_pago: d.medioPago,
            nota: d.nota || undefined,
          }
        : undefined,
    advertencias: r.advertencias,
  };
}
