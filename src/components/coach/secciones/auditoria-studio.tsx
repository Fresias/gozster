"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { AuditoriaCambiosPanel } from "@/components/coach/auditoria-cambios-panel";
import { supabase } from "@/lib/supabase/client";
import { normalizarFiltroAuditoria, pedirPaginaAuditoria, type PaginaAuditoria } from "@/services/auditoria-service";
import { ArmazonCargando } from "./armazon-cargando";
import { ConDatos, useDatos } from "./base";
import { useSeccionCacheada, vencerSeccionCacheada } from "./use-seccion-cacheada";
import { mensajeDeError } from "@/lib/mensaje-error";

interface DatosAuditoria {
  pagina: PaginaAuditoria;
  error: string | null;
}

/**
 * GOZS-1572 (ADR-007 T10e): `useSearchParams` cambia de objeto en cada navegación. Solo este envoltorio
 * se vuelve a renderizar; el historial recibe el filtro como texto y no se re-renderiza si no cambió.
 */
function AuditoriaCliente() {
  const params = useSearchParams();
  return <AuditoriaFiltrada entidad={params?.get("entidad") ?? undefined} accion={params?.get("accion") ?? undefined} />;
}

const AuditoriaFiltrada = React.memo(function AuditoriaFiltrada({ entidad, accion }: { entidad?: string; accion?: string }) {
  const { userId } = useDatos();
  const filtro = React.useMemo(() => normalizarFiltroAuditoria({ entidad, accion }), [entidad, accion]);

  // La RLS `auditoria_cambios_select_staff` acota qué filas ve cada rol, igual que desde el servidor.
  const [intento, setIntento] = React.useState(0);
  const cargar = React.useCallback(async (): Promise<DatosAuditoria> => {
    try {
      return { pagina: await pedirPaginaAuditoria(supabase, filtro), error: null };
    } catch (e) {
      return {
        pagina: { filas: [], siguiente: null },
        error: mensajeDeError(e, "No pudimos cargar el historial de cambios.", "coach.auditoria.leer"),
      };
    }
    // `intento`: «Reintentar» vence la lectura guardada y vuelve a pedirla.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtro, intento]);
  const clave = `auditoria:${filtro.entidad ?? ""}:${filtro.accion ?? ""}`;
  const datos = useSeccionCacheada(clave, userId, cargar);

  // Primera visita de la sesión con este filtro: el armazón de la sección (h1 y lista, GOZS-1567).
  // Al volver, la página anterior.
  if (!datos) return <ArmazonCargando titulo="Historial de cambios" />;
  return (
    <AuditoriaCambiosPanel
      userId={userId ?? ""}
      pagina={datos.pagina}
      filtro={filtro}
      error={datos.error}
      onReintentar={() => {
        vencerSeccionCacheada(clave);
        setIntento((n) => n + 1);
      }}
    />
  );
});

/**
 * GOZS-1554 (ADR-007 T06b): Historial de cambios sin Server Component que lea datos. La ruta queda
 * estática y la primera página de `vista_auditoria` la pide el navegador; al volver se pinta la de
 * la visita anterior mientras se revalida.
 */
export function AuditoriaStudio() {
  return (
    <ConDatos titulo="Historial de cambios">
      <AuditoriaCliente />
    </ConDatos>
  );
}
