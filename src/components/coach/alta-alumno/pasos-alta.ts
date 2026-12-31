// Próximos pasos del alta: qué pasos hay, cuál está hecho y qué se le dice al coach. Sin React ni red.
import { CUOTA, estadoDeCobro } from "@/lib/estado-cuota";
import { formatearDinero } from "@/lib/formato";
import type { AltaExitosa } from "./datos-alta";

export type IdPasoAlta = "cuenta" | "acceso" | "rutina" | "cobro" | "cuestionario";

/** `actual`: el paso abierto que todavía no está hecho. `omitido`: quedó para después. */
export type EstadoPasoAlta = "hecho" | "actual" | "pendiente" | "omitido";

/**
 * Cómo quedó compartido el acceso. `mail` lo informa el servidor; `copiado` y `whatsapp` son lo que hizo el
 * coach en esta ventana. Ninguno afirma que el alumno lo recibió.
 */
export type AccesoCompartido = "mail" | "copiado" | "whatsapp";

/** Qué pasó con el cobro inicial en el formulario del alta. */
export type CobroAlta = "pagado" | "por_cobrar" | "bonificado" | "sin_cargo" | "sin_registrar";

export interface OpcionesPasosAlta {
  /** Alta de un entrenador auxiliar: solo tiene cuenta y acceso. */
  esAuxiliar: boolean;
  /**
   * Quien da el alta registra pagos (head coach, ADR-008 §2.5). Sin esto el paso de cobro y su monto no
   * existen: no se dibujan ni se cuentan.
   */
  conCobro: boolean;
}

/** Lo que el coach hizo en el tramo de éxito. Nada de esto viaja a la base. */
export interface InteraccionPasosAlta {
  /** `null`: todavía no copió ni abrió WhatsApp (y el servidor no mandó el mail). */
  acceso: AccesoCompartido | null;
  /** Ya avanzó del paso de acceso: la contraseña temporal no se vuelve a mostrar. */
  accesoCerrado: boolean;
  /** Pasos que dejó para después («Seguir» sin hacerlo, o destildados en «Omitir pasos»). */
  despues: Readonly<Partial<Record<IdPasoAlta, boolean>>>;
  /** Pidió el cuestionario desde el paso (además de lo que ya traía el alta). */
  cuestionarioPedido: boolean;
}

export const INTERACCION_INICIAL: InteraccionPasosAlta = {
  acceso: null,
  accesoCerrado: false,
  despues: {},
  cuestionarioPedido: false,
};

export interface PasoAlta {
  id: IdPasoAlta;
  estado: EstadoPasoAlta;
  titulo: string;
  /** Dato corto que acompaña al título. */
  dato: string;
  /** El paso se puede dejar sin hacer sin que falte nada para entrar a la app. */
  opcional: boolean;
  /** Lleva casilla en «Omitir pasos». */
  omitible: boolean;
  /** Es el último que queda: su casilla no se puede destildar. */
  fijo: boolean;
}

export interface PasosAlta {
  pasos: PasoAlta[];
  /** Paso abierto. Puede estar hecho: el acceso compartido sigue abierto hasta que el coach avanza. */
  actual: IdPasoAlta | null;
  hechos: number;
  omitidos: number;
  total: number;
  /** «Paso 2 de 5» mientras queda alguno; al final, «3 de 5 hechos · 2 para después». */
  tituloLista: string;
}

const TITULO: Readonly<Record<IdPasoAlta, string>> = {
  cuenta: "Cuenta creada",
  acceso: "Compartir el acceso",
  rutina: "Asignar una rutina",
  cobro: "Registrar el cobro inicial",
  cuestionario: "Pedir el cuestionario inicial",
};

/** Rótulo del acceso ya compartido. Dice lo que se hizo acá, no que el alumno lo haya recibido. */
export const ROTULO_ACCESO: Readonly<Record<AccesoCompartido, string>> = {
  mail: "Enviadas por mail",
  copiado: "Credenciales copiadas",
  whatsapp: "WhatsApp abierto",
};

const MEDIO: Readonly<Record<"TRANSFERENCIA" | "EFECTIVO", string>> = {
  TRANSFERENCIA: "Transferencia",
  EFECTIVO: "Efectivo",
};

/** Cobro inicial tal como lo dejó el formulario. Solo tiene sentido para quien registra pagos. */
export function cobroDelAlta(alta: Pick<AltaExitosa, "cobro_inicial" | "suscripcion_registrada" | "beca">): CobroAlta {
  if (alta.cobro_inicial) return alta.cobro_inicial.pagado ? "pagado" : "por_cobrar";
  if (!alta.suscripcion_registrada) return "sin_registrar";
  return alta.beca ? "bonificado" : "sin_cargo";
}

/** El acceso cuenta como compartido si lo hizo el coach o si el servidor mandó el mail. */
export function accesoDelAlta(
  alta: Pick<AltaExitosa, "email_enviado">,
  interaccion: Pick<InteraccionPasosAlta, "acceso">,
): AccesoCompartido | null {
  return interaccion.acceso ?? (alta.email_enviado ? "mail" : null);
}

