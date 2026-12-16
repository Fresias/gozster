import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1502: Gestión de alumnos sobre `vista_alumnos` (keyset, GOZS-1445). Pestaña «Inactivos»,
// filtro de pago «Debe» (solo cuota vencida), cuota y modalidad por fila, y la trampa: con 200
// alumnos, recorrer páginas y cambiar filtros en el medio no repite ni saltea alumnos.

const COACH = "00000000-0000-0000-0000-00000015c001";
const SIN_PERMISO = "00000000-0000-0000-0000-00000015c002";
const PLAN_MEM = "00000000-0000-0000-0000-00000015e001";
const N = 200;

const id = (n: number) => `15020000-0000-4000-8000-${String(n).padStart(12, "0")}`;

type Fila = { id: string; nombre_completo: string; cuota: string | null; actividades: string[] };
type Pagina = { filas: Fila[]; siguiente: Record<string, string> | null };
type Filtro = { q?: string; pestana?: "activos" | "baja" | "inactivos"; cuota?: string; actividad?: string };

let db: PGlite;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

async function vista(sub: string, filtro: Filtro, cursor: unknown = null, limite = 50): Promise<Pagina> {
  const r = await como<{ v: Pagina }>(sub, `SELECT public.vista_alumnos($1::jsonb, $2::int, $3::jsonb) AS v`, [
    cursor === null ? null : JSON.stringify(cursor),
    limite,
    JSON.stringify(filtro),
  ]);
  return r.rows[0]!.v;
}

async function contar(sub: string, filtro: Filtro): Promise<Record<string, number>> {
  const r = await como<{ c: Record<string, number> }>(sub, `SELECT public.contar_alumnos($1::jsonb) AS c`, [JSON.stringify(filtro)]);
  return r.rows[0]!.c;
}

/** Una lista paginada que se recorre de a una página por vez (como el scroll del listado). */
function lector(sub: string, filtro: Filtro, limite: number) {
  let cursor: unknown = null;
  let fin = false;
  const ids: string[] = [];
  return {
    ids,
    get fin() {
      return fin;
    },
    async siguiente() {
      if (fin) return;
      const p = await vista(sub, filtro, cursor, limite);
      ids.push(...p.filas.map((f) => f.id));
      cursor = p.siguiente;
      fin = !p.siguiente;
    },
  };
}

/**
 * 200 alumnos del coach. Nombres repetidos de a cuatro («Alumno 000» … «Alumno 049»), para que el
 * desempate por id del keyset quede en los bordes de página. Por resto de n:
 *   n % 10 = 0 → de baja; n % 7 = 0 → cuota vencida (cobro vencido); n % 5 = 0 → sin entrenar 30 días;
 *   n % 3 = 0 → BOXEO, si no FUNCIONAL.
 */
function seed(): string {
  const alumnos: string[] = [];
  const contratos: string[] = [];
  const cobros: string[] = [];
  for (let n = 1; n <= N; n++) {
    const baja = n % 10 === 0;
    const entreno = n % 5 === 0 ? "now() - interval '30 days'" : "now() - interval '1 day'";
    const nombre = `Alumno ${String(Math.floor(n / 4)).padStart(3, "0")}`;
    alumnos.push(
      `('${id(n)}', 'g${n}@t', '${nombre}', 'ALUMNO', '${COACH}', 'ACTIVA', ${entreno}, ` +
        `'${baja ? "BAJA_ADMINISTRATIVA" : "ACTIVO"}', ${baja ? `now() - interval '${n} hours'` : "NULL"}, now() - interval '60 days')`,
    );
    contratos.push(
      `('${id(n + 5000)}', '${id(n)}', 'PRESENCIAL', 'VIGENTE', 5, CURRENT_DATE - 60, CURRENT_DATE + 40, '${PLAN_MEM}', '${n % 3 === 0 ? "BOXEO" : "FUNCIONAL"}')`,
    );
    if (n % 7 === 0) {
      cobros.push(`('${id(n + 5000)}', '${id(n)}', date_trunc('month', CURRENT_DATE - 10)::date, 1000, CURRENT_DATE - 10, 'VENCIDO')`);
    }
  }
  return `
    INSERT INTO auth.users (id, email) VALUES ('${COACH}', 'gc1@t'), ('${SIN_PERMISO}', 'gc2@t'),
      ${Array.from({ length: N }, (_, i) => `('${id(i + 1)}', 'g${i + 1}@t')`).join(", ")};
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, acceso_financiero) VALUES
      ('${COACH}', 'gc1@t', 'Coach Gestion', 'ENTRENADOR', true),
      ('${SIN_PERMISO}', 'gc2@t', 'Coach Sinpermiso', 'ENTRENADOR', false)
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, nombre_completo = EXCLUDED.nombre_completo, acceso_financiero = EXCLUDED.acceso_financiero;
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia, ultimo_entreno_at, estado_cuenta, fecha_baja, created_at)
    VALUES ${alumnos.join(",\n")}
    ON CONFLICT (id) DO UPDATE SET nombre_completo = EXCLUDED.nombre_completo, rol = EXCLUDED.rol,
      profesor_asignado_id = EXCLUDED.profesor_asignado_id, estado_membresia = EXCLUDED.estado_membresia,
      ultimo_entreno_at = EXCLUDED.ultimo_entreno_at, estado_cuenta = EXCLUDED.estado_cuenta, fecha_baja = EXCLUDED.fecha_baja,
      created_at = EXCLUDED.created_at;
    UPDATE public.perfiles SET profesor_apoyo_id = '${SIN_PERMISO}' WHERE profesor_asignado_id = '${COACH}';
    INSERT INTO public.planes_membresia (id, nombre, limite_semanal, cantidad_actividades, duracion_meses, precio) VALUES
      ('${PLAN_MEM}', 'Funcional 2x gestion', 2, 1, 1, 30000);
    INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, estado, dia_vencimiento, fecha_inicio, fecha_fin, plan_membresia_id, actividad)
    VALUES ${contratos.join(",\n")};
    INSERT INTO public.cobros (contratacion_id, alumno_id, periodo, monto, fecha_vencimiento, estado)
    VALUES ${cobros.join(",\n")};
    ANALYZE;
  `;
}

