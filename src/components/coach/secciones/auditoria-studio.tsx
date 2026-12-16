"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { AuditoriaCambiosPanel } from "@/components/coach/auditoria-cambios-panel";
import { supabase } from "@/lib/supabase/client";
import { normalizarFiltroAuditoria, pedirPaginaAuditoria, type PaginaAuditoria } from "@/services/auditoria-service";
import { ArmazonCargando } from "./armazon-cargando";
import { ConDatos, useDatos } from "./base";
import { useSeccionCacheada } from "./use-seccion-cacheada";

interface DatosAuditoria {
  pagina: PaginaAuditoria;
  error: string | null;
}

function AuditoriaCliente() {
  const { userId } = useDatos();
  const params = useSearchParams();
  const entidad = params?.get("entidad") ?? undefined;
  const accion = params?.get("accion") ?? undefined;
  const filtro = React.useMemo(() => normalizarFiltroAuditoria({ entidad, accion }), [entidad, accion]);

  // La RLS `auditoria_cambios_select_staff` acota qué filas ve cada rol, igual que desde el servidor.
  const cargar = React.useCallback(async (): Promise<DatosAuditoria> => {
    try {
      return { pagina: await pedirPaginaAuditoria(supabase, filtro), error: null };
    } catch (e) {
      return {
        pagina: { filas: [], siguiente: null },
        error: e instanceof Error ? e.message : "No pudimos cargar el historial de cambios.",
      };
    }
  }, [filtro]);
  const datos = useSeccionCacheada(`auditoria:${filtro.entidad ?? ""}:${filtro.accion ?? ""}`, userId, cargar);

  // Primera visita de la sesión con este filtro: el armazón de la sección (h1 y lista, GOZS-1567).
  // Al volver, la página anterior.
  if (!datos) return <ArmazonCargando titulo="Historial de cambios" />;
  return <AuditoriaCambiosPanel userId={userId ?? ""} pagina={datos.pagina} filtro={filtro} error={datos.error} />;
}

/**
 * GOZS-1554 (ADR-007 T06b): Historial de cambios sin Server Component que lea datos. La ruta queda
 * estática y la primera página de `vista_auditoria` la pide el navegador; al volver se pinta la de
 * la visita anterior mientras se revalida.
 */
export function AuditoriaStudio() {
  return (
    <ConDatos>
      <AuditoriaCliente />
    </ConDatos>
  );
}
