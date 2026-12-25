import { RankingFuncionalStudio } from "@/components/coach/secciones/ranking-studio";
import { createClient } from "@/lib/supabase/server";
import { RANKING_PAGINA, rangoClasesRanking, type VistaRanking } from "@/lib/ranking-prs";
import type { Clase } from "@/types/database.types";
import { ConDatosServidor } from "@/components/coach/secciones/base";
import { tituloSeccionStudio } from "@/lib/secciones-studio";

export const metadata = { title: tituloSeccionStudio("/studio/ranking-funcional") };

type Params = Promise<{ claseId?: string; ejercicioId?: string }> | undefined;

// GOZS-1444: el armazón se prerenderiza; searchParams y la consulta (cookies) van bajo `<ConDatos>`:
// límite de carga en la primera carga (el esqueleto va en el armazón); al navegar se conserva la página.
export default function StudioRankingFuncionalPage({ searchParams }: { searchParams?: Params }) {
  return (
    <ConDatosServidor titulo="Ranking" sinMarcador>
      <RankingConDatos searchParams={searchParams} />
    </ConDatosServidor>
  );
}

// GOZS-1408: alumnos y ejercicios salen del store de Studio (dataset del layout y catálogo en caché),
// no se releen en cada visita. GOZS-1448 (T-21d): acá van las clases del rango (o la pedida por
// `claseId`) y, en un segundo viaje, `vista_ranking` de la clase a la vista: sus inscriptos y la primera
// página de marcas del ejercicio (el pedido o el que más marcas tiene). Ya no se leen las reservas de
// todas las clases del rango. La sesión ya la validó el layout: esta página no vuelve a preguntarle a Auth.
async function RankingConDatos({ searchParams }: { searchParams?: Params }) {
  const params = await searchParams;
  const supabase = await createClient({ medir: "ranking-funcional" });
  const { desde, hasta } = rangoClasesRanking();
  const esId = (v?: string) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : null);
  const claseIdPedida = esId(params?.claseId);
  const ejercicioId = esId(params?.ejercicioId);
  const enRango = `and(inicio.gte.${desde},inicio.lte.${hasta})`;

  const leerVista = (clase: string | null) =>
    supabase.rpc("vista_ranking", {
      p_ejercicio_id: ejercicioId ?? undefined,
      p_clase_id: clase ?? undefined,
      p_limite: RANKING_PAGINA,
    });

  // OPT-23 (23.3): con `claseId` válido en la URL, la vista de esa clase se pide junto con las clases.
  const [clasesRes, vistaPedidaRes] = await Promise.all([
    supabase
      .from("clases")
      .select("*")
      .or(claseIdPedida ? `id.eq.${claseIdPedida},${enRango}` : enRango)
      .order("inicio", { ascending: true }),
    claseIdPedida ? leerVista(claseIdPedida) : null,
  ]);
  const clases = !clasesRes.error && Array.isArray(clasesRes.data) ? (clasesRes.data as Clase[]) : [];

  // La misma clase por defecto que elige la pantalla: la pedida, la primera funcional programada o la primera.
  const pedidaEnLista = Boolean(claseIdPedida && clases.some((c) => c.id === claseIdPedida));
  const claseId =
    (pedidaEnLista ? claseIdPedida : null) ??
    clases.find((c) => c.actividad === "FUNCIONAL" && c.estado === "PROGRAMADA")?.id ??
    clases[0]?.id ??
    null;

  // Si la clase pedida no está en la lista, su vista se descarta y se pide la de la clase por defecto.
  const vistaRes = clasesRes.error ? null : pedidaEnLista ? vistaPedidaRes : await leerVista(claseId);
  const fallo = clasesRes.error ?? vistaRes?.error ?? null;
  const vista = vistaRes && !vistaRes.error ? (vistaRes.data as unknown as VistaRanking | null) : null;

  if (fallo) console.error("vista_ranking (SSR):", fallo.message);

  return (
    <RankingFuncionalStudio
      initialClaseId={params?.claseId}
      initialEjercicioId={params?.ejercicioId}
      clases={clases}
      vistaInicial={vista ? { claseId, ejercicioId, vista } : null}
      initialSyncError={fallo ? "No pudimos actualizar el ranking." : null}
    />
  );
}
