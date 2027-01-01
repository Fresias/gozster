import * as React from "react";
import { addTransitionType } from "react";
import type { CargaFicha } from "@/components/coach/student-detail/carga-ficha-contexto";
import { esUuid } from "@/lib/athlete/uuid";
import { columnasDeFicha, leerAltosFicha, recordarAltoFicha } from "@/lib/ficha-altos-cache";
import {
  altoTipicoDe,
  avisoDeCarga,
  faltaAlgunaFuente,
  FUENTE_PENDIENTE,
  FUENTES_FICHA,
  fuentesDePanel,
  mismosEstados,
  textoDeFalla,
  TIPO_REVELA,
  vistaDePanel,
  type EstadoFuente,
  type EstadosFuentes,
  type FuenteFicha,
} from "@/lib/ficha-carga";
import { reportarErrorApp } from "@/lib/reportar-error-app";
import { useCoachStudioStore, type FichaAlumnoEstado } from "@/store/use-coach-studio";

/** `useLayoutEffect` avisa en el servidor; ahí no hay nada guardado que leer. */
const useEfectoTemprano = typeof document === "undefined" ? React.useEffect : React.useLayoutEffect;

interface Entrada {
  alumnoId: string;
  /**
   * Quien abre la ficha pide `ficha_alumno` y la parte comercial de este alumno (lo hace la vista de Studio).
   * Con `true`, lo que el store todavía no anotó se espera; sin esto, solo cuenta lo que el store ya dice.
   */
  fuentesPedidas?: boolean;
  /** De quién son los altos recordados de los paneles. Sin cuenta no se recuerda nada. */
  userId: string | null;
  /** Cómo va la lectura de las molestias del coach. Sin dato, esa fuente no corre en esta ficha. */
  cargaMolestias?: EstadoFuente;
  onReintentarMolestias?: () => void;
}

/** La fuente `ficha` (lo que trae `ficha_alumno`), leída de su entrada en el store. */
export function fuenteDeFicha(ficha: FichaAlumnoEstado): EstadoFuente {
  return {
    fase: ficha.estado,
    // «listo» es haber llegado; la marca dice si había llegado antes de una relectura o de una falla.
    llego: ficha.llego === true || ficha.estado === "listo",
    // Vale en la falla y mientras se la vuelve a leer (el store conserva la marca hasta la respuesta).
    sinAcceso: ficha.estado !== "listo" && ficha.sinAcceso === true,
    reintentando: ficha.estado === "cargando" && ficha.reintentando === true,
  };
}

const firmaDe = (estados: EstadosFuentes): string =>
  FUENTES_FICHA.map((fuente) => {
    const e = estados[fuente];
    return e ? `${e.fase}${e.llego ? 1 : 0}${e.sinAcceso ? 1 : 0}${e.reintentando ? 1 : 0}` : "-";
  }).join("|");

interface Visto {
  alumnoId: string;
  estados: EstadosFuentes;
  /** En esta apertura se vio alguna silueta o falla: al terminar se anuncia una vez. */
  huboEspera: boolean;
}

/**
 * Carga de la ficha por fuente de datos (`src/lib/ficha-carga.ts`): qué muestra cada panel (contenido,
 * silueta o falla), cuánto alto reserva y el único aviso de la carga.
 *
 * Lo que se ve (`visto`) va un paso detrás del store a propósito: el paso de silueta a contenido se hace
 * dentro de una Transition de tipo `revela`, para que el `<ViewTransition>` del panel funda uno en otro (un
 * `set` de Zustand no entra en una Transition). Al cambiar de alumno no hay paso atrás: se lee el estado del
 * alumno nuevo en el mismo render, así que nunca queda a la vista el estado del anterior.
 */
