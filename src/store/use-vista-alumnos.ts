import type { SupabaseClient } from "@supabase/supabase-js";
import { create } from "zustand";
import { crearCacheFresca } from "@/lib/frescura";
import { volcandoDatasetStudio } from "@/lib/studio-hidratacion";
import { olvidarFichasComercialesLeidas, useCoachStudioStore } from "@/store/use-coach-studio";
import { useCobrosStore } from "@/store/use-cobros-store";
import {
  fetchConteoAlumnos,
  fetchVistaAlumnos,
  filtroRpc,
  type AlumnoVista,
  type ConteoDirectorio,
  type CursorVistaAlumnos,
  type FiltroDirectorio,
  type SemillaDirectorio,
} from "@/services/vista-alumnos-service";
import type { Database } from "@/types/database.types";
import { mensajeDeError } from "@/lib/mensaje-error";

// GOZS-1445 (T-21a): caché de navegación del directorio de Alumnos. Por usuario y filtro guarda las
// páginas ya vistas y los contadores; al volver antes de que venza la frescura no se pide de nuevo.
// Vive en la memoria de la pestaña (sin persistir), igual que el resto de los stores de Studio.

export const VISTA_ALUMNOS_FRESCURA_MS = 30_000;

export interface ListaVistaAlumnos {
  filas: AlumnoVista[];
  siguiente: CursorVistaAlumnos | null;
  /** Primera página (o recarga) en curso. */
  cargando: boolean;
  /** Página siguiente en curso (scroll). */
  cargandoMas: boolean;
  error: string | null;
}

/** Clave por usuario y filtro; la búsqueda no distingue mayúsculas. */
export const claveVistaAlumnos = (userId: string | null, filtro: FiltroDirectorio) => {
  if (!userId) return null;
  const f = filtroRpc(filtro);
  if (typeof f.q === "string") f.q = f.q.toLowerCase();
  return `${userId}|${JSON.stringify(f)}`;
};

/**
 * GOZS-1672: clave de los contadores: usuario y filtro sin la cuota, porque ninguno depende del chip
 * elegido. El prefijo la separa de la clave de la lista sin chip en `lecturas`. Sin usuario da una
 * clave que nunca se guarda.
 */
export const claveConteoAlumnos = (userId: string | null, filtro: FiltroDirectorio) =>
  `n|${claveVistaAlumnos(userId, { ...filtro, cuota: null })}`;

const lecturas = crearCacheFresca<true>(VISTA_ALUMNOS_FRESCURA_MS);
/** Semillas del layout ya consumidas en esta carga del documento (una por objeto). */
const semillasUsadas = new WeakSet<SemillaDirectorio>();
/** `version` del store cuando llegó cada semilla: una invalidación posterior la deja vieja. */
const versionAlLlegar = new WeakMap<SemillaDirectorio, number>();
const semillaVieja = (semilla: SemillaDirectorio) =>
  useVistaAlumnos.getState().version > (versionAlLlegar.get(semilla) ?? 0);
/**
 * GOZS-1568: claves cuya entrada salió de una semilla y todavía no la reemplazó una lectura propia.
 * El snapshot local siembra primero; el `sync_studio` del arranque trae una semilla más nueva que debe
 * reemplazarla (si no, la lista vieja queda «fresca» hasta que vence la frescura).
 */
const sembradas = new Set<string>();
/** Conteos en curso por `version` y clave: los chips comparten el pedido; tras un cambio se pide otro. */
const conteosEnCurso = new Map<string, Promise<void>>();

type Cliente = SupabaseClient<Database>;