const todos = Array.from({ length: N }, (_, i) => i + 1);
const ids = (pred: (n: number) => boolean) => todos.filter(pred).map(id);
const deBaja = (n: number) => n % 10 === 0;
const debe = (n: number) => n % 7 === 0;
const inactivo = (n: number) => !deBaja(n) && n % 5 === 0;
const boxeo = (n: number) => n % 3 === 0;
const ordenar = (xs: string[]) => [...xs].sort();

describe("GOZS-1502 · Gestión de alumnos sobre vista_alumnos", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(seed());
  });

  it("filtro «Debe»: solo alumnos con cuota vencida, y cada fila trae su cuota y modalidad", async () => {
    const p = await vista(COACH, { pestana: "activos", cuota: "debe" }, null, 100);
    expect(ordenar(p.filas.map((f) => f.id))).toEqual(ordenar(ids((n) => !deBaja(n) && debe(n))));
    expect(p.filas.length).toBeGreaterThan(0);
    expect(new Set(p.filas.map((f) => f.cuota))).toEqual(new Set(["VENCIDA"]));
    const boxeador = p.filas.find((f) => f.id === id(21))!;
    expect(boxeador.actividades).toEqual(["BOXEO"]);
    expect((await contar(COACH, { pestana: "activos" })).debe).toBe(p.filas.length);
  });

  it("sin acceso financiero, «Debe» no devuelve filas y la cuota de cada fila viaja vacía", async () => {
    expect((await vista(SIN_PERMISO, { pestana: "activos", cuota: "debe" })).filas).toEqual([]);
    const p = await vista(SIN_PERMISO, { pestana: "activos" }, null, 20);
    expect(p.filas.every((f) => f.cuota === null)).toBe(true);
  });

  it("un alumno dado de baja aparece en Bajas y no en Activos", async () => {
    const recorrer = async (filtro: Filtro) => {
      const l = lector(COACH, filtro, 100);
      while (!l.fin) await l.siguiente();
      return l.ids;
    };
    const activos = await recorrer({ pestana: "activos" });
    const bajas = await recorrer({ pestana: "baja" });
    expect(activos).not.toContain(id(10));
    expect(bajas).toContain(id(10));
    expect(ordenar(bajas)).toEqual(ordenar(ids(deBaja)));
    expect(ordenar(activos)).toEqual(ordenar(ids((n) => !deBaja(n))));
  });

  it("pestaña Inactivos: no dados de baja que no entrenan hace 7+ días; nunca un dado de baja", async () => {
    const l = lector(COACH, { pestana: "inactivos" }, 100);
    while (!l.fin) await l.siguiente();
    expect(ordenar(l.ids)).toEqual(ordenar(ids(inactivo)));
    expect(l.ids).not.toContain(id(10)); // de baja y sin entrenar
    expect((await contar(COACH, { pestana: "inactivos" })).inactivos).toBe(l.ids.length);
  });

  it("TRAMPA: con 200 alumnos, scroll y cambios de filtro en el medio no repiten ni saltean alumnos", async () => {
    const filtros: Array<[Filtro, (n: number) => boolean]> = [
      [{ pestana: "activos" }, (n) => !deBaja(n)],
      [{ pestana: "activos", cuota: "debe" }, (n) => !deBaja(n) && debe(n)],
      [{ pestana: "activos", actividad: "BOXEO" }, (n) => !deBaja(n) && boxeo(n)],
      [{ pestana: "inactivos" }, inactivo],
      [{ pestana: "baja" }, deBaja],
      [{ pestana: "activos", q: "alumno 01" }, (n) => !deBaja(n) && Math.floor(n / 4) >= 10 && Math.floor(n / 4) <= 19],
    ];
    // Páginas de 7 (nombres repetidos de a 4 caen en el borde): se alterna una página de cada filtro,
    // como quien hace scroll, cambia de filtro, vuelve al anterior y sigue bajando.
    const lectores = filtros.map(([f]) => lector(COACH, f, 7));
    while (lectores.some((l) => !l.fin)) {
      for (const l of lectores) await l.siguiente();
    }
    filtros.forEach(([filtro, pred], i) => {
      const vistos = lectores[i]!.ids;
      const contexto = JSON.stringify(filtro);
      expect(new Set(vistos).size, `${contexto}: sin repetidos`).toBe(vistos.length);
      expect(ordenar(vistos), `${contexto}: sin salteados`).toEqual(ordenar(ids(pred)));
    });
    // Y el orden por nombre es estable entre tamaños de página distintos.
    const enUna = (await vista(COACH, { pestana: "activos" }, null, 100)).filas.map((f) => f.id);
    expect(lectores[0]!.ids.slice(0, 100)).toEqual(enUna);
  }, 60_000);

  it("un filtro de gestión fuera de la lista se rechaza en el borde", async () => {
    await expect(vista(COACH, { pestana: "inactivo" as never })).rejects.toThrow(/filtro inválido: pestana/);
    await expect(contar(COACH, { cuota: "morosos" })).rejects.toThrow(/filtro inválido: cuota/);
  });
});
