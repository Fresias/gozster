"use client";

import * as React from "react";
import { CobrosPanel } from "@/components/coach/cobros-panel";
import { CobrosVistas } from "@/components/coach/cobros-vistas";
import { arranqueStudioEnCurso } from "@/lib/arranque-studio";
import { puedeVerFinanzas } from "@/lib/entrenador-apoyo";
import { crearKpisNegocioVacios, obtenerKpisNegocio, type KpisNegocio } from "@/lib/kpis-negocio";
import { useSeccionVisible } from "@/lib/seccion-visible";
import { supabase } from "@/lib/supabase/client";
import { useCobrosStore } from "@/store/use-cobros-store";
import {
  claveKpisMesEnCurso,
  faltaParaVencerKpis,
  useKpisNegocioCache,
  vigilarCambiosDeKpis,
} from "@/store/use-kpis-negocio-cache";
import {
  claveIngresosMensuales,
  fetchCobrosDatasetFromSupabase,
  fetchIngresosMensuales,
  periodoIngresosCobros,
} from "@/services/cobros-lecturas";
import {
  fetchPaginaPagos,
  periodoPagosCobros,
  type CobrosSupabaseDataset,
  type CursorPagos,
  type PeriodoPagos,
} from "@/services/cobros-service";
import type { Pago } from "@/types/database.types";
import type { IngresosMensuales } from "@/lib/kpi-anual";
import { ConDatos, useDatos } from "./base";
import { CobrosPrevia } from "./cobros-previa";
import { useSeccionCacheada } from "./use-seccion-cacheada";
import { mensajeDeError } from "@/lib/mensaje-error";

interface Props {
  pagos: Pago[];
  /** GOZS-1446: cursor de la página siguiente de pagos (null = el período entró en la primera). */
  cursorPagos?: CursorPagos | null;
  periodoPagos?: PeriodoPagos;
  /** OPT-12: ingresos del período agregados en el servidor (null si su lectura falló). */
  ingresosMensuales?: { clave: string; datos: IngresosMensuales } | null;
  kpis: KpisNegocio;
  currentUserId: string | null;
  userRole: string;
  initialError: string | null;
  kpisYaPintados?: boolean;
}

const VISTAS = <CobrosVistas vista="cuotas" />;

/**
 * GOZS-1408 / ADR-007 T05b (GOZS-1543): cuando el arranque de Studio viene de `sync_studio`,
 * `dataset.cobros` llega `undefined` (0 consultas a cobros en `/studio` Inicio) y `CobrosPanel`
 * carga cuotas/contrataciones bajo demanda reutilizando los `pagos` de `vista_pagos`.
 * Si un caller inyecta un `dataset` con `cobros` precargados (tests), se conserva esa vía.
 */
function Cobros({ pagos, ...props }: Props) {
  const { dataset } = useDatos();
  const cobrosPrecargados = Array.isArray(dataset.cobros);
  const initialDataset = React.useMemo<CobrosSupabaseDataset | undefined>(
    () =>
      cobrosPrecargados
        ? {
            cobros: dataset.cobros ?? [],
            contrataciones: dataset.contrataciones ?? [],
            planesMembresia: dataset.planesMembresia ?? [],
            alumnoActividades: dataset.alumnoActividades ?? [],
            pagos,
          }
        : undefined,
    [cobrosPrecargados, dataset, pagos],
  );
  // GOZS-1412: el permiso financiero es del perfil del usuario; sin él, Cobros enmascara los montos.
  const accesoFinanciero = dataset.accesoFinanciero ?? null;
  const initialPerfiles = React.useMemo(() => {
    if (!cobrosPrecargados || !props.currentUserId) return [];
    const viewer = { userId: props.currentUserId, rol: props.userRole, accesoFinanciero };
    return puedeVerFinanzas(viewer) ? dataset.alumnos : [];
  }, [cobrosPrecargados, dataset.alumnos, props.currentUserId, props.userRole, accesoFinanciero]);

  return (
    <CobrosPanel
      {...props}
      initialDataset={initialDataset}
      initialPerfiles={initialPerfiles}
      pagosIniciales={cobrosPrecargados ? undefined : pagos}
      accesoFinanciero={accesoFinanciero}
      isLiveMode={true}
      datasetDelLayout={cobrosPrecargados}
      vistas={VISTAS}
    />
  );
}

export function CobrosStudio(props: Props) {
  return (
    <ConDatos titulo="Cobros" indicadores={4}>
      <Cobros {...props} />
    </ConDatos>
  );
}

interface DatosCobros {
  pagos: Pago[];
  cursorPagos: CursorPagos | null;
  periodoPagos: PeriodoPagos;
  ingresosMensuales: { clave: string; datos: IngresosMensuales } | null;
  kpis: KpisNegocio;
  initialError: string | null;
}

/**
 * GOZS-1609: KPIs del mes que Studio ya leyó en esta sesión (los trae `sync_studio`; Inicio los guarda con esta
 * clave), o null si hay que pedirlos. Un cobro los da por viejos (`vigilarCambiosDeKpis`). Mientras `sync_studio`
 * está en viaje pueden venir de la copia local, anterior a un cobro: tampoco valen.
 */
function kpisVigentes(clave: string): KpisNegocio | null {
  if (arranqueStudioEnCurso() || faltaParaVencerKpis(clave) <= 0) return null;
  return useKpisNegocioCache.getState().porClave[clave] ?? null;
}

