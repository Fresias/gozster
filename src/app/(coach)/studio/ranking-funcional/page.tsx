import { RankingFuncionalStudio } from "@/components/coach/secciones/ranking-studio";
import { createClient } from "@/lib/supabase/server";
import { rangoClasesRanking } from "@/lib/ranking-prs";
import type { Clase, Reserva } from "@/types/database.types";
import { ConDatos } from "@/components/coach/secciones/base";

type Params = Promise<{ claseId?: string; ejercicioId?: string }> | undefined;

// GOZS-1444: el armazón se prerenderiza; searchParams y la consulta (cookies) van bajo `<ConDatos>`:
// límite de carga en la primera carga (el esqueleto va en el armazón); al navegar se conserva la página.
export default function StudioRankingFuncionalPage({ searchParams }: { searchParams?: Params }) {
  return (
    <ConDatos>
      <RankingConDatos searchParams={searchParams} />
    </ConDatos>
  );
}

// GOZS-1408: alumnos y ejercicios salen del store de Studio (dataset del layout y catálogo en caché),
// no se releen en cada visita. Acá solo van las clases del rango (o la pedida por `claseId`) y sus
// reservas, en paralelo. Las marcas (`v_prs`) las pide el navegador para la clase y el ejercicio a la
// vista. La sesión ya la validó el layout: esta página no vuelve a preguntarle a Auth.
async function RankingConDatos({ searchParams }: { searchParams?: Params }) {
  const params = await searchParams;
  const supabase = await createClient({ medir: "ranking-funcional" });
  const { desde, hasta } = rangoClasesRanking();
  const claseId = params?.claseId && /^[0-9a-f-]{36}$/i.test(params.claseId) ? params.claseId : null;
  const enRango = `and(inicio.gte.${desde},inicio.lte.${hasta})`;

  const columnasReserva = "id, clase_id, alumno_id, estado, created_at, updated_at";
  const [clasesRes, reservasRes, reservasClaseRes] = await Promise.all([
    supabase
      .from("clases")
      .select("*")
      .or(claseId ? `id.eq.${claseId},${enRango}` : enRango)
      .order("inicio", { ascending: true }),
    supabase
      .from("reservas")
      .select(`${columnasReserva}, clases!inner(inicio)`)
      .gte("clases.inicio", desde)
      .lte("clases.inicio", hasta)
      .neq("estado", "CANCELADO"),
    // La clase pedida por URL puede quedar fuera del rango: sus reservas van aparte.
    claseId
      ? supabase.from("reservas").select(columnasReserva).eq("clase_id", claseId).neq("estado", "CANCELADO")
      : Promise.resolve({ data: [], error: null }),
  ]);

  const fallo = clasesRes.error ?? reservasRes.error ?? reservasClaseRes.error;
  const clases = !clasesRes.error && Array.isArray(clasesRes.data) ? (clasesRes.data as Clase[]) : [];
  const porId = new Map<string, Reserva>();
  for (const res of [reservasRes, reservasClaseRes]) {
    if (res.error || !Array.isArray(res.data)) continue;
    for (const r of res.data as unknown as Reserva[]) porId.set(r.id, r);
  }
  const reservas = [...porId.values()].map((r) => ({
    id: r.id,
    clase_id: r.clase_id,
    alumno_id: r.alumno_id,
    estado: r.estado,
    created_at: r.created_at,
    updated_at: r.updated_at,
  }));

  return (
    <RankingFuncionalStudio
      initialClaseId={params?.claseId}
      initialEjercicioId={params?.ejercicioId}
      clases={clases}
      reservas={reservas}
      initialSyncError={fallo ? `No se pudo actualizar el ranking: ${fallo.message}.` : null}
    />
  );
}
