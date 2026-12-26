"use client";

import * as React from "react";
import { Card } from "@/components/ui/card";
import { DescriptionItem, DescriptionList } from "@/components/ui/description-list";
import { EmptyState } from "@/components/ui/empty-state";
import { History } from "@/components/ui/icons";
import { Timeline, TimelineItem } from "@/components/ui/timeline";
import { ErrorSeccion } from "@/components/coach/error-seccion";
import { CargarMas } from "@/components/coach/cargar-mas";
import {
  ACCIONES_AUDITADAS,
  ENTIDADES_AUDITADAS,
  nombreCampoLegible,
  resumirCambio,
  type FiltroAuditoria,
  type PaginaAuditoria,
} from "@/services/auditoria-service";
import { useChatStore } from "@/store/use-chat-store";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useCobrosStore } from "@/store/use-cobros-store";
import { useRestoDatasetStudio } from "@/lib/studio-hidratacion";
import { claveAuditoria, useAuditoriaStore } from "@/store/use-auditoria-store";
import { despuesDelPintado } from "@/lib/despues-del-pintado";
import { fechaHora } from "@/lib/fechas-ar";

/** Registros que entran por cuadro (GOZS-1581). */
const TRAMO_REGISTROS = 10;

/** Flecha entre el valor anterior y el nuevo: es texto del dato, no un ícono (I8). */
const FLECHA_DATO = String.fromCharCode(0x2192);

/** Nombres de lo que Studio ya tiene en memoria (alumnos, equipo, rutinas y ejercicios): no pide nada. */
function useNombresCargados(): ReadonlyMap<string, string> {
  const alumnos = useCoachStudioStore((s) => s.alumnos);
  const planes = useCoachStudioStore((s) => s.planes);
  const dias = useCoachStudioStore((s) => s.dias);
  const ejercicios = useCoachStudioStore((s) => s.ejercicios);
  const equipo = useRestoDatasetStudio((s) => s.resto?.entrenadoresStaff);
  const equipoDeBaja = useChatStore((s) => s.staffBaja);
  // GOZS-1724: los planes de membresía (cobros) también: `plan_membresia_id` salía como «Nombre no disponible».
  const planesMembresia = useCobrosStore((s) => s.planes);
  return React.useMemo(() => {
    const nombres = new Map<string, string>();
    const sumar = (id: string, nombre: string | null | undefined) => nombre && nombres.set(id, nombre);
    for (const x of [...(planes ?? []), ...(planesMembresia ?? []), ...(dias ?? []), ...(ejercicios ?? []), ...(equipoDeBaja ?? [])]) sumar(x.id, x.nombre);
    for (const p of [...(alumnos ?? []), ...(equipo ?? [])]) sumar(p.id, p.nombre_completo);
    return nombres;
  }, [alumnos, planes, planesMembresia, dias, ejercicios, equipo, equipoDeBaja]);
}

/**
 * Lista del «Historial de cambios» (GOZS-1447). Arranca con la primera página que trajo el servidor;
 * «Ver más cambios» pide la siguiente con el cursor y la suma al store de la sección, que
 * conserva las páginas ya vistas mientras estén frescas.
 */
export function AuditoriaHistorial({
  userId,
  filtro,
  primeraPagina,
}: {
  userId: string;
  filtro: FiltroAuditoria;
  primeraPagina: PaginaAuditoria;
}) {
  const clave = claveAuditoria(userId, filtro);
  const historial = useAuditoriaStore((s) => s.historiales[clave]);
  const cargando = useAuditoriaStore((s) => Boolean(s.cargando[clave]));
  const error = useAuditoriaStore((s) => s.errores[clave] ?? null);

  const { entidad, accion } = filtro;
  React.useEffect(() => {
    useAuditoriaStore.getState().sembrar(userId, { entidad, accion }, primeraPagina);
  }, [userId, entidad, accion, primeraPagina]);

  const nombres = useNombresCargados();

  // Antes de sembrar (y en el HTML del servidor) se ve la página del servidor tal cual.
  const filas = historial?.filas ?? primeraPagina.filas;

  // GOZS-1581 (ADR-007 T10g): los registros entran de a tramos, uno por cuadro. Pintar los 50 de una página
  // juntos (cada uno con hasta 6 campos) era una tarea de 190 ms con la CPU a un cuarto: 50 ms de React y
  // 140 ms de layout. De a 10, cada tramo queda lejos de una tarea larga y el primero se ve enseguida.
  const [hasta, setHasta] = React.useState(TRAMO_REGISTROS);
  const faltan = hasta < filas.length;
  React.useEffect(() => {
    if (!faltan) return;
    return despuesDelPintado(() => React.startTransition(() => setHasta((h) => h + TRAMO_REGISTROS)));
  }, [faltan, hasta]);
  const haySiguiente = Boolean(historial ? historial.siguiente : primeraPagina.siguiente);
  const hayFiltro = Boolean(entidad || accion);
  const cargarSiguiente = () => void useAuditoriaStore.getState().cargarSiguiente(userId, { entidad, accion });

  if (filas.length === 0) {
    return (
      <EmptyState
        data-testid="auditoria-vacia"
        icon={<History className="s-ic s-ic-24" />}
        title={hayFiltro ? "Sin cambios para este filtro" : "Todavía no hay cambios registrados"}
        description="Cuando se modifiquen contrataciones, conversaciones o rutinas, vas a ver el detalle acá."
      />
    );
  }

  return (
    <Card className="p-4 lg:p-5">
      <Timeline data-testid="auditoria-lista">
        {filas.slice(0, hasta).map((r) => {
          const campos = resumirCambio(r.valores_anteriores, r.valores_nuevos, nombres);
          return (
            <TimelineItem
              key={r.id}
              data-testid="auditoria-registro"
              title={
                <>
                  {ACCIONES_AUDITADAS[r.accion] ?? r.accion}
                  <span className="s-t-body text-muted-foreground"> · {ENTIDADES_AUDITADAS[r.entidad] ?? r.entidad}</span>
                </>
              }
              when={fechaHora(r.created_at)}
              dateTime={r.created_at}
              description={`Por ${r.autor_nombre ?? "Sistema"}`}
            >
              {r.motivo && <p className="s-t-body mt-2">Motivo: {r.motivo}</p>}
              {campos.length > 0 && (
                <DescriptionList className="mt-2">
                  {campos.map((c) => (
                    <DescriptionItem key={c.campo} label={`${nombreCampoLegible(c.campo)}:`}>
                      <span className="break-words">{`${c.antes} ${FLECHA_DATO} ${c.despues}`}</span>
                    </DescriptionItem>
                  ))}
                </DescriptionList>
              )}
            </TimelineItem>
          );
        })}
      </Timeline>

      {error && (
        <ErrorSeccion
          className="mt-4"
          titulo="No pudimos cargar más cambios."
          onReintentar={cargarSiguiente}
          reintentando={cargando}
          data-testid="auditoria-mas-error"
          testIdReintentar="btn-reintentar-auditoria-mas"
        />
      )}

      {haySiguiente && !error && (
        <CargarMas que="cambios" onCargar={cargarSiguiente} cargando={cargando} deshabilitado={!historial} testIdBoton="auditoria-cargar-mas" />
      )}
    </Card>
  );
}
