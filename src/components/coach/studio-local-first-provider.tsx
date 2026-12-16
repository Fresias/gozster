"use client";

/**
 * ADR-007 T06 (GOZS-1544): Proveedor Local-First de Coach Studio.
 *
 * 1. Lee `userId` sincrónicamente desde `leerUsuarioIdDesdeCookieSupabase()` (0 RTT).
 * 2. Hidrata snapshot local desde `gozs-studio-snapshot-v1` (Cache API aislada por `userId`)
 *    → pinta UI útil en `< 80 ms` (0 spinners) y alimenta `DatosStudioContext` + stores.
 * 3. Dispara 1 sola RPC `sync_studio(versionesGuardadas)` en background al montar y al volver el
 *    foco (`useAlVolverFocoVentana` de `use-volver-foco.ts`).
 * 4. Coordina `versiones.catalogo` con la carga del catálogo para evitar un request separado de
 *    versión cuando la copia local coincide. ADR-007 T07: esa carga va en idle (`programarCatalogoEnIdle`)
 *    o al abrir Rutinas/Ejercicios/selectores, nunca en el arranque.
 * 5. Ante `SIGNED_OUT` o cambio de cuenta, purga `gozs-studio-snapshot-v1`, descarta respuestas en
 *    vuelo por generación monotónica y reinicia los stores para garantizar 0 fugas (R-01).
 */

import * as React from "react";
import {
  construirDatosStudioDesdeSnapshot,
  DatosStudioContext,
  type ContextoDatosStudioLocalFirst,
  type DatosStudio,
} from "@/components/coach/studio-datos";
import { useAlVolverFocoVentana } from "@/components/coach/use-volver-foco";
import { vigilarSesionCatalogo } from "@/lib/catalogo-ejercicios-cache";
import { olvidarIdentidadAlumno, publicarIdentidadValidada } from "@/lib/identidad-alumno";
import { leerUsuarioIdDesdeCookieSupabase } from "@/lib/session-scope";
import {
  programarCatalogoEnIdle,
  hidratarStudioUnaVez,
  resetearHidratacionStudio,
} from "@/lib/studio-hidratacion";
import {
  guardarSnapshotStudio,
  obtenerGeneracionSnapshotStudio,
  olvidarPrecargaSnapshotStudio,
  precargarSnapshotStudio,
  purgarSnapshotStudio,
  snapshotPrecargado,
  suscribirInvalidacionSnapshotStudio,
  VERSION_ESQUEMA_STUDIO,
  vigilarSesionSnapshotStudio,
  type ContadoresDirectorioSnapshot,
  type StudioSnapshotGuardado,
  type VersionesStudio,
} from "@/lib/studio-snapshot-cache";
import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useCobrosStore } from "@/store/use-cobros-store";
import { recibirSemillaDirectorio } from "@/store/use-vista-alumnos";
import {
  CLAVES_BLOQUES_INICIO,
  olvidarBloquesInicio,
  publicarBloquesInicio,
  type BloquesInicioStudio,
} from "@/store/use-inicio-studio-sync";
import type { Json } from "@/types/database.types";
import { abrirArranqueStudio, armarArranqueStudio } from "@/lib/arranque-studio";

export interface SyncStudioRespuesta {
  sin_cambios: boolean;
  versiones: VersionesStudio;
  bloques: Partial<{
    perfil: StudioSnapshotGuardado["perfil"];
    staff: unknown[];
    planes_membresia: unknown[];
    contadores: Partial<ContadoresDirectorioSnapshot>;
    directorio_p1: { filas: unknown[]; siguiente: unknown | null };
  }> &
    BloquesInicioStudio;
}

/**
 * GOZS-1560 (OPT-02): las versiones guardadas más las claves de los bloques del Inicio (null si
 * todavía no hay copia). Por presencia de clave, `sync_studio` los evalúa en el mismo viaje.
 */
export function versionesParaSync(base: StudioSnapshotGuardado | null): Record<string, string | null> {
  const versiones: Record<string, string | null> = { ...(base?.versiones ?? {}) };
  for (const clave of CLAVES_BLOQUES_INICIO) {
    const guardada = base?.inicio?.[clave] !== undefined ? base.versiones?.[clave] : undefined;
    versiones[clave] = guardada ?? null;
  }
  return versiones;
}

/** Bloque que llegó: reemplaza. Bloque ausente (sin cambios, con error o no pedido): queda lo anterior. */
function bloquesInicioDe(
  previo: StudioSnapshotGuardado | null,
  b: SyncStudioRespuesta["bloques"],
): BloquesInicioStudio {
  const inicio: Record<string, unknown> = { ...(previo?.inicio ?? {}) };
  for (const clave of CLAVES_BLOQUES_INICIO) {
    if (b[clave] !== undefined) inicio[clave] = b[clave];
  }
  return inicio as BloquesInicioStudio;
}

