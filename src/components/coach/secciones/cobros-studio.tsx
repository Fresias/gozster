"use client";

import * as React from "react";
import { CobrosPanel, formatearMesAnioAr } from "@/components/coach/cobros-panel";
import { puedeVerFinanzas } from "@/lib/entrenador-apoyo";
import { crearKpisNegocioVacios, obtenerKpisNegocio, type KpisNegocio } from "@/lib/kpis-negocio";
import { supabase } from "@/lib/supabase/client";
import { claveKpisMesEnCurso, useKpisNegocioCache } from "@/store/use-kpis-negocio-cache";
import { claveIngresosMensuales, fetchIngresosMensuales, periodoIngresosCobros } from "@/services/cobros-lecturas";
import {
  fetchPaginaPagos,
  periodoPagosCobros,
  type CobrosSupabaseDataset,
  type CursorPagos,
  type PeriodoPagos,
} from "@/services/cobros-service";
import type { Pago } from "@/types/database.types";
import type { IngresosMensuales } from "@/lib/kpi-anual";
import { ArmazonCargando } from "./armazon-cargando";
import { ConDatos, useDatos } from "./base";
import { useSeccionCacheada } from "./use-seccion-cacheada";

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
}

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
    />
  );
}

export function CobrosStudio(props: Props) {
  return (
    <ConDatos>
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

const mensaje = (e: unknown) => (e instanceof Error ? e.message : "error de red");

/**
 * GOZS-1554: lo que antes leía la página de servidor (primera página de `vista_pagos` y KPIs del
 * negocio, en paralelo), ahora desde el navegador con la sesión del cliente y la misma RLS.
 */
export async function cargarDatosCobros(userRole: string, userId: string | null = null): Promise<DatosCobros> {
  const periodoPagos = periodoPagosCobros();
  const errores: string[] = [];
  // OPT-11 (b4): la RPC sin rango usa el mes en curso (día 1 a hoy), igual que Inicio, Dashboard e
  // Ingresos; la lectura se siembra con esa misma clave para que entrar ahí no la repita.
  const claveKpis = claveKpisMesEnCurso(userId, userRole);
  // OPT-12: el gráfico anual y los totales de semana/trimestre salen de un agregado del servidor, en el
  // mismo viaje paralelo que la primera página de pagos (sin recorrer las siguientes).
  const periodoIngresos = periodoIngresosCobros();
  const [pagosRes, kpis, ingresos] = await Promise.all([
    fetchPaginaPagos(supabase, periodoPagos).catch((e: unknown) => {
      errores.push(`No se pudieron cargar los pagos: ${mensaje(e)}`);
      return { filas: [] as Pago[], cursor: null };
    }),
    obtenerKpisNegocio(supabase, { rol: userRole }).then((leidos) => {
      useKpisNegocioCache.getState().guardar(claveKpis, leidos);
      return leidos;
    }).catch((e: unknown) => {
      errores.push(`No se pudieron cargar los indicadores: ${mensaje(e)}`);
      return crearKpisNegocioVacios(userRole);
    }),
    fetchIngresosMensuales(supabase, periodoIngresos).catch((e: unknown) => {
      errores.push(`No se pudieron cargar los ingresos del año: ${mensaje(e)}`);
      return null;
    }),
  ]);
  return {
    pagos: pagosRes.filas,
    cursorPagos: pagosRes.cursor,
    periodoPagos,
    ingresosMensuales: ingresos ? { clave: claveIngresosMensuales(userId, periodoIngresos), datos: ingresos } : null,
    kpis,
    initialError: errores.length > 0 ? `${errores.join(". ")}.` : null,
  };
}

function CobrosCliente() {
  const { userId, userRole } = useDatos();
  const rol = userRole || "ENTRENADOR";
  const cargar = React.useCallback(() => cargarDatosCobros(rol, userId ?? null), [rol, userId]);
  const datos = useSeccionCacheada(`cobros:${rol}`, userId, cargar);
  // Primera visita de la sesión: el armazón de Cobros (h1 y estructura) hasta que lleguen los pagos
  // (GOZS-1567). Al volver, ya están.
  if (!datos) {
    return (
      <ArmazonCargando
        titulo="Cobros"
        descripcion={<span suppressHydrationWarning>{formatearMesAnioAr()} · recibos internos, no fiscales.</span>}
        indicadores={4}
      />
    );
  }
  return <Cobros {...datos} currentUserId={userId} userRole={rol} />;
}

/**
 * GOZS-1554 (ADR-007 T06b): página de Cobros sin Server Component que lea datos. La ruta queda
 * estática (vuelve desde la caché del router, sin `_rsc`) y los datos de la visita anterior se
 * pintan de inmediato mientras se revalidan.
 */
export function CobrosStudioCliente() {
  return (
    <ConDatos>
      <CobrosCliente />
    </ConDatos>
  );
}