interface VistaAlumnosState {
  porClave: Record<string, ListaVistaAlumnos>;
  /** Contadores por `claveConteoAlumnos`: los comparten todos los chips de cuota. */
  conteos: Record<string, ConteoDirectorio>;
  /** Sube con cada alta, edición, baja o cobro: quien muestra la lista la vuelve a pedir. */
  version: number;
  /**
   * Primera página y contadores leídos en el servidor con el layout. Entran una sola vez por carga del
   * documento (el layout no se vuelve a ejecutar al navegar) y nunca pisan una entrada existente:
   * volver a Inicio no resiembra la foto vieja sobre páginas nuevas ni sobre una invalidación (R-06).
   */
  sembrar: (semilla: SemillaDirectorio) => void;
  /** Primera página y contadores; pide solo lo que no sigue fresco (cada uno por su lado). */
  cargar: (client: Cliente, userId: string | null, filtro: FiltroDirectorio) => Promise<void>;
  /** Página siguiente (scroll); se suma a las ya vistas. Sin cursor o con un pedido en curso, no pide. */
  cargarMas: (client: Cliente, userId: string | null, filtro: FiltroDirectorio) => Promise<void>;
}

const vacia: ListaVistaAlumnos = {
  filas: [],
  siguiente: null,
  cargando: false,
  cargandoMas: false,
  error: null,
};

/** Une páginas sin repetir filas (una fila editada entre pedidos llega con sus datos nuevos). */
function sumarFilas(previas: AlumnoVista[], nuevas: AlumnoVista[]): AlumnoVista[] {
  const ids = new Set(nuevas.map((f) => f.id));
  return [...previas.filter((f) => !ids.has(f.id)), ...nuevas];
}

const mensaje = (err: unknown) => mensajeDeError(err, "No pudimos leer los alumnos.", "coach.alumnos.leer");

export const useVistaAlumnos = create<VistaAlumnosState>((set, get) => {
  const actualizar = (clave: string, cambio: Partial<ListaVistaAlumnos>) =>
    set((s) => ({ porClave: { ...s.porClave, [clave]: { ...(s.porClave[clave] ?? vacia), ...cambio } } }));

  const guardarConteo = (clave: string, conteo: ConteoDirectorio) => {
    lecturas.guardar(clave, true);
    set((s) => ({ conteos: { ...s.conteos, [clave]: conteo } }));
  };

  const pedirConteo = (client: Cliente, clave: string, filtro: FiltroDirectorio): Promise<void> => {
    const { version } = get();
    const enCurso = version + clave;
    let pedido = conteosEnCurso.get(enCurso);
    if (!pedido) {
      pedido = fetchConteoAlumnos(client, { ...filtro, cuota: null })
        .then((conteo) => {
          // Un alta, una baja o un cobro durante el pedido lo deja viejo: no entra.
          if (get().version !== version) return;
          sembradas.delete(clave);
          guardarConteo(clave, conteo);
        })
        .finally(() => conteosEnCurso.delete(enCurso));
      conteosEnCurso.set(enCurso, pedido);
    }
    return pedido;
  };

  return {
    porClave: {},
    conteos: {},
    version: 0,

    sembrar: (semilla) => {
      if (semillasUsadas.has(semilla)) return;
      semillasUsadas.add(semilla);
      const clave = claveVistaAlumnos(semilla.userId, semilla.filtro);
      if (!clave) return;
      // Una lectura propia (o una página más) gana sobre cualquier semilla; otra semilla, no (R-06).
      const existente = get().porClave[clave];
      if (existente && (!sembradas.has(clave) || existente.cargando || existente.cargandoMas)) return;
      // Una invalidación posterior a la llegada de la semilla gana: con un cobro o un alta antes de
      // entrar a Inicio, la foto no entra (ni como fresca ni para mostrarse) y se piden lista y
      // contadores de nuevo.
      if (semillaVieja(semilla)) return;
      vigilarCambiosDeAlumnos();
      lecturas.guardar(clave, true);
      sembradas.add(clave);
      actualizar(clave, {
        filas: semilla.pagina.filas,
        siguiente: semilla.pagina.siguiente,
        cargando: false,
        error: null,
      });
      // Los contadores pueden venir de una lectura propia hecha con otro chip: esa también gana.
      const claveConteo = claveConteoAlumnos(semilla.userId, semilla.filtro);
      if (get().conteos[claveConteo] && !sembradas.has(claveConteo)) return;
      sembradas.add(claveConteo);
      guardarConteo(claveConteo, semilla.conteo);
    },

    cargar: async (client, userId, filtro) => {
      const clave = claveVistaAlumnos(userId, filtro);
      if (!clave) return;
      const claveConteo = claveConteoAlumnos(userId, filtro);
      vigilarCambiosDeAlumnos();
      const actual = get().porClave[clave];
      const faltaLista = !actual?.cargando && (!actual || Boolean(actual.error) || !lecturas.faltaParaVencer(clave));
      const faltaConteo = !get().conteos[claveConteo] || !lecturas.faltaParaVencer(claveConteo);
      if (faltaLista) actualizar(clave, { cargando: true, error: null });
      try {
        const [pagina] = await Promise.all([
          faltaLista ? fetchVistaAlumnos(client, { filtro }) : null,
          faltaConteo ? pedirConteo(client, claveConteo, filtro) : null,
        ]);
        if (!pagina) return;
        lecturas.guardar(clave, true);
        sembradas.delete(clave);
        actualizar(clave, { filas: pagina.filas, siguiente: pagina.siguiente, cargando: false });
      } catch (err) {
        // Si solo falló el conteo, la lista en curso sigue su camino.
        actualizar(clave, { ...(faltaLista && { cargando: false }), error: mensaje(err) });
      }
    },

    cargarMas: async (client, userId, filtro) => {
      const clave = claveVistaAlumnos(userId, filtro);
      if (!clave) return;
      const actual = get().porClave[clave];
      if (!actual?.siguiente || actual.cargando || actual.cargandoMas) return;
      actualizar(clave, { cargandoMas: true, error: null });
      try {
        const pagina = await fetchVistaAlumnos(client, { filtro, cursor: actual.siguiente });
        const previas = get().porClave[clave]?.filas ?? [];
        sembradas.delete(clave);
        actualizar(clave, { filas: sumarFilas(previas, pagina.filas), siguiente: pagina.siguiente, cargandoMas: false });
      } catch (err) {
        actualizar(clave, { cargandoMas: false, error: mensaje(err) });
      }
    },
  };
});

