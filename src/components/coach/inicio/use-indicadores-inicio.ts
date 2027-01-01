import * as React from "react";
import {
  calcularPeriodoMesEnCurso,
  mapearRpcAKpis,
  crearKpisNegocioVacios,
  type KpisNegocio,
  obtenerKpisNegocio,
} from "@/lib/kpis-negocio";
import { clienteNavegadorSiCargado, obtenerClienteNavegador, type ClienteSupabase } from "@/lib/supabase/perezoso";
import { esSesionVencida, cerrarPorSesionVencida } from "@/lib/sesion-vencida";
import { type DolorActivo, molestiasActivasCache, type EstadoDolor } from "@/lib/dolor";
import { alFallar, alLlegar, alPedir, FUENTE_PENDIENTE, type EstadoFuente } from "@/lib/ficha-carga-fuente";
import { useInicioStudioSync } from "@/store/use-inicio-studio-sync";
import {
  claveKpisNegocio,
  periodoKpis,
  useKpisNegocioCache,
  vigilarCambiosDeKpis,
  faltaParaVencerKpis,
} from "@/store/use-kpis-negocio-cache";
import { despuesDelArranqueStudio } from "@/lib/arranque-studio";

/** GOZS-1560: bloques de `sync_studio` (KPIs, molestias) ya volcados a las cachés de la sesión. */
const bloquesSyncGuardados = new WeakSet<object>();

interface EntradaIndicadoresInicio {
  activeUserId: string | null;
  activeRole: string;
  isLiveInicio: boolean;
}

