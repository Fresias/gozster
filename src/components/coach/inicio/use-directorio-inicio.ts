import * as React from "react";
import type { KpisNegocio } from "@/lib/kpis-negocio";
import { obtenerClienteNavegador } from "@/lib/supabase/perezoso";
import { adelantarFichaAlumno } from "@/lib/intencion-studio";
import { esAlumnoNuevo } from "@/lib/alumno-nuevo";
import { esAlumno } from "@/lib/es-alumno";
import { estaDeBaja } from "@/lib/baja-alumno";
import {
  type FiltroDirectorio,
  FILTRO_INICIAL_DIRECTORIO,
  type SemillaDirectorio,
} from "@/services/vista-alumnos-service";
import { claveVistaAlumnos, useVistaAlumnos, claveConteoAlumnos, semillaConsumida } from "@/store/use-vista-alumnos";
import type { Perfil, PlanEntrenamiento } from "@/types/database.types";
import { filasPorVencer, cuentaPorVencer } from "@/lib/gestion-alumnos";
import { FILAS_INICIO, type FiltroCuotaInicio } from "./filtro-cuota";

interface EntradaDirectorioInicio {
  filterQuery: string;
  paymentFilter: FiltroCuotaInicio;
  sinEntrenarFilter: boolean;
  userId: string | null;
  activeUserId: string | null;
  isLiveInicio: boolean;
  semillaDirectorio: SemillaDirectorio | null;
  alumnos: Perfil[];
  alumnosActivosFiltrados: Perfil[];
  planActivoDe: (alumno: Perfil) => PlanEntrenamiento | { id: string; nombre: string; } | null;
  kpis: KpisNegocio | null;
  alumnoNuevoId: string | null;
  puedeVerFinanzasDe: (_alumno: Perfil) => boolean;
  esCuotaAlDia: (alumno: Perfil) => boolean;
  esCuotaPorVencer: (alumno: Perfil) => boolean;
  esCuotaVencida: (alumno: Perfil) => boolean;
}

