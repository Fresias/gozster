import { AuditoriaCambiosPanel } from "@/components/coach/auditoria-cambios-panel";
import { createClient } from "@/lib/supabase/server";
import { resolverIdentidadStudio } from "@/lib/supabase/studio-identity";
import {
  normalizarFiltroAuditoria,
  pedirPaginaAuditoria,
  type PaginaAuditoria,
} from "@/services/auditoria-service";
import { ConDatosServidor } from "@/components/coach/secciones/base";

type Params = Promise<{ entidad?: string; accion?: string }> | undefined;

// GOZS-1444: el armazón se prerenderiza; filtro (searchParams) y consulta (cookies) van bajo `<ConDatos>`:
// límite de carga en la primera carga (el esqueleto va en el armazón); al navegar se conserva la página.
export default function StudioAuditoriaPage({ searchParams }: { searchParams?: Params }) {
  return (
    <ConDatosServidor>
      <AuditoriaConDatos searchParams={searchParams} />
    </ConDatosServidor>
  );
}

// El middleware ya exige rol ENTRENADOR/ADMIN leído de `perfiles.rol` para /studio;
// la RLS `auditoria_cambios_select_staff` acota qué filas ve cada uno.
// GOZS-1447: acá va solo la primera página (`vista_auditoria`); las siguientes las pide el navegador.
async function AuditoriaConDatos({ searchParams }: { searchParams?: Params }) {
  const filtro = normalizarFiltroAuditoria(await searchParams);
  const supabase = await createClient({ medir: "auditoria" });
  const { userId } = await resolverIdentidadStudio(supabase);

  let pagina: PaginaAuditoria = { filas: [], siguiente: null };
  let error: string | null = null;
  if (userId) {
    try {
      pagina = await pedirPaginaAuditoria(supabase, filtro);
    } catch (e) {
      error = e instanceof Error ? e.message : "No pudimos cargar el historial de cambios.";
    }
  }

  return <AuditoriaCambiosPanel userId={userId ?? ""} pagina={pagina} filtro={filtro} error={error} />;
}