export interface EstadoStudioLocalFirst {
  listo: boolean;
  sincronizando: boolean;
  error: string | null;
  snapshot: StudioSnapshotGuardado | null;
  resincronizar: () => Promise<void>;
}

const ContextoStudioLocalFirst = React.createContext<EstadoStudioLocalFirst | null>(null);

// GOZS-1554 (T06b): la lectura de `gozs-studio-snapshot-v1` arranca al evaluarse este chunk, antes
// de hidratar. Al montar, el proveedor la encuentra resuelta y pinta el directorio antes del primer
// cuadro, sin pasar por el esqueleto. En el servidor no hay cookie ni Cache API: no hace nada.
void precargarSnapshotStudio(leerUsuarioIdDesdeCookieSupabase());

export function fusionarSyncEnSnapshot(
  previo: StudioSnapshotGuardado | null,
  userId: string,
  resp: SyncStudioRespuesta,
): StudioSnapshotGuardado {
  const b = resp.bloques ?? {};
  const versiones = { ...(previo?.versiones ?? {}), ...(resp.versiones ?? {}) };
  return {
    esquema: VERSION_ESQUEMA_STUDIO,
    userId,
    guardadoEn: Date.now(),
    versiones,
    perfil: b.perfil ?? previo?.perfil ?? {
      user_id: userId,
      rol: "ENTRENADOR",
      nombre_completo: "",
      acceso_financiero: false,
    },
    staff: b.staff ?? previo?.staff ?? [],
    planes_membresia: b.planes_membresia ?? previo?.planes_membresia ?? [],
    contadores: b.contadores ?? previo?.contadores ?? {},
    directorio_p1: b.directorio_p1 ?? previo?.directorio_p1 ?? { filas: [], siguiente: null },
    inicio: bloquesInicioDe(previo, b),
  };
}

function limpiarMemoriaStudioPorCambioCuenta(): void {
  olvidarIdentidadAlumno();
  olvidarBloquesInicio();
  resetearHidratacionStudio();
  useCoachStudioStore.setState(useCoachStudioStore.getInitialState(), true);
  useCobrosStore.setState({
    cobros: [],
    planes: [],
    pagosHistorial: [],
    comprobanteActivo: null,
    error: null,
    aviso: null,
  });
}

function aplicarDatosAStudio(datos: DatosStudio): void {
  const userId = datos.userId;
  if (userId) {
    void obtenerSupabase().then((supabase) => {
      publicarIdentidadValidada(supabase, userId);
      vigilarSesionCatalogo(supabase, userId);
    });
  }
  hidratarStudioUnaVez(datos.dataset);
  recibirSemillaDirectorio(datos.semillaDirectorio);
}

interface PromesaDiferida<T> {
  promesa: Promise<T>;
  resolver: (valor: T) => void;
  resuelta: boolean;
}

function crearPromesaDiferida<T>(): PromesaDiferida<T> {
  let resolver!: (valor: T) => void;
  const defer: PromesaDiferida<T> = {
    promesa: null as unknown as Promise<T>,
    resolver: () => {},
    resuelta: false,
  };
  defer.promesa = new Promise<T>((res) => {
    resolver = (valor: T) => {
      if (defer.resuelta) return;
      defer.resuelta = true;
      res(valor);
    };
  });
  defer.resolver = resolver;
  return defer;
}

