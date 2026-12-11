import { InicioStudio } from "@/components/coach/secciones/inicio-studio";

export const dynamic = "force-dynamic";

// GOZS-1299: el dataset, el perfil y los estancados los trae el layout una sola vez
// (`cargarDatosStudio`); esta página no lee la base.
export default async function CoachStudioPage({
  searchParams,
}: {
  searchParams?: Promise<{ estado?: string }>;
}) {
  const resolvedParams = searchParams ? await searchParams : undefined;
  return <InicioStudio initialEstado={resolvedParams?.estado} />;
}
