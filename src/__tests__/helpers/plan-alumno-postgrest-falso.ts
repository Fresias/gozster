// GOZS-1255: cliente Supabase falso para el plan del alumno. Resuelve las lecturas planas (versión
// anterior: eq/in/order/maybeSingle) y la lectura anidada de PostgREST de `fetchPlanAlumno`
// (perfil + planes + árbol del plan ACTIVO, o días anidados), y cuenta cada petición.
// Como PostgREST, solo filtra, ordena y limita las tablas anidadas con los parámetros que la consulta
// envía (`activo.estado`, `referencedTable`): sin ellos, devuelve las filas en el orden del fixture.

type Fila = Record<string, any>;
export type TablasPlan = Partial<
  Record<"perfiles" | "planes_entrenamiento" | "dias_rutina" | "ejercicios_en_rutina" | "ejercicios", Fila[]>
>;

/** Parámetros que recibió cada petición, para verificar la consulta que se arma. */
export interface ConsultaRegistrada {
  tabla: string;
  select: string;
  eq: [string, unknown][];
  order: { col: string; asc: boolean; tabla: string | null }[];
  limit: { n: number; tabla: string | null }[];
}

function ordenar(filas: Fila[], o: { col: string; asc: boolean } | undefined): Fila[] {
  if (!o) return filas;
  const { col, asc } = o;
  return [...filas].sort((a, b) => (a[col] < b[col] ? -1 : a[col] > b[col] ? 1 : 0) * (asc ? 1 : -1));
}

export function clientePlanFalso(tablas: TablasPlan, opts: { userId?: string | null } = {}) {
  const peticiones: string[] = [];
  const consultas: ConsultaRegistrada[] = [];
  const t = (nombre: keyof TablasPlan) => tablas[nombre] ?? [];

  function from(tabla: keyof TablasPlan) {
    peticiones.push(tabla);
    const c: ConsultaRegistrada = { tabla, select: "*", eq: [], order: [], limit: [] };
    consultas.push(c);
    const inn: [string, unknown[]][] = [];

    const ordenDe = (ref: string | null) => c.order.find((o) => o.tabla === ref);
    const limiteDe = (ref: string) => c.limit.find((l) => l.tabla === ref)?.n;
    const eqDe = (ref: string) => c.eq.filter(([col]) => col.startsWith(`${ref}.`)).map(([col, v]) => [col.slice(ref.length + 1), v] as const);

    const diasAnidados = (planId: string, ref: string | null) =>
      ordenar(t("dias_rutina").filter((d) => d.plan_id === planId), ordenDe(ref)).map((d) => ({
        ...d,
        ejercicios_en_rutina: t("ejercicios_en_rutina")
          .filter((er) => er.dia_id === d.id)
          .map((er) => ({ ...er, ejercicios: t("ejercicios").find((e) => e.id === er.ejercicio_id) ?? null })),
      }));

    const resolver = (): Fila[] => {
      const anidado = c.select.includes("(");
      const propios = c.eq.filter(([col]) => !col.includes("."));
      if (tabla === "perfiles" && anidado) {
        return t("perfiles")
          .filter((p) => propios.every(([col, v]) => p[col] === v))
          .map((p) => {
            const delAlumno = t("planes_entrenamiento").filter((pl) => pl.alumno_id === p.id);
            const planes = ordenar(delAlumno, ordenDe("planes"));
            let activo = ordenar(
              delAlumno.filter((pl) => eqDe("activo").every(([col, v]) => pl[col] === v)),
              ordenDe("activo"),
            );
            const lim = limiteDe("activo");
            if (lim !== undefined) activo = activo.slice(0, lim);
            return { ...p, planes, activo: activo.map((pl) => ({ id: pl.id, dias_rutina: diasAnidados(pl.id, "activo.dias_rutina") })) };
          });
      }
      if (tabla === "dias_rutina" && anidado) {
        return diasAnidados(String(propios.find(([col]) => col === "plan_id")?.[1]), null);
      }
      const filas = t(tabla).filter(
        (f) => propios.every(([col, v]) => f[col] === v) && inn.every(([col, vs]) => vs.includes(f[col])),
      );
      return ordenar(filas, ordenDe(null));
    };

    const q: any = {
      select: (s: string) => ((c.select = s), q),
      eq: (col: string, v: unknown) => (c.eq.push([col, v]), q),
      in: (col: string, vs: unknown[]) => (inn.push([col, vs]), q),
      order: (col: string, o?: { ascending?: boolean; referencedTable?: string }) => {
        c.order.push({ col, asc: o?.ascending !== false, tabla: o?.referencedTable ?? null });
        return q;
      },
      limit: (n: number, o?: { referencedTable?: string }) => (c.limit.push({ n, tabla: o?.referencedTable ?? null }), q),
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
  return { client, peticiones, consultas };
}
