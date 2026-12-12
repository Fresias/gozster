import * as React from "react";
import { Card } from "@/components/ui/card";
import { DescriptionItem, DescriptionList } from "@/components/ui/description-list";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { AlertCircle, History } from "@/components/ui/icons";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { Timeline, TimelineItem } from "@/components/ui/timeline";
import { Alert } from "@/components/ui/alert";
import { StudioButton } from "@/components/coach/glass";
import {
  ACCIONES_AUDITADAS,
  ENTIDADES_AUDITADAS,
  LIMITE_AUDITORIA,
  nombreCampoLegible,
  resumirCambio,
  type FiltroAuditoria,
  type RegistroAuditoria,
} from "@/services/auditoria-service";

const FORMATO_FECHA = new Intl.DateTimeFormat("es-AR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Argentina/Buenos_Aires",
});

/** Flecha entre el valor anterior y el nuevo: es texto del dato, no un ícono (I8). */
const FLECHA_DATO = String.fromCharCode(0x2192);

/**
 * Historial de solo lectura de `auditoria_cambios` (GOZS-723). Componente de
 * servidor: el filtro es un `<form method="get">` nativo, sin estado en cliente.
 * Studio v3 · L09-P32 a P34.
 */
export function AuditoriaCambiosPanel({
  registros,
  filtro = {},
  error = null,
}: {
  registros: RegistroAuditoria[];
  filtro?: FiltroAuditoria;
  error?: string | null;
}) {
  const hayFiltro = Boolean(filtro.entidad || filtro.accion);

  return (
    <section className="mx-auto w-full max-w-5xl space-y-6" data-testid="auditoria-cambios-panel">
      <PageHeader
        title="Historial de cambios"
        description={
          <>
            Registro de solo lectura de cambios en contrataciones, conversaciones y rutinas. Muestra los últimos{" "}
            {LIMITE_AUDITORIA} cambios que tu rol puede ver.
          </>
        }
      />

      <form method="get" className="s-barra" data-testid="auditoria-filtros">
        <div className="s-barra__filtros">
          <Field label="Entidad">
            <Select name="entidad" defaultValue={filtro.entidad ?? ""}>
              <option value="">Todas</option>
              {Object.entries(ENTIDADES_AUDITADAS).map(([valor, etiqueta]) => (
                <option key={valor} value={valor}>
                  {etiqueta}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Acción">
            <Select name="accion" defaultValue={filtro.accion ?? ""}>
              <option value="">Todas</option>
              {Object.entries(ACCIONES_AUDITADAS).map(([valor, etiqueta]) => (
                <option key={valor} value={valor}>
                  {etiqueta}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="s-barra__fin">
          <StudioButton type="submit">Filtrar</StudioButton>
          {hayFiltro && (
            <a href="?" className="s-btn s-btn--fantasma">
              Limpiar
            </a>
          )}
        </div>
      </form>

      {error ? (
        <Alert variant="destructive" data-testid="auditoria-error" icon={<AlertCircle className="s-ic s-ic-20" aria-hidden="true" />}>
          <div className="s-aviso__desc">{error}</div>
        </Alert>
      ) : registros.length === 0 ? (
        <EmptyState
          data-testid="auditoria-vacia"
          icon={<History className="s-ic s-ic-24" />}
          title={hayFiltro ? "Sin cambios para este filtro" : "Todavía no hay cambios registrados"}
          description="Cuando se modifiquen contrataciones, conversaciones o rutinas, vas a ver el detalle acá."
        />
      ) : (
        <Card className="p-4 lg:p-5">
          <Timeline data-testid="auditoria-lista">
            {registros.map((r) => {
              const campos = resumirCambio(r.valores_anteriores, r.valores_nuevos);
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
                  when={FORMATO_FECHA.format(new Date(r.created_at))}
                  dateTime={r.created_at}
                  description={`Por ${r.autor_nombre ?? "Sistema"}`}
                >
                  {r.motivo && <p className="s-t-body mt-2">Motivo: {r.motivo}</p>}
                  {campos.length > 0 && (
                    <DescriptionList className="mt-2">
                      {campos.map((c) => (
                        <DescriptionItem key={c.campo} label={`${nombreCampoLegible(c.campo)}:`}>
                          <span className="break-all">{`${c.antes} ${FLECHA_DATO} ${c.despues}`}</span>
                        </DescriptionItem>
                      ))}
                    </DescriptionList>
                  )}
                </TimelineItem>
              );
            })}
          </Timeline>
        </Card>
      )}
    </section>
  );
}
