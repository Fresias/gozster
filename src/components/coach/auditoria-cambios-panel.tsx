import { Field } from "@/components/ui/field";
import { AlertCircle } from "@/components/ui/icons";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { Card } from "@/components/ui/card";
import { Toolbar, ToolbarFilters } from "@/components/ui/toolbar";
import { Alert } from "@/components/ui/alert";
import { StudioButton } from "@/components/coach/glass";
import { AuditoriaHistorial } from "@/components/coach/auditoria-historial";
import {
  ACCIONES_AUDITADAS,
  ENTIDADES_AUDITADAS,
  type FiltroAuditoria,
  type PaginaAuditoria,
} from "@/services/auditoria-service";

const PAGINA_VACIA: PaginaAuditoria = { filas: [], siguiente: null };

/**
 * Historial de solo lectura de `auditoria_cambios` (GOZS-723). Componente de
 * servidor: el filtro es un `<form method="get">` nativo, sin estado en cliente.
 * La lista y sus páginas siguientes (GOZS-1447) viven en `AuditoriaHistorial`.
 * Studio v3 · L09-P32 a P34.
 */
export function AuditoriaCambiosPanel({
  userId,
  pagina = PAGINA_VACIA,
  filtro = {},
  error = null,
}: {
  userId: string;
  pagina?: PaginaAuditoria;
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
            Registro de solo lectura de cambios en contrataciones, conversaciones y rutinas. Muestra los cambios
            que tu rol puede ver, del más reciente al más antiguo.
          </>
        }
      />

      <Card>
      <form method="get" data-testid="auditoria-filtros">
      <Toolbar
        end={
          <>
            <StudioButton type="submit">Filtrar</StudioButton>
            {hayFiltro && (
              <a href="?" className="s-btn s-btn--fantasma">
                Limpiar
              </a>
            )}
          </>
        }
      >
        <ToolbarFilters aria-label="Filtros del historial" className="flex-wrap">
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
        </ToolbarFilters>
      </Toolbar>
      </form>
      </Card>

      {error ? (
        <Alert variant="destructive" data-testid="auditoria-error" icon={<AlertCircle className="s-ic s-ic-20" aria-hidden="true" />}>
          <div className="s-aviso__desc">{error}</div>
        </Alert>
      ) : (
        <AuditoriaHistorial userId={userId} filtro={filtro} primeraPagina={pagina} />
      )}
    </section>
  );
}
