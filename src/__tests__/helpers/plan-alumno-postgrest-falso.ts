// GOZS-1255: cliente Supabase falso para el plan del alumno. Resuelve las lecturas planas (versión
// anterior: eq/in/order/maybeSingle) y la lectura anidada de PostgREST de `fetchPlanAlumno`
// (perfil + planes + árbol del plan ACTIVO, o días anidados), y cuenta cada petición.

type Fila = Record<string, any>;
export type TablasPlan = Partial<
  Record<"perfiles" | "planes_entrenamiento" | "dias_rutina" | "ejercicios_en_rutina" | "ejercicios", Fila[]>
>;

const porCreadoDesc = (a: Fila, b: Fila) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""));
const porOrden = (a: Fila, b: Fila) => a.orden - b.orden;

export function clientePlanFalso(tablas: TablasPlan, opts: { userId?: string | null } = {}) {
  const peticiones: string[] = [];
  const t = (nombre: keyof TablasPlan) => tablas[nombre] ?? [];

  const diasAnidados = (planId: string) =>
    t("dias_rutina")
      .filter((d) => d.plan_id === planId)
      .sort(porOrden)
      .map((d) => ({
        ...d,
        ejercicios_en_rutina: t("ejercicios_en_rutina")
          .filter((er) => er.dia_id === d.id)
          .map((er) => ({ ...er, ejercicios: t("ejercicios").find((e) => e.id === er.ejercicio_id) ?? null })),
      }));

  function from(tabla: keyof TablasPlan) {
    peticiones.push(tabla);
    let select = "*";
    const eq: [string, unknown][] = [];
    const inn: [string, unknown[]][] = [];
    let orden: { col: string; asc: boolean } | null = null;

    const resolver = (): Fila[] => {
      const anidado = select.includes("(");
      const propios = eq.filter(([c]) => !c.includes("."));
      if (tabla === "perfiles" && anidado) {
        return t("perfiles")
          .filter((p) => propios.every(([c, v]) => p[c] === v))
          .map((p) => {
            const planes = t("planes_entrenamiento").filter((pl) => pl.alumno_id === p.id).sort(porCreadoDesc);
            const activo = planes
              .filter((pl) => pl.estado === "ACTIVO")
              .slice(0, 1)
              .map((pl) => ({ id: pl.id, dias_rutina: diasAnidados(pl.id) }));
            return { ...p, planes, activo };
          });
      }
      if (tabla === "dias_rutina" && anidado) {
        return diasAnidados(String(propios.find(([c]) => c === "plan_id")?.[1]));
      }
      let filas = t(tabla).filter(
        (f) => propios.every(([c, v]) => f[c] === v) && inn.every(([c, vs]) => vs.includes(f[c])),
      );
      if (orden) {
        const { col, asc } = orden;
        filas = [...filas].sort((a, b) => (a[col] < b[col] ? -1 : a[col] > b[col] ? 1 : 0) * (asc ? 1 : -1));
      }
      return filas;
    };

    const q: any = {
      select: (s: string) => ((select = s), q),
      eq: (c: string, v: unknown) => (eq.push([c, v]), q),
      in: (c: string, vs: unknown[]) => (inn.push([c, vs]), q),
      order: (col: string, o?: { ascending?: boolean; referencedTable?: string }) => {
        if (!o?.referencedTable) orden = { col, asc: o?.ascending !== false };
        return q;
      },
      limit: () => q,
      maybeSingle: async () => ({ data: resolver()[0] ?? null, error: null }),
      then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) =>
        Promise.resolve({ data: resolver(), error: null }).then(ok, ko),
    };
    return q;
  }

  const client = {
    auth: {
      getUser: async () => {
        peticiones.push("auth.getUser");
        return { data: { user: opts.userId ? { id: opts.userId } : null } };
      },
    },
    from,
  } as any;
  return { client, peticiones };
}