/**
 * true si la semilla ya entró (o se descartó) en esta carga del documento, o si hubo una invalidación
 * después de leerla: no se vuelve a mostrar.
 */
export const semillaConsumida = (semilla: SemillaDirectorio): boolean =>
  semillasUsadas.has(semilla) || semillaVieja(semilla);

/**
 * La llama el layout de Studio apenas llegan sus datos (en cualquier sección): engancha la vigilancia
 * de altas, bajas y cobros y anota la versión con la que llegó la semilla. Así un pago registrado en
 * Cobros antes de visitar Inicio, o después de un `router.refresh()`, deja vieja la semilla correcta.
 */
export function recibirSemillaDirectorio(semilla: SemillaDirectorio | null | undefined): void {
  vigilarCambiosDeAlumnos();
  if (semilla && !versionAlLlegar.has(semilla)) versionAlLlegar.set(semilla, useVistaAlumnos.getState().version);
}

/** Da por viejas las listas guardadas: se siguen mostrando mientras llega la nueva lectura. */
export function invalidarVistaAlumnos(): void {
  lecturas.vaciar();
  olvidarFichasComercialesLeidas();
  useVistaAlumnos.setState((s) => ({ version: s.version + 1 }));
}

let vigilando = false;
/**
 * Un alta, una baja, una edición, un plan, una actividad o un cobro cambian la lista o los
 * contadores: desde ese momento lo guardado deja de contar como fresco. El volcado del dataset del
 * layout no cuenta (es una foto, no un cambio). Se engancha una sola vez por pestaña.
 */
export function vigilarCambiosDeAlumnos(): void {
  if (vigilando) return;
  vigilando = true;
  useCoachStudioStore.subscribe((s, previo) => {
    if (volcandoDatasetStudio()) return;
    if (
      s.alumnos !== previo.alumnos ||
      s.planes !== previo.planes ||
      s.contrataciones !== previo.contrataciones ||
      s.alumnoActividades !== previo.alumnoActividades ||
      s.estadosAlumno !== previo.estadosAlumno
    ) {
      invalidarVistaAlumnos();
    }
  });
  useCobrosStore.subscribe((s, previo) => {
    if (s.cobros !== previo.cobros && !volcandoDatasetStudio()) invalidarVistaAlumnos();
  });
}
