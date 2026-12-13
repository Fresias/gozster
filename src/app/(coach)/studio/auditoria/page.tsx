import { AuditoriaCambiosPanel } from "@/components/coach/auditoria-cambios-panel";
import { createClient } from "@/lib/supabase/server";
import { resolverIdentidadStudio } from "@/lib/supabase/studio-identity";
import {
  listarAuditoriaCambios,
  normalizarFiltroAuditoria,
  type RegistroAuditoria,
} from "@/services/auditoria-service";
import { ConDatos } from "@/components/coach/secciones/base";

type Params = Promise<{ entidad?: string; accion?: string }> | undefined;

// GOZS-1444: el armazón se prerenderiza; filtro (searchParams) y consulta (cookies) van bajo `<ConDatos>`:
// límite de carga en la primera carga (el esqueleto va en el armazón); al navegar se conserva la página.
export default function StudioAuditoriaPage({ searchParams }: { searchParams?: Params }) {
  return (
    <ConDatos>
      <AuditoriaConDatos searchParams={searchParams} />
    </ConDatos>
  );
}

// El middleware ya exige rol ENTRENADOR/ADMIN leído de `perfiles.rol` para /studio;
// la RLS `auditoria_cambios_select_staff` acota qué filas ve cada uno.
async function AuditoriaConDatos({ searchParams }: { searchParams?: Params }) {
  const filtro = normalizarFiltroAuditoria(await searchParams);
  const supabase = await createClient({ medir: "auditoria" });
  const { userId } = await resolverIdentidadStudio(supabase);

  let registros: RegistroAuditoria[] = [];
  let error: string | null = null;
  if (userId) {
    try {
      registros = await listarAuditoriaCambios(supabase, filtro);
    } catch (e) {
      error = e instanceof Error ? e.message : "No pudimos cargar el historial de cambios.";
    }
  }

  return <AuditoriaCambiosPanel registros={registros} filtro={filtro} error={error} />;
}