export function StudioLocalFirstProvider({
  onAplicarSnapshot,
  cooldownFocoMs,
  children,
}: {
  onAplicarSnapshot?: (snapshot: StudioSnapshotGuardado) => void;
  cooldownFocoMs?: number;
  children: React.ReactNode;
}) {
  const [snapshot, setSnapshot] = React.useState<StudioSnapshotGuardado | null>(null);
  const [datos, setDatos] = React.useState<DatosStudio | null>(null);
  const [listo, setListo] = React.useState(false);
  const [sincronizando, setSincronizando] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [epoca, setEpoca] = React.useState(0);
  // ADR-007 T07 (GOZS-1545): mientras corre el primer `sync_studio`, las lecturas secundarias esperan
  // (`despuesDelArranqueStudio`). Se arma en el primer render, antes de los efectos de las secciones.
  React.useState(armarArranqueStudio);
  // false mientras no se sabe si hay snapshot local: las secciones no muestran el esqueleto todavía.
  const [lecturaLocalResuelta, setLecturaLocalResuelta] = React.useState(false);

  const snapshotRef = React.useRef<StudioSnapshotGuardado | null>(null);
  snapshotRef.current = snapshot;
  const onAplicarRef = React.useRef(onAplicarSnapshot);
  onAplicarRef.current = onAplicarSnapshot;
  const diferidaRef = React.useRef<PromesaDiferida<DatosStudio> | null>(null);
  if (diferidaRef.current === null) {
    diferidaRef.current = crearPromesaDiferida<DatosStudio>();
  }

  const entregarDatos = React.useCallback((siguienteDatos: DatosStudio) => {
    aplicarDatosAStudio(siguienteDatos);
    setDatos(siguienteDatos);
    diferidaRef.current?.resolver(siguienteDatos);
  }, []);

  const aplicarSnapshot = React.useCallback(
    (siguiente: StudioSnapshotGuardado) => {
      snapshotRef.current = siguiente;
      setSnapshot(siguiente);
      // GOZS-1560: antes que los datos, así el Inicio monta ya con sus bloques (sin esqueletos).
      publicarBloquesInicio({
        userId: siguiente.userId,
        rol: siguiente.perfil?.rol ?? null,
        tambienEntrena:
          typeof siguiente.perfil?.tambien_entrena === "boolean" ? siguiente.perfil.tambien_entrena : null,
        bloques: siguiente.inicio,
      });
      const datosConstruidos = construirDatosStudioDesdeSnapshot(siguiente);
      entregarDatos(datosConstruidos);
      onAplicarRef.current?.(siguiente);
    },
    [entregarDatos],
  );

  const ejecutarSync = React.useCallback(
    async (userId: string, base: StudioSnapshotGuardado | null) => {
      const gen = obtenerGeneracionSnapshotStudio();
      setSincronizando(true);
      setError(null);
      try {
        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        const { data, error: rpcError } = await supabase.rpc("sync_studio", {
          p_versiones: versionesParaSync(base) as unknown as Json,
        });
        if (gen !== obtenerGeneracionSnapshotStudio()) {
          return;
        }
        if (rpcError || !data) {
          const msg = rpcError?.message ?? "No se pudo sincronizar Studio";
          setError(msg);
          if (!base) {
            entregarDatos(
              construirDatosStudioDesdeSnapshot(null, {
                userId,
                errorMensaje: "No se pudieron cargar los alumnos.",
              }),
            );
          }
          setListo(true);
          return;
        }
        const resp = data as unknown as SyncStudioRespuesta;
        const versionCatalogoPrev = base?.versiones?.catalogo ?? null;
        const versionCatalogoNueva = resp.versiones?.catalogo ?? versionCatalogoPrev;

        if (!resp.sin_cambios || !base) {
          const siguiente = fusionarSyncEnSnapshot(base, userId, resp);
          if (gen !== obtenerGeneracionSnapshotStudio()) {
            return;
          }
          aplicarSnapshot(siguiente);
          await guardarSnapshotStudio(siguiente, gen);
        } else if (versionCatalogoNueva) {
          // Sin cambios en bloques de Studio: si el catálogo local sigue en la misma versión,
          // `cargarCatalogoEjercicios` evita cualquier request extra de versión.
          const cambioCatalogo =
            versionCatalogoPrev !== null && versionCatalogoPrev !== versionCatalogoNueva;
          // ADR-007 T07: fuera del arranque; en idle (o antes, si se abre una sección que lo usa).
          programarCatalogoEnIdle({
            userId,
            forzar: cambioCatalogo,
            versionConocida: versionCatalogoNueva,
          });
        }
        setListo(true);
      } catch (e) {
        if (gen !== obtenerGeneracionSnapshotStudio()) {
          return;
        }
        const msg = e instanceof Error ? e.message : "Error de red al sincronizar Studio";
        setError(msg);
        if (!base) {
          entregarDatos(
            construirDatosStudioDesdeSnapshot(null, {
              userId,
              errorMensaje: "No se pudieron cargar los alumnos: error de conexión.",
            }),
          );
        }
        setListo(true);
      } finally {
        setSincronizando(false);
        abrirArranqueStudio();
      }
    },
    [aplicarSnapshot, entregarDatos],
  );

  // GOZS-1554: si la precarga ya resolvió, el snapshot se aplica al terminar de hidratar y antes de
  // pintar (el re-render de un layout effect es síncrono). El servidor y la hidratación ven el mismo
  // marcador neutro, así que no hay desajuste de hidratación.
  React.useLayoutEffect(() => {
    const userId = leerUsuarioIdDesdeCookieSupabase();
    const precargado = snapshotPrecargado(userId);
    if (precargado === undefined) return;
    // Primero los datos y después la marca: ningún render intermedio puede ver "resuelta sin datos".
    if (precargado) {
      aplicarSnapshot(precargado);
      setListo(true);
    }
    setLecturaLocalResuelta(true);
    // Solo al montar: los cambios de cuenta los atiende el efecto de arranque.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  React.useEffect(() => {
    let cancelado = false;
    // Cada arranque (montaje o cambio de cuenta) tiene su número: una lectura local tardía de
    // la cuenta anterior no puede aplicarse sobre la nueva.
    let corrida = 0;

    const arrancar = (userId: string | null) => {
      const miCorrida = ++corrida;
      void obtenerSupabase().then((supabase) => vigilarSesionCatalogo(supabase, userId));

      const usuarioEnStore = useCoachStudioStore.getState().currentUserId;
      if (usuarioEnStore && usuarioEnStore !== userId) {
        limpiarMemoriaStudioPorCambioCuenta();
      }

      if (!userId) {
        void purgarSnapshotStudio();
        limpiarMemoriaStudioPorCambioCuenta();
        entregarDatos(construirDatosStudioDesdeSnapshot(null, { userId: null }));
        abrirArranqueStudio();
        setLecturaLocalResuelta(true);
        setListo(true);
        return;
      }

      // Publica identidad de la cookie antes de que efectos de secciones (ej. Agenda) consulten Auth.
      void obtenerSupabase().then((supabase) => publicarIdentidadValidada(supabase, userId));

      void (async () => {
        // La misma lectura que arrancó al evaluarse el módulo (o una nueva tras un cambio de cuenta).
        const local = await precargarSnapshotStudio(userId);
        olvidarPrecargaSnapshotStudio();
        if (cancelado || miCorrida !== corrida) return;
        // Si el layout effect ya lo aplicó, no se vuelve a hidratar el mismo snapshot.
        if (local && snapshotRef.current !== local) {
          aplicarSnapshot(local);
          setListo(true);
        }
        setLecturaLocalResuelta(true);
        await ejecutarSync(userId, local);
      })();
    };

    const desuscribirInvalidacion = suscribirInvalidacionSnapshotStudio((motivo, nuevoUserId) => {
      if (cancelado) return;
      corrida += 1;
      // La promesa publicada ya pudo resolverse con los datos de la cuenta anterior: los
      // consumidores no suspensivos (Agenda) reciben una nueva, pendiente hasta la cuenta vigente.
      diferidaRef.current = crearPromesaDiferida<DatosStudio>();
      setEpoca((e) => e + 1);
      snapshotRef.current = null;
      setSnapshot(null);
      setDatos(null);
      setListo(false);
      setLecturaLocalResuelta(false);
      limpiarMemoriaStudioPorCambioCuenta();
      if (motivo === "USER_CHANGE") {
        arrancar(nuevoUserId ?? leerUsuarioIdDesdeCookieSupabase());
      }
    });

    void obtenerSupabase().then((supabase) => vigilarSesionSnapshotStudio(supabase));
    arrancar(leerUsuarioIdDesdeCookieSupabase());

    return () => {
      cancelado = true;
      desuscribirInvalidacion();
      abrirArranqueStudio();
    };
  }, [aplicarSnapshot, ejecutarSync, entregarDatos]);

  const resincronizar = React.useCallback(async () => {
    const userId = leerUsuarioIdDesdeCookieSupabase();
    if (!userId) return;
    await ejecutarSync(userId, snapshotRef.current);
  }, [ejecutarSync]);

  // ADR-007 T06: revalidación SWR en background al volver el foco a la pestaña.
  useAlVolverFocoVentana(
    () => {
      void resincronizar();
    },
    { activo: listo, cooldownMs: cooldownFocoMs },
  );

  const value = React.useMemo<EstadoStudioLocalFirst>(
    () => ({ listo, sincronizando, error, snapshot, resincronizar }),
    [listo, sincronizando, error, snapshot, resincronizar],
  );

  const contextoDatos = React.useMemo<ContextoDatosStudioLocalFirst>(
    () => ({
      __localFirst: true,
      datos,
      promesa: datos ? null : (diferidaRef.current?.promesa ?? null),
      lecturaLocalResuelta,
    }),
    // `epoca` cambia al recrear la diferida tras un cambio de cuenta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [datos, epoca, lecturaLocalResuelta],
  );

  return (
    <ContextoStudioLocalFirst.Provider value={value}>
      <DatosStudioContext.Provider value={contextoDatos}>
        {children}
      </DatosStudioContext.Provider>
    </ContextoStudioLocalFirst.Provider>
  );
}

export function useStudioLocalFirst(): EstadoStudioLocalFirst | null {
  return React.useContext(ContextoStudioLocalFirst);
}
