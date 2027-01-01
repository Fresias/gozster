"use client";

import * as React from "react";
import { useStudioLocalFirst } from "@/components/coach/studio-local-first-provider";
import { abrirFichaEnUrl } from "@/lib/ficha-en-url";
import {
  avisosVisibles,
  leerActividad,
  leerEntrenandoAhora,
  type AvisoActividad,
  type SeriesSesionEnVivo,
} from "@/lib/inicio-en-vivo";
import { useInicioStudioSync } from "@/store/use-inicio-studio-sync";
import { usePermisosStudio } from "@/store/use-organizacion";
import { ActividadInicio } from "./actividad-inicio";
import { EntrenandoAhora } from "./entrenando-ahora";
import { desmarcarDescarteActividad, marcarDescarteActividad, useDescartesActividad } from "./descartes-actividad";
import { useMinutoEnVivo } from "./use-minuto-en-vivo";

export interface InicioEnVivoProps {
  userId: string | null;
  /** Con datos reales. En modo demostración las dos secciones no se dibujan. */
  isLiveMode: boolean;
  /** Sin conexión el reloj no pide nada: se ve lo último que llegó. */
  isOnline: boolean;
  navegar: (url: string) => void;
  onEscribirle?: (alumnoId: string) => void;
  /** Pruebas: reemplaza al reloj. */
  ahoraFijo?: number | null;
}

// El servicio (series de una sesión y descarte) baja recién cuando hace falta: no va en el JS inicial de Studio.
const servicio = () => import("@/services/inicio-en-vivo-service");

const leerSeries = (sesionId: string): Promise<SeriesSesionEnVivo> =>
  servicio().then((s) => s.leerSeriesSesionEnVivo(sesionId));

/**
 * Inicio · «Entrenando ahora» y «Actividad». Los dos bloques llegan en `sync_studio` (un solo viaje al
 * arranque) y se leen de la copia de la cuenta. Un único reloj de un minuto, pausado con la pestaña oculta,
 * mueve los tiempos relativos y pide la resincronización de siempre: no hay canal en vivo de series, dolor
 * ni montos.
 */
export function InicioEnVivo({ userId, isLiveMode, isOnline, navegar, onEscribirle, ahoraFijo }: InicioEnVivoProps) {
  const sync = useStudioLocalFirst();
  const resincronizar = sync?.resincronizar;
  const sincronizando = sync?.sincronizando ?? false;
  const errorSync = Boolean(sync?.error);
  const { finanzas } = usePermisosStudio();

  const bloqueVivo = useInicioStudioSync((s) => (userId && s.userId === userId ? s.entrenandoAhora : null));
  const bloqueActividad = useInicioStudioSync((s) => (userId && s.userId === userId ? s.actividad : null));
  const descartados = useDescartesActividad(userId);

  const activo = isLiveMode && isOnline && Boolean(resincronizar);
  const ahoraMs = useMinutoEnVivo(activo ? resincronizar : null, ahoraFijo);

  // Si un viaje terminó bien y el bloque no vino, no se espera más: se ofrece reintentar.
  const [terminoUnViaje, setTerminoUnViaje] = React.useState(false);
  const veniaSincronizando = React.useRef(false);
  React.useEffect(() => {
    if (veniaSincronizando.current && !sincronizando) setTerminoUnViaje(true);
    veniaSincronizando.current = sincronizando;
  }, [sincronizando]);

  const [errorDescarte, setErrorDescarte] = React.useState(false);

  const vivo = React.useMemo(() => (bloqueVivo ? leerEntrenandoAhora(bloqueVivo) : null), [bloqueVivo]);
  const avisos = React.useMemo(
    () => (bloqueActividad ? avisosVisibles(leerActividad(bloqueActividad), { finanzas, descartados }) : null),
    [bloqueActividad, finanzas, descartados],
  );

  if (!isLiveMode) return null;

  const reintentar = () => {
    void resincronizar?.();
  };

  const descartar = (aviso: AvisoActividad) => {
    setErrorDescarte(false);
    // Sale de la vista en el acto; si la base no lo guarda, vuelve.
    marcarDescarteActividad(userId, aviso.id);
    servicio()
      .then(async (s) => {
        await s.descartarAvisoActividad(aviso);
        void s.quitarAvisoDeLaCopiaLocal(userId, aviso.id);
      })
      .catch(() => {
        desmarcarDescarteActividad(userId, aviso.id);
        setErrorDescarte(true);
      });
  };

  const sinDato = (bloque: unknown) => bloque === null && !errorSync && !terminoUnViaje;

  return (
    <div className="s-envivo" data-testid="inicio-en-vivo">
      <div className="s-envivo__col">
        <EntrenandoAhora
          sesiones={vivo ? vivo.sesiones : null}
          total={vivo ? vivo.total : 0}
          ahoraMs={ahoraMs}
          cargando={sinDato(bloqueVivo)}
          error={errorSync}
          reintentando={sincronizando}
          onReintentar={reintentar}
          onVerFicha={abrirFichaEnUrl}
          onEscribirle={onEscribirle}
          leerSeries={leerSeries}
        />
      </div>
      <div className="s-envivo__col">
        <ActividadInicio
          avisos={avisos}
          ahoraMs={ahoraMs}
          finanzas={finanzas}
          cargando={sinDato(bloqueActividad)}
          error={errorSync}
          reintentando={sincronizando}
          onReintentar={reintentar}
          onDescartar={descartar}
          errorDescarte={errorDescarte}
          onCerrarErrorDescarte={() => setErrorDescarte(false)}
          onVerFicha={abrirFichaEnUrl}
          onIrACobros={() => navegar("/studio/cobros")}
        />
      </div>
    </div>
  );
}
