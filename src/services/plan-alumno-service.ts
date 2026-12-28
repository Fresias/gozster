import type { SupabaseClient } from "@supabase/supabase-js";
import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import type {
  Database,
  DiaRutina,
  Ejercicio,
  EjercicioEnRutina,
  Perfil,
  PlanEntrenamiento,
} from "@/types/database.types";

type EjercicioEnRutinaAnidado = EjercicioEnRutina & { ejercicios: Ejercicio | null };
type DiaAnidado = DiaRutina & { ejercicios_en_rutina: EjercicioEnRutinaAnidado[] | null };

const DIAS_ANIDADOS_SELECT = "*, ejercicios_en_rutina(*, ejercicios(*))";

/**
 * Plan del alumno en 1 lectura de PostgREST con relaciones anidadas (GOZS-1255). Trae el perfil,
 * todos sus planes (sin días) y el árbol del plan ACTIVO más reciente. RLS limita todo a lo propio:
 * con el id de otro alumno no hay perfil visible y devuelve `null`.
 */
export const PLAN_ALUMNO_SELECT = `*, planes:planes_entrenamiento!alumno_id(*), activo:planes_entrenamiento!alumno_id(id, dias_rutina(${DIAS_ANIDADOS_SELECT}))`;

function aplanarDias(diasAnidados: DiaAnidado[]) {
  const dias: DiaRutina[] = [];
  const ejerciciosEnRutina: EjercicioEnRutina[] = [];
  const ejercicios = new Map<string, Ejercicio>();
  for (const { ejercicios_en_rutina, ...dia } of diasAnidados) {
    dias.push(dia as DiaRutina);
    for (const { ejercicios: ejercicio, ...er } of ejercicios_en_rutina ?? []) {
      ejerciciosEnRutina.push(er as EjercicioEnRutina);
      if (ejercicio && !ejercicios.has(ejercicio.id)) ejercicios.set(ejercicio.id, ejercicio);
    }
  }
  // Mismo orden que la lectura anterior aunque PostgREST no respete el orden anidado; sort estable.
  dias.sort((a, b) => a.orden - b.orden);
  ejerciciosEnRutina.sort((a, b) => a.orden - b.orden);
  return { dias, ejerciciosEnRutina, ejercicios: [...ejercicios.values()] };
}

/**
 * Plan real del alumno (GOZS-285, GOZS-1255). La identidad la resuelve el que llama. Sin
 * fallback a datos demo. Devuelve `null` si no hay perfil visible o falla la lectura (el
 * llamador conserva lo cacheado); un alumno sin plan devuelve el dataset con `planes: []`.
 * 1 petición; 2 solo si el alumno no tiene plan ACTIVO y se usa el más reciente.
 */
export async function fetchPlanAlumno(
  alumnoId: string,
  clientParam?: SupabaseClient<Database>,
): Promise<LiveSupabaseDataset | null> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  if (!alumnoId) return null;
  const res = await client
    .from("perfiles")
    .select(PLAN_ALUMNO_SELECT)
    .eq("id", alumnoId)
    .order("created_at", { referencedTable: "planes", ascending: false })
    .eq("activo.estado", "ACTIVO")
    .order("created_at", { referencedTable: "activo", ascending: false })
    .limit(1, { referencedTable: "activo" })
    .order("orden", { referencedTable: "activo.dias_rutina", ascending: true })
    .maybeSingle();
  if (res.error || !res.data) return null;
  const { planes: planesRaw, activo, ...perfil } = res.data as unknown as Perfil & {
    planes: PlanEntrenamiento[] | null;
    activo: { id: string; dias_rutina: DiaAnidado[] | null }[] | null;
  };
  const alumno = perfil as Perfil;
  const vacio = { alumnos: [alumno], planes: [], dias: [], ejerciciosEnRutina: [], ejercicios: [] };

  const planes = planesRaw ?? [];
  const plan = planes.find((p) => p.estado === "ACTIVO") ?? planes[0];
  if (!plan) return vacio;

  let diasAnidados = activo?.[0]?.id === plan.id ? activo[0].dias_rutina : null;
  if (!diasAnidados) {
    // Sin plan ACTIVO: se muestra el más reciente; sus días van en una 2.ª lectura.
    const diasRes = await client
      .from("dias_rutina")
      .select(DIAS_ANIDADOS_SELECT)
      .eq("plan_id", plan.id)
      .order("orden", { ascending: true });
    if (diasRes.error) return null;
    diasAnidados = (diasRes.data as unknown as DiaAnidado[]) ?? [];
  }
  if (diasAnidados.length === 0) return { ...vacio, planes: [plan] };

  return { alumnos: [alumno], planes: [plan], ...aplanarDias(diasAnidados) };
}