/** Directorio de Inicio: páginas de la base, contadores y listas para revisar. */
export function useDirectorioInicio({
  filterQuery,
  paymentFilter,
  sinEntrenarFilter,
  userId,
  activeUserId,
  isLiveInicio,
  semillaDirectorio,
  alumnos,
  alumnosActivosFiltrados,
  planActivoDe,
  kpis,
  alumnoNuevoId,
  puedeVerFinanzasDe,
  esCuotaAlDia,
  esCuotaPorVencer,
  esCuotaVencida,
}: EntradaDirectorioInicio) {
  "use no memo"; // Igual que Inicio antes de partirlo: sin React Compiler.
  // Las bajas se ven en Alumnos: Inicio muestra solo a los activos.
  // GOZS-1445 (T-21a): en modo real, lista, chips y pestañas salen de la base (`vista_alumnos` y
  // `contar_alumnos`) y el cliente no filtra lo cargado. La primera página llega del servidor
  // (semilla); las siguientes, al hacer scroll. Cada filtro tiene su propia entrada en el store.
  const [busquedaDirectorio, setBusquedaDirectorio] = React.useState(filterQuery);
  React.useEffect(() => {
    // Se espera a que el usuario deje de tipear: un pedido por búsqueda, no por tecla.
    const t = setTimeout(() => setBusquedaDirectorio(filterQuery), 250);
    return () => clearTimeout(t);
  }, [filterQuery]);
  const filtroDirectorio = React.useMemo<FiltroDirectorio>(
    () => ({
      pestana: "activos",
      q: busquedaDirectorio,
      cuota:
        paymentFilter === "ACTIVA" ? "al_dia" : paymentFilter === "PENDIENTE" ? "pendiente" : paymentFilter === "VENCIDA" ? "debe" : paymentFilter === "NUEVOS" ? "nuevos" : null,
      sin_entrenar: sinEntrenarFilter,
    }),
    [busquedaDirectorio, paymentFilter, sinEntrenarFilter],
  );
  const usuarioDirectorio = userId ?? activeUserId;
  const directorioEnBase = isLiveInicio && Boolean(usuarioDirectorio);
  const claveDirectorio = claveVistaAlumnos(usuarioDirectorio, filtroDirectorio);
  const listaGuardada = useVistaAlumnos((s) => (claveDirectorio ? s.porClave[claveDirectorio] : undefined));
  const conteoGuardado = useVistaAlumnos((s) => s.conteos[claveConteoAlumnos(usuarioDirectorio, filtroDirectorio)]);
  const versionDirectorio = useVistaAlumnos((s) => s.version);
  // Solo para el primer pintado, antes de que el efecto la siembre; ya consumida, manda el store.
  const semillaVigente =
    semillaDirectorio && !semillaConsumida(semillaDirectorio) && semillaDirectorio.userId === usuarioDirectorio &&
    claveVistaAlumnos(semillaDirectorio.userId, semillaDirectorio.filtro) === claveDirectorio
      ? semillaDirectorio
      : null;
  // La semilla entra al store antes de los efectos: la primera lectura del navegador la encuentra fresca.
  // El store la consume una sola vez por carga del documento y no pisa una entrada existente (R-06).
  React.useLayoutEffect(() => {
    if (semillaDirectorio) useVistaAlumnos.getState().sembrar(semillaDirectorio);
  }, [semillaDirectorio]);
  React.useEffect(() => {
    if (!directorioEnBase) return;
    void obtenerClienteNavegador().then((cliente) =>
      useVistaAlumnos.getState().cargar(cliente, usuarioDirectorio, filtroDirectorio),
    );
    // La clave resume el filtro; `version` sube con altas, bajas, ediciones y cobros.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directorioEnBase, claveDirectorio, versionDirectorio]);
  const reintentarDirectorio = () => {
    void obtenerClienteNavegador().then((cliente) =>
      useVistaAlumnos.getState().cargar(cliente, usuarioDirectorio, filtroDirectorio),
    );
  };
  const cargarMasDirectorio = React.useCallback(() => {
    if (!directorioEnBase) return;
    void obtenerClienteNavegador().then((cliente) =>
      useVistaAlumnos.getState().cargarMas(cliente, usuarioDirectorio, filtroDirectorio),
    );
  }, [directorioEnBase, usuarioDirectorio, filtroDirectorio]);

  const listaDirectorio = listaGuardada ?? (semillaVigente
    ? { filas: semillaVigente.pagina.filas, siguiente: semillaVigente.pagina.siguiente, cargando: false, cargandoMas: false, error: null }
    : null);
  // Lo que el entrenador cambió en esta sesión (store) se ve en la fila aunque la página sea anterior.
  const alumnoPorId = React.useMemo(() => new Map(alumnos.map((a) => [a.id, a])), [alumnos]);
  const filasBase = listaDirectorio?.filas ?? [];
  const filteredAlumnos: Perfil[] = directorioEnBase
    ? (paymentFilter === "PENDIENTE" ? filasPorVencer(filasBase) : filasBase).map((f) => alumnoPorId.get(f.id) ?? (f as Perfil))
    : alumnosActivosFiltrados;
  // Inicio cuenta a todos los alumnos, no a los 50 de la primera página: los totales salen de los contadores
  // y los ids que ya trae `sync_studio`; las listas se completan cuando el coach lo pide (ADR-007).
  const claveInicial = claveVistaAlumnos(usuarioDirectorio, FILTRO_INICIAL_DIRECTORIO);
  const listaInicialGuardada = useVistaAlumnos((s) => (claveInicial ? s.porClave[claveInicial] : undefined));
  const conteoInicialGuardado = useVistaAlumnos((s) => s.conteos[claveConteoAlumnos(usuarioDirectorio, FILTRO_INICIAL_DIRECTORIO)]);
  const listaInicial = directorioEnBase ? listaInicialGuardada ?? semillaVigente?.pagina : undefined;
  const conteoInicial = conteoInicialGuardado ?? semillaVigente?.conteo;
  const faltanAlumnos = Boolean(listaInicial?.siguiente);
  const personas = React.useMemo<Perfil[]>(
    () => [...alumnos, ...(listaInicial?.filas ?? []).filter((f) => !alumnoPorId.has(f.id))],
    [alumnos, alumnoPorId, listaInicial?.filas],
  );
  const [revisandoTodos, setRevisandoTodos] = React.useState(false);
  const revisarTodos = async () => {
    setRevisandoTodos(true);
    try {
      const cliente = await obtenerClienteNavegador();
      const leer = useVistaAlumnos.getState;
      // Corta al llegar al final o si una página no avanza (error u otro pedido en curso).
      for (let previo: unknown; ; ) {
        const siguiente = leer().porClave[claveInicial!]?.siguiente;
        if (!siguiente || siguiente === previo) break;
        previo = siguiente;
        await leer().cargarMas(cliente, usuarioDirectorio, FILTRO_INICIAL_DIRECTORIO);
      }
    } finally {
      setRevisandoTodos(false);
    }
  };
  const alumnosSinPlan = personas.filter((a) => esAlumno(a) && a.estado_membresia === "ACTIVA" && !planActivoDe(a));
  const sinEntrenarInicio = personas.filter((a) => kpis?.sin_entrenar_7d_ids?.includes(a.id));
  const conteoDirectorio = directorioEnBase ? conteoGuardado ?? semillaVigente?.conteo ?? null : null;
  // GOZS-1665: al señalar una fila se piden juntas las filas cargadas (1 pedido por tabla, no por alumno).
  const adelantarFila = (id: string) => adelantarFichaAlumno(id, Date.now(), filteredAlumnos.map((a) => a.id));
  // El recién dado de alta va primero: en orden alfabético podría quedar fuera de las filas a la vista.
  const filasInicio = alumnoNuevoId
    ? [...filteredAlumnos.filter((a) => a.id === alumnoNuevoId), ...filteredAlumnos.filter((a) => a.id !== alumnoNuevoId)]
    : filteredAlumnos;
  // «Por vencer» se separa acá de las vencidas: si la página no alcanza para llenar la tabla, se pide la siguiente.
  const faltanFilas =
    directorioEnBase && paymentFilter === "PENDIENTE" && filteredAlumnos.length < FILAS_INICIO &&
    Boolean(listaDirectorio?.siguiente) && !listaDirectorio?.cargandoMas && !listaDirectorio?.error;
  React.useEffect(() => {
    if (faltanFilas) cargarMasDirectorio();
  }, [faltanFilas, cargarMasDirectorio]);
  const conteosChips: Record<FiltroCuotaInicio, number | undefined> = directorioEnBase
    ? {
        ALL: conteoDirectorio?.todos,
        ACTIVA: conteoDirectorio?.al_dia,
        PENDIENTE: cuentaPorVencer(conteoDirectorio),
        VENCIDA: conteoDirectorio?.debe,
        NUEVOS: conteoDirectorio?.nuevos,
      }
    : {
        ALL: alumnos.filter((a) => !estaDeBaja(a)).length,
        // Con v_estado_alumno o cobros reales, mismo predicado que KPI, Cuota y filtro (GOZS-694 + GOZS-1102).
        ACTIVA: alumnos.filter((a) => puedeVerFinanzasDe(a) && esCuotaAlDia(a)).length,
        PENDIENTE: alumnos.filter((a) => puedeVerFinanzasDe(a) && esCuotaPorVencer(a)).length,
        VENCIDA: alumnos.filter((a) => puedeVerFinanzasDe(a) && esCuotaVencida(a)).length,
        NUEVOS: alumnos.filter((a) => esAlumnoNuevo(a.created_at)).length,
      };
  const totalDirectorio = directorioEnBase ? conteosChips[paymentFilter] : filteredAlumnos.length;

  return {
    directorioEnBase,
    reintentarDirectorio,
    listaDirectorio,
    filteredAlumnos,
    listaInicial,
    conteoInicial,
    faltanAlumnos,
    personas,
    revisandoTodos,
    revisarTodos,
    alumnosSinPlan,
    sinEntrenarInicio,
    adelantarFila,
    filasInicio,
    conteosChips,
    totalDirectorio,
  };
}