/** KPIs del mes y molestias activas de Inicio: caché de la sesión, bloque de `sync_studio` y relectura. */
export function useIndicadoresInicio({
  activeUserId,
  activeRole,
  isLiveInicio,
}: EntradaIndicadoresInicio) {
  "use no memo"; // Igual que Inicio antes de partirlo: sin React Compiler.
  // GOZS-1389: en modo real los KPIs salen del último valor conocido de la sesión (o null mientras no
  // hay dato): nunca un 0 inicial que se confunda con el cero real. Sin modo real, estructura vacía.
  // El mes en curso entero (decisión de Gabriel, 2026-12-24), igual que Dashboard, Ingresos y Cobros.
  // La clave lleva las fechas reales del pedido: las cuatro pantallas comparten la entrada.
  const periodoMes = calcularPeriodoMesEnCurso();
  const claveKpis = claveKpisNegocio(activeUserId, activeRole, periodoKpis(periodoMes.p_desde, periodoMes.p_hasta));
  const kpisCache = useKpisNegocioCache((s) => s.porClave[claveKpis] ?? null);
  const guardarKpis = useKpisNegocioCache((s) => s.guardar);
  // GOZS-1560 (OPT-02): los KPIs del mes viajan en `sync_studio` y quedan en el snapshot: se pintan
  // en el primer cuadro (sin esqueleto) si el bloque es del mismo rango y de esta cuenta.
  const bloquesInicio = useInicioStudioSync();
  const deEstaCuenta = !!activeUserId && bloquesInicio.userId === activeUserId;
  const kpisMesSync = deEstaCuenta ? bloquesInicio.kpisMes : null;
  const kpisDesdeSync = React.useMemo(() => {
    if (!kpisMesSync?.fila) return null;
    if (kpisMesSync.desde !== periodoMes.p_desde || kpisMesSync.hasta !== periodoMes.p_hasta) return null;
    return mapearRpcAKpis(kpisMesSync.fila, periodoMes.mesAnteriorLabel, activeRole);
  }, [kpisMesSync, periodoMes.p_desde, periodoMes.p_hasta, periodoMes.mesAnteriorLabel, activeRole]);
  // Cada bloque nuevo de `sync_studio` entra a la caché de la sesión UNA vez (cuenta como lectura en
  // ese momento): volver a Inicio no lo da por recién leído ni corre la revalidación por frescura.
  React.useEffect(() => {
    if (!kpisMesSync || !kpisDesdeSync || bloquesSyncGuardados.has(kpisMesSync)) return;
    bloquesSyncGuardados.add(kpisMesSync);
    guardarKpis(claveKpis, kpisDesdeSync);
  }, [kpisMesSync, kpisDesdeSync, claveKpis, guardarKpis]);
  const kpisVivos = kpisCache ?? kpisDesdeSync;
  const kpisSinModoReal = React.useMemo(() => crearKpisNegocioVacios(activeRole), [activeRole]);
  const kpis: KpisNegocio | null = isLiveInicio ? kpisVivos : kpisSinModoReal;
  const [kpisError, setKpisError] = React.useState(false);
  // Al volver a Inicio se parte de la última lectura de esta pestaña; en una recarga, del bloque
  // `dolor_activo` del snapshot (GOZS-1560); vacío solo si no hay ninguno de los dos.
  const dolorSync = (deEstaCuenta ? bloquesInicio.dolorActivo : null) as DolorActivo[] | null;
  const [molestiasActivas, setMolestiasActivas] = React.useState<DolorActivo[]>(
    () => molestiasActivasCache.leer(activeUserId) ?? dolorSync ?? [],
  );
  // Cómo va la lectura de las molestias, para la ficha (una de sus tres fuentes, `src/lib/ficha-carga.ts`):
  // con una lectura de esta cuenta ya se ve lo que hay; sin ninguna, la ficha espera o dice que falló.
  const [cargaMolestias, setCargaMolestias] = React.useState<EstadoFuente>(() =>
    !isLiveInicio || molestiasActivasCache.leer(activeUserId) || dolorSync ? alLlegar() : FUENTE_PENDIENTE,
  );
  React.useEffect(() => {
    if (!isLiveInicio || molestiasActivasCache.leer(activeUserId)) {
      setCargaMolestias((previo) => (previo.llego && previo.fase === "listo" ? previo : alLlegar()));
    }
  }, [isLiveInicio, activeUserId]);
  // Cada `sync_studio` con molestias nuevas reemplaza la lista y cuenta como lectura en ese momento
  // (una vez por bloque: volver a Inicio no lo da por recién leído).
  React.useEffect(() => {
    if (!dolorSync || bloquesSyncGuardados.has(dolorSync)) return;
    bloquesSyncGuardados.add(dolorSync);
    molestiasActivasCache.guardar(activeUserId, dolorSync);
    setMolestiasActivas(dolorSync);
    setCargaMolestias(alLlegar());
  }, [dolorSync, activeUserId]);
  // null = todavía no se sabe (bloque diferido cargando o primera lectura en curso): el saludo muestra «—».
  const [conteoClasesHoy, setConteoClasesHoy] = React.useState<number | null>(null);
  const [totalParaRevisar, setTotalParaRevisar] = React.useState<number | null>(null);

  // GOZS-1403: la lectura de las clases de hoy la dispara el propio bloque «Clases de hoy» (diferido).

  // Consulta en vivo de dolores activos desde v_dolor_activo (GOZS-409, FIX-08, GOZS-1244)
  // GOZS-1256: dependen de isLiveInicio (no de store.isLiveDatabase): al hidratar el store con el
  // dataset SSR, isLiveDatabase pasa a true y relanzaba la misma petición (v_dolor_activo y KPIs ×2).
  const cargarMolestias = React.useCallback(async () => {
    if (!isLiveInicio) return;
    setCargaMolestias(alPedir);
    try {
      const supabase = clienteNavegadorSiCargado() ?? (await obtenerClienteNavegador());
      const { data, error } = await supabase
        .from("v_dolor_activo")
        .select("*")
        .order("eva", { ascending: false });
      if (data && !error) {
        const lista = data as unknown as DolorActivo[];
        molestiasActivasCache.guardar(activeUserId, lista);
        setMolestiasActivas(lista);
        setCargaMolestias(alLlegar());
      } else {
        setCargaMolestias((previo) => alFallar(previo));
      }
    } catch {
      // En modo live no se inventan datos: queda lo que había y la ficha sabe que esta lectura falló.
      setCargaMolestias((previo) => alFallar(previo));
    }
  }, [isLiveInicio, activeUserId]);

  // Al montar: si la última lectura es reciente no se repite ahora, sino cuando se le acaba la
  // frescura (lo que se ve nunca tiene más de MOLESTIAS_FRESCURA_MS). Sin lectura previa, se pide ya.
  React.useEffect(() => {
    if (!isLiveInicio) return;
    const espera = molestiasActivasCache.faltaParaVencer(activeUserId);
    if (espera <= 0) {
      // ADR-007 T07: en el arranque espera a `sync_studio` (un solo viaje); después corre en el acto.
      // GOZS-1560: si ese viaje trajo `dolor_activo`, ya quedó como lectura fresca y no hay lectura aparte.
      return despuesDelArranqueStudio(() => {
        if (molestiasActivasCache.faltaParaVencer(activeUserId) <= 0) void cargarMolestias();
      });
    }
    const timer = setTimeout(() => void cargarMolestias(), espera);
    return () => clearTimeout(timer);
  }, [isLiveInicio, activeUserId, cargarMolestias]);

  const handleDolorEstadoChange = React.useCallback(
    async (reporteId: string, nuevoEstado: EstadoDolor) => {
      setMolestiasActivas((prev) =>
        prev.map((m) => (m.id === reporteId ? { ...m, estado: nuevoEstado } : m)),
      );
      await cargarMolestias();
    },
    [cargarMolestias],
  );

  const actualizarKpis = React.useCallback(async () => {
    setKpisError(false);
    if (!isLiveInicio) return;
    const rango = calcularPeriodoMesEnCurso();
    let supabase: ClienteSupabase | null = null;
    try {
      supabase = clienteNavegadorSiCargado() ?? (await obtenerClienteNavegador());
      const nuevosKpis = await obtenerKpisNegocio(supabase, {
        desde: rango.p_desde,
        hasta: rango.p_hasta,
        rol: activeRole,
      });
      // Se guarda bajo la clave del pedido; `guardar` no re-renderiza si el valor no cambió.
      if (nuevosKpis) guardarKpis(claveKpis, nuevosKpis);
    } catch (err) {
      // GOZS-1576: sesión vencida o revocada → «Tu sesión expiró» en /login, no «No pudimos cargar».
      if (supabase && (await esSesionVencida(err, supabase))) {
        void cerrarPorSesionVencida();
        return;
      }
      // FIX-08: En modo live NUNCA hacer fallback a datos sintéticos
      setKpisError(true);
    }
  }, [activeRole, isLiveInicio, claveKpis, guardarKpis]);

  // Igual que las molestias: con KPIs recién leídos para esta clave no se piden al montar, sino al
  // vencer la frescura. Un cobro o un alta/baja en los stores los da por viejos antes.
  React.useEffect(() => {
    vigilarCambiosDeKpis();
    const espera = isLiveInicio ? faltaParaVencerKpis(claveKpis) : 0;
    if (espera <= 0) {
      // ADR-007 T07: en el arranque espera a `sync_studio` (un solo viaje); después corre en el acto.
      // GOZS-1560: si ese viaje trajo `kpis_mes` del mismo rango, ya quedó como lectura fresca en la
      // caché (efecto de arriba) y no hay lectura aparte; vencida la frescura, se pide como siempre.
      return despuesDelArranqueStudio(() => {
        if (faltaParaVencerKpis(claveKpis) > 0) return;
        void actualizarKpis();
      });
    }
    const timer = setTimeout(() => void actualizarKpis(), espera);
    return () => clearTimeout(timer);
  }, [actualizarKpis, isLiveInicio, claveKpis]);

  return {
    kpis,
    kpisError,
    molestiasActivas,
    cargaMolestias,
    conteoClasesHoy,
    setConteoClasesHoy,
    totalParaRevisar,
    setTotalParaRevisar,
    cargarMolestias,
    handleDolorEstadoChange,
    actualizarKpis,
  };
}