/**
 * GOZS-1554: lo que antes leía la página de servidor (primera página de `vista_pagos` y KPIs del
 * negocio, en paralelo), ahora desde el navegador con la sesión del cliente y la misma RLS.
 *
 * GOZS-1609: en la primera visita (`conCuotas`) las cuotas se piden en el mismo viaje y quedan en el store antes
 * de resolver: el panel entra completo, sin su propio esqueleto. No repite lo que Studio ya tiene: los KPIs
 * vigentes y, con permiso financiero (sin él, `sync_studio` los manda sin precio), los planes.
 */
export async function cargarDatosCobros(
  userRole: string,
  userId: string | null = null,
  { conCuotas = false, planesDeSync = false }: { conCuotas?: boolean; planesDeSync?: boolean } = {},
): Promise<DatosCobros> {
  vigilarCambiosDeKpis();
  const periodoPagos = periodoPagosCobros();
  const errores: string[] = [];
  // OPT-11 (b4): la RPC sin rango usa el mes en curso (día 1 a hoy), igual que Inicio, Dashboard e
  // Ingresos; la lectura se siembra con esa misma clave para que entrar ahí no la repita.
  const claveKpis = claveKpisMesEnCurso(userId, userRole);
  // OPT-12: el gráfico anual y los totales de semana/trimestre salen de un agregado del servidor, en el
  // mismo viaje paralelo que la primera página de pagos (sin recorrer las siguientes).
  const periodoIngresos = periodoIngresosCobros();
  const kpisLeidos = kpisVigentes(claveKpis);
  const planes = useCobrosStore.getState().planes;
  const reusarPlanes = planesDeSync && planes.length > 0 && !arranqueStudioEnCurso();
  const cuotas =
    conCuotas && !useCobrosStore.getState().cuotasFrescas
      ? fetchCobrosDatasetFromSupabase(supabase, reusarPlanes ? planes : undefined)
      : null;
  // El error lo informa `cargarCobros`, que espera esta misma promesa más abajo.
  cuotas?.catch(() => {});
  const [pagosRes, kpis, ingresos] = await Promise.all([
    fetchPaginaPagos(supabase, periodoPagos).catch((e: unknown) => {
      errores.push(mensajeDeError(e, "No pudimos cargar los pagos.", "coach.cobros.pagos"));
      return { filas: [] as Pago[], cursor: null };
    }),
    kpisLeidos ?? obtenerKpisNegocio(supabase, { rol: userRole }).then((leidos) => {
      useKpisNegocioCache.getState().guardar(claveKpis, leidos);
      return leidos;
    }).catch((e: unknown) => {
      errores.push(mensajeDeError(e, "No pudimos cargar los indicadores.", "coach.cobros.kpis"));
      return crearKpisNegocioVacios(userRole);
    }),
    fetchIngresosMensuales(supabase, periodoIngresos).catch((e: unknown) => {
      errores.push(mensajeDeError(e, "No pudimos cargar los ingresos del año.", "coach.cobros.ingresos"));
      return null;
    }),
  ]);
  const ingresosMensuales = ingresos
    ? { clave: claveIngresosMensuales(userId, periodoIngresos), datos: ingresos }
    : null;
  if (cuotas) {
    const store = useCobrosStore.getState();
    if (ingresosMensuales) store.guardarIngresosMensuales(ingresosMensuales.clave, ingresosMensuales.datos);
    await store.cargarCobros({ pagosIniciales: pagosRes.filas, periodoPagos, cuotasIniciales: cuotas });
  }
  return {
    pagos: pagosRes.filas,
    cursorPagos: pagosRes.cursor,
    periodoPagos,
    ingresosMensuales,
    kpis,
    initialError: errores.length > 0 ? errores.join(" ") : null,
  };
}

function CobrosCliente() {
  const { userId, userRole, dataset } = useDatos();
  const rol = userRole || "ENTRENADOR";
  const veFinanzas = puedeVerFinanzas({ userId, rol, accesoFinanciero: dataset.accesoFinanciero ?? null });
  const planesDeSync = veFinanzas && Boolean(dataset.syncVersiones?.planes_membresia);
  const cargar = React.useCallback(
    () => cargarDatosCobros(rol, userId ?? null, { conCuotas: true, planesDeSync }),
    [rol, userId, planesDeSync],
  );
  const datos = useSeccionCacheada(`cobros:${rol}`, userId, cargar);
  const [conPrevia] = React.useState(!datos);
  if (!datos) return <PrimeraVisita clave={claveKpisMesEnCurso(userId, rol)} ocultarMontos={!veFinanzas} />;
  return <Cobros {...datos} currentUserId={userId} userRole={rol} kpisYaPintados={conPrevia} />;
}

/** Aparte de `CobrosCliente`: mirar la caché y la visibilidad no vuelve a renderizar el panel. */
function PrimeraVisita({ clave, ocultarMontos }: { clave: string; ocultarMontos: boolean }) {
  // Al mostrarse se decide de nuevo si los KPIs siguen vigentes.
  useSeccionVisible();
  useKpisNegocioCache((s) => s.porClave[clave]);
  return <CobrosPrevia kpis={kpisVigentes(clave)} ocultarMontos={ocultarMontos} />;
}

/**
 * GOZS-1554 (ADR-007 T06b): página de Cobros sin Server Component que lea datos. La ruta queda
 * estática (vuelve desde la caché del router, sin `_rsc`) y los datos de la visita anterior se
 * pintan de inmediato mientras se revalidan.
 */
export function CobrosStudioCliente() {
  return (
    <ConDatos titulo="Cobros" indicadores={4}>
      <CobrosCliente />
    </ConDatos>
  );
}
