import { Field } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { Card } from "@/components/ui/card";
import { Toolbar } from "@/components/ui/toolbar";
import { StudioButton } from "@/components/coach/glass";
import { ErrorSeccion } from "@/components/coach/error-seccion";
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
  onReintentar,
}: {
  userId: string;
  pagina?: PaginaAuditoria;
  filtro?: FiltroAuditoria;
  error?: string | null;
  onReintentar?: () => void;
}) {
  const hayFiltro = Boolean(filtro.entidad || filtro.accion);

  return (
    <section className="space-y-6" data-testid="auditoria-cambios-panel">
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
        <div role="group" aria-label="Filtros del historial" className="grid w-full grid-cols-2 gap-3 sm:w-auto">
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
      </Toolbar>
      </form>
      </Card>

      {error ? (
        <ErrorSeccion
          titulo="No pudimos cargar el historial de cambios."
          onReintentar={onReintentar}
          data-testid="auditoria-error"
          testIdReintentar="btn-reintentar-auditoria"
        />
      ) : (
        <AuditoriaHistorial userId={userId} filtro={filtro} primeraPagina={pagina} />
      )}
    </section>
  );
}