export function useCargaFicha({ alumnoId, fuentesPedidas, userId, cargaMolestias, onReintentarMolestias }: Entrada) {
  "use no memo"; // Igual que los demás hooks de la ficha: sin React Compiler.

  // Las dos lecturas del store corren para un alumno real (`cargarFichaAlumno`, `cargarFichasAlumnosLazy`).
  // Antes de que el store anote el pedido (el primer render de la ficha) se esperan solo si quien abre la
  // ficha dice que las pide: una ficha suelta, sin nadie que pida nada, no se queda esperando.
  const porLlegar = fuentesPedidas === true && esUuid(alumnoId) ? FUENTE_PENDIENTE : undefined;
  const ficha = useCoachStudioStore((s) => s.fichaAlumno[alumnoId]);
  const comercial = useCoachStudioStore((s) => s.cargaComercialFicha[alumnoId]);
  const reales: EstadosFuentes = {
    ficha: ficha ? fuenteDeFicha(ficha) : porLlegar,
    cobros: comercial ?? porLlegar,
    molestias: cargaMolestias,
  };
  const firma = firmaDe(reales);

  const [visto, setVisto] = React.useState<Visto>(() => ({
    alumnoId,
    estados: reales,
    huboEspera: faltaAlgunaFuente(reales),
  }));
  const delAlumno = visto.alumnoId === alumnoId;
  const mostrados = delAlumno ? visto.estados : reales;
  const huboEspera = delAlumno ? visto.huboEspera : faltaAlgunaFuente(reales);

  React.useEffect(() => {
    if (visto.alumnoId !== alumnoId) {
      setVisto({ alumnoId, estados: reales, huboEspera: faltaAlgunaFuente(reales) });
      return;
    }
    if (mismosEstados(visto.estados, reales)) return;
    const siguiente: Visto = {
      alumnoId,
      estados: reales,
      huboEspera: visto.huboEspera || faltaAlgunaFuente(reales),
    };
    const revela = FUENTES_FICHA.some((f) => reales[f]?.llego === true && visto.estados[f]?.llego === false);
    if (revela) {
      // Silueta → contenido: dentro de una Transition `revela`, como la adherencia (GOZS-1375).
      React.startTransition(() => {
        addTransitionType(TIPO_REVELA);
        setVisto(siguiente);
      });
    } else {
      setVisto(siguiente);
    }
    // `reales` se arma en cada render: la firma dice cuándo cambió.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alumnoId, firma, visto]);

  // El detalle técnico de una falla va a `errores_app`, no a la pantalla. La de `ficha_alumno` ya la informa
  // `use-bloques-ficha`; acá van las otras dos fuentes.
  const fallaCobros = reales.cobros?.fase === "error";
  const fallaMolestias = reales.molestias?.fase === "error";
  React.useEffect(() => {
    if (!fallaCobros) return;
    void reportarErrorApp({
      contexto: "coach.student_detail.carga_cobros",
      mensajeHumano: textoDeFalla("cobros", false, "").titulo,
      error: new Error("la lectura comercial de la ficha falló"),
      payloadResumen: { alumno_id: alumnoId, fuente: "cobros" },
    });
  }, [fallaCobros, alumnoId]);
  React.useEffect(() => {
    if (!fallaMolestias) return;
    void reportarErrorApp({
      contexto: "coach.student_detail.carga_molestias",
      mensajeHumano: textoDeFalla("molestias", false, "").titulo,
      error: new Error("la lectura de v_dolor_activo falló"),
      payloadResumen: { fuente: "molestias" },
    });
  }, [fallaMolestias]);

  // Altos recordados de esta cuenta. Se leen después del primer render (en el servidor no hay nada guardado)
  // y antes de pintar; al pasar a otro alumno se vuelven a leer, con lo que se midió en el anterior.
  const [altos, setAltos] = React.useState<Record<string, number>>({});
  useEfectoTemprano(() => {
    const guardados = leerAltosFicha(userId, columnasDeFicha());
    setAltos((previos) => {
      const claves = Object.keys(guardados);
      const iguales = claves.length === Object.keys(previos).length && claves.every((k) => previos[k] === guardados[k]);
      return iguales ? previos : guardados;
    });
  }, [userId, alumnoId]);

  const reintentar = React.useCallback(
    (fuente: FuenteFicha) => {
      const store = useCoachStudioStore.getState();
      if (fuente === "ficha") void store.cargarFichaAlumno(alumnoId);
      else if (fuente === "cobros") void store.cargarFichaAlumnoLazy(alumnoId);
      else onReintentarMolestias?.();
    },
    [alumnoId, onReintentarMolestias],
  );

  const carga = React.useMemo<CargaFicha>(
    () => ({
      vistaDe: (panelId, fuentes) => vistaDePanel(fuentes ?? fuentesDePanel(panelId), mostrados),
      altoDe: (panelId) => altos[panelId] ?? altoTipicoDe(panelId),
      alMedir: (panelId, alto) => {
        recordarAltoFicha(userId, columnasDeFicha(), panelId, alto);
      },
      reintentar,
    }),
    // `mostrados` cambia de identidad solo cuando cambia lo que se ve (o en el render del cambio de alumno).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [delAlumno ? visto.estados : firma, altos, userId, reintentar],
  );

  return { carga, avisoCarga: avisoDeCarga(mostrados, huboEspera) };
}