function datoCobro(alta: AltaExitosa, cobro: CobroAlta, omitido: boolean): string {
  const inicial = alta.cobro_inicial;
  if (inicial) {
    const estado = CUOTA[estadoDeCobro(inicial.pagado, false)].rotulo;
    const medio = inicial.pagado && inicial.medio_pago ? ` · ${MEDIO[inicial.medio_pago]}` : "";
    return `${formatearDinero(inicial.monto)}${medio} · ${omitido ? "Para después" : estado}`;
  }
  if (cobro === "bonificado") return "Beca · primera cuota bonificada";
  if (cobro === "sin_cargo") return "Sin cargo";
  return omitido ? "Para después" : "Sin registrar";
}

/**
 * Arma la lista de pasos del alta con lo que ya pasó en el formulario y lo que hizo el coach después.
 *
 * - Sin `conCobro` no hay paso de cobro (ni su monto): la lista tiene un paso menos.
 * - El cuestionario pedido sale hecho. No pedirlo no frena nada; pedirlo es lo que bloquea la app del alumno.
 * - El acceso queda abierto aunque ya se haya compartido: recién al avanzar deja de mostrarse la contraseña.
 */
export function derivarPasosAlta(
  alta: AltaExitosa,
  opciones: OpcionesPasosAlta,
  interaccion: InteraccionPasosAlta,
): PasosAlta {
  const ids: IdPasoAlta[] = opciones.esAuxiliar
    ? ["cuenta", "acceso"]
    : ["cuenta", "acceso", "rutina", ...(opciones.conCobro ? (["cobro"] as const) : []), "cuestionario"];
  const acceso = accesoDelAlta(alta, interaccion);
  const cobro = cobroDelAlta(alta);
  const cuestionarioPedido = Boolean(alta.cuestionario_pedido) || interaccion.cuestionarioPedido;

  const hecho = (id: IdPasoAlta): boolean =>
    id === "cuenta" ||
    (id === "acceso" && acceso !== null) ||
    (id === "cobro" && (cobro === "pagado" || cobro === "bonificado" || cobro === "sin_cargo")) ||
    (id === "cuestionario" && cuestionarioPedido);
  /** Cerrado: no es el paso abierto ni lo va a ser. */
  const cerrado = (id: IdPasoAlta): boolean =>
    id === "acceso" ? interaccion.accesoCerrado : hecho(id) || Boolean(interaccion.despues[id]);

  const quedan = ids.filter((id) => !cerrado(id));
  const actual = quedan[0] ?? null;

  const pasos = ids.map((id): PasoAlta => {
    const estaHecho = hecho(id);
    const omitido = !estaHecho && cerrado(id);
    const estado: EstadoPasoAlta = estaHecho ? "hecho" : omitido ? "omitido" : id === actual ? "actual" : "pendiente";
    const dato =
      id === "cuenta"
        ? alta.email
        : id === "acceso"
          ? acceso
            ? ROTULO_ACCESO[acceso]
            : omitido
              ? "Sin compartir"
              : "WhatsApp o copiar"
          : id === "rutina"
            ? omitido
              ? "Para después"
              : "Sin rutina"
            : id === "cobro"
              ? datoCobro(alta, cobro, omitido)
              : estaHecho
                ? "Pedido · bloquea la app hasta que responda"
                : "Sin pedir";
    // El acceso no lleva casilla: se deja con «Seguir», que avisa que la contraseña no se vuelve a mostrar.
    const omitible = !estaHecho && id !== "acceso";
    return {
      id,
      estado,
      titulo: TITULO[id],
      dato,
      opcional: !estaHecho && (id === "cobro" || id === "cuestionario"),
      omitible,
      fijo: omitible && quedan.length === 1 && quedan[0] === id,
    };
  });

  const hechos = pasos.filter((p) => p.estado === "hecho").length;
  const omitidos = pasos.filter((p) => p.estado === "omitido").length;
  const total = pasos.length;
  const tituloLista = actual
    ? `Paso ${ids.indexOf(actual) + 1} de ${total}`
    : `${hechos} de ${total} hechos${omitidos > 0 ? ` · ${omitidos} para después` : ""}`;

  return { pasos, actual, hechos, omitidos, total, tituloLista };
}

/** «Seguir» desde el paso abierto: el acceso se cierra; cualquier otro paso sin hacer queda para después. */
export function seguirPasoAlta(interaccion: InteraccionPasosAlta, actual: IdPasoAlta | null): InteraccionPasosAlta {
  if (!actual) return interaccion;
  if (actual === "acceso") return { ...interaccion, accesoCerrado: true };
  return { ...interaccion, despues: { ...interaccion.despues, [actual]: true } };
}

/** Casilla de «Omitir pasos»: tildada, el paso vuelve a la lista; destildada, queda para después. */
export function alternarPasoAlta(interaccion: InteraccionPasosAlta, id: IdPasoAlta, incluido: boolean): InteraccionPasosAlta {
  return { ...interaccion, despues: { ...interaccion.despues, [id]: !incluido } };
}
