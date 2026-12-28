import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";
import { alumnoTieneActividad, type FiltroActividad } from "@/lib/alumno-actividades";
import { esAlumnoNuevo } from "@/lib/alumno-nuevo";
import { compararBajaMasReciente, estaDeBaja } from "@/lib/baja-alumno";
import { claveDia } from "@/lib/clases";
import { puedeVerFinanzas } from "@/lib/entrenador-apoyo";
import { mapaEstadoCobros, resolverEstadoCuotaDirectorio } from "@/lib/estado-cuota-directorio";
import { esAlumnoInactivo } from "@/lib/gestion-alumnos";
import { superaDiasSinEntrenar } from "@/lib/sin-entrenar";

// GOZS-1445 (T-21a, decisión (a) del PM): los filtros del directorio de Alumnos (pestaña, cuota,
// actividad, «sin entrenar» y búsqueda) y sus contadores corren en la base. Paridad: para cada
// combinación, `vista_alumnos` y `contar_alumnos` dan las mismas filas y números que los predicados
// del cliente aplicados al dataset del layout (`obtener_dataset_studio`).

const COACH = "00000000-0000-0000-0000-0000000f1c01";
const SIN_PERMISO = "00000000-0000-0000-0000-0000000f1c02";
const PLAN_MEM = "00000000-0000-0000-0000-0000000f1e01";
const PLAN_LIBRE = "00000000-0000-0000-0000-0000000f1e02";

const id = (n: number) => `0f1a0000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const PENDIENTE_LEJOS = id(900); // «Zz Pendiente»: fuera de la primera página por nombre.
const BAJA_A = id(901);
const BAJA_B = id(902);
const BAJA_HOY = id(903);

type Fila = { id: string; nombre_completo: string; fecha_baja: string | null };
type Pagina = { filas: Fila[]; siguiente: Record<string, string> | null };
type Conteo = { todos: number; al_dia: number; pendiente: number; debe: number; nuevos: number; activos: number; inactivos: number; baja: number };
type Filtro = { q?: string; pestana?: "activos" | "baja" | "inactivos"; cuota?: "al_dia" | "pendiente" | "nuevos" | "debe"; actividad?: string; sin_entrenar?: boolean };

let db: PGlite;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

async function vista(sub: string, filtro: Filtro, cursor: unknown = null, limite = 100): Promise<Pagina> {
  const r = await como<{ v: Pagina }>(sub, `SELECT public.vista_alumnos($1::jsonb, $2::int, $3::jsonb) AS v`, [
    cursor === null ? null : JSON.stringify(cursor),
    limite,
    JSON.stringify(filtro),
  ]);
  return r.rows[0]!.v;
}

async function recorrer(sub: string, filtro: Filtro, limite = 100): Promise<string[]> {
  const ids: string[] = [];
  let cursor: unknown = null;
  for (let i = 0; i < 500; i++) {
    const p = await vista(sub, filtro, cursor, limite);
    ids.push(...p.filas.map((f) => f.id));
    if (!p.siguiente) return ids;
    cursor = p.siguiente;
  }
  throw new Error("la paginación no termina");
}

async function contar(sub: string, filtro: Filtro): Promise<Conteo> {
  const r = await como<{ c: Conteo }>(sub, `SELECT public.contar_alumnos($1::jsonb) AS c`, [JSON.stringify(filtro)]);
  return r.rows[0]!.c;
}

// Alumnos del seed: [n, nombre, extra SQL de perfil, contratación, cobros, actividades explícitas]
function seed(): string {
  const hoy = "CURRENT_DATE";
  const alumnos: string[] = [];
  const contratos: string[] = [];
  const cobros: string[] = [];
  const actividades: string[] = [];
  const planes: string[] = [];
  const casos: Array<{
    n: number;
    nombre: string;
    perfil?: { creado?: string; entreno?: string | null; baja?: string | null; membresia?: string };
    contrato?: { estado: string; fin: string; tipo?: string; actividad?: string | null; plan?: string | null };
    cobro?: { estado: string; vence: string };
    explicitas?: string[];
    planActivo?: string;
  }> = [
    { n: 1, nombre: "Ana Aldia", contrato: { estado: "VIGENTE", fin: `${hoy} + 40`, actividad: "FUNCIONAL", plan: PLAN_MEM } },
    { n: 2, nombre: "Beto Vencido", contrato: { estado: "VIGENTE", fin: `${hoy} + 40`, actividad: "BOXEO", plan: PLAN_MEM }, cobro: { estado: "PENDIENTE", vence: `${hoy} - 5` } },
    { n: 3, nombre: "Caro Pendiente", contrato: { estado: "VIGENTE", fin: `${hoy} + 40`, actividad: "FUNCIONAL", plan: PLAN_MEM }, cobro: { estado: "PENDIENTE", vence: `${hoy} + 5` } },
    { n: 4, nombre: "Dani Pausa", contrato: { estado: "EN_PAUSA", fin: `${hoy} + 40`, actividad: "BOXEO", plan: PLAN_MEM } },
    { n: 5, nombre: "Eli Sinplan", perfil: { creado: "now() - interval '400 days'", entreno: "now() - interval '1 day'" } },
    { n: 6, nombre: "Fede Nuevo", perfil: { creado: "now() - interval '3 days'" }, planActivo: "Fuerza inicial" },
    { n: 7, nombre: "Gise Explicita", contrato: { estado: "VIGENTE", fin: `${hoy} + 40`, actividad: "FUNCIONAL", plan: PLAN_MEM }, explicitas: ["BOXEO"] },
    { n: 8, nombre: "Hugo Online", contrato: { estado: "VIGENTE", fin: `${hoy} + 40`, tipo: "ASESORIA_ONLINE", actividad: null, plan: null } },
    { n: 9, nombre: "Ines Libre", contrato: { estado: "VIGENTE", fin: `${hoy} + 40`, actividad: null, plan: PLAN_LIBRE } },
    { n: 10, nombre: "Juan Contratovencido", contrato: { estado: "VENCIDA", fin: `${hoy} - 3`, actividad: "FUNCIONAL", plan: PLAN_MEM } },
    { n: 11, nombre: "Kari Renovacion", contrato: { estado: "PENDIENTE_RENOVACION", fin: `${hoy} + 40`, actividad: "BOXEO", plan: PLAN_MEM } },
    { n: 12, nombre: "Lalo Porvencer", contrato: { estado: "VIGENTE", fin: `${hoy} + 2`, actividad: "FUNCIONAL", plan: PLAN_MEM } },
    { n: 13, nombre: "Mora Pagado", contrato: { estado: "VIGENTE", fin: `${hoy} + 40`, actividad: "FUNCIONAL", plan: PLAN_MEM }, cobro: { estado: "PAGADO", vence: `${hoy} - 20` } },
    { n: 14, nombre: "Nico Entrena", perfil: { entreno: "now() - interval '2 days'" }, contrato: { estado: "VIGENTE", fin: `${hoy} + 40`, actividad: "BOXEO", plan: PLAN_MEM } },
    { n: 15, nombre: "Ole Inactivo", perfil: { membresia: "INACTIVA" } },
    // QA ronda 1: bordes del CASE de v_estado_alumno que repite private.datos_directorio.
    { n: 16, nombre: "Tito Vigentevencido", contrato: { estado: "VIGENTE", fin: `${hoy} - 1`, actividad: "FUNCIONAL", plan: PLAN_MEM } },
    { n: 17, nombre: "Uma Pausavencida", contrato: { estado: "EN_PAUSA", fin: `${hoy} - 5`, actividad: "BOXEO", plan: PLAN_MEM } },
    { n: 18, nombre: "Vale Vencehoy", contrato: { estado: "VIGENTE", fin: `${hoy} + 40`, actividad: "FUNCIONAL", plan: PLAN_MEM }, cobro: { estado: "PENDIENTE", vence: `${hoy}` } },
    { n: 905, nombre: "Wen Bajavencida", perfil: { baja: "'2026-10-01T10:00:00Z'" }, contrato: { estado: "VIGENTE", fin: `${hoy} - 10`, actividad: "FUNCIONAL", plan: PLAN_MEM }, cobro: { estado: "VENCIDO", vence: `${hoy} - 30` } },
    { n: 901, nombre: "Pia Baja", perfil: { baja: "'2026-11-01T10:00:00Z'" }, contrato: { estado: "VIGENTE", fin: `${hoy} + 40`, actividad: "FUNCIONAL", plan: PLAN_MEM } },
    { n: 902, nombre: "Quique Baja", perfil: { baja: "'2026-11-01T10:00:00Z'" } },
    { n: 903, nombre: "Rita Bajahoy", perfil: { baja: "NULL" } },
    { n: 904, nombre: "Santi Baja", perfil: { baja: "'2026-12-01T10:00:00Z'", creado: "now() - interval '10 days'" } },
    { n: 900, nombre: "Zz Pendiente", contrato: { estado: "VIGENTE", fin: `${hoy} + 40`, actividad: "FUNCIONAL", plan: PLAN_MEM }, cobro: { estado: "VENCIDO", vence: `${hoy} - 40` } },
  ];
  // Relleno: 60 alumnos al día que empujan a «Zz Pendiente» fuera de la primera página.
  for (let n = 100; n < 160; n++) {
    casos.push({ n, nombre: `Relleno ${n}`, perfil: { entreno: "now()" }, contrato: { estado: "VIGENTE", fin: `${hoy} + 40`, actividad: "FUNCIONAL", plan: PLAN_MEM } });
  }

  for (const c of casos) {
    const baja = c.perfil?.baja !== undefined;
    alumnos.push(
      `('${id(c.n)}', 'f${c.n}@t', '${c.nombre}', 'ALUMNO', '${COACH}', '${c.perfil?.membresia ?? "ACTIVA"}', ` +
        `${c.perfil?.creado ?? "now() - interval '200 days'"}, ${c.perfil?.entreno === undefined ? "NULL" : c.perfil.entreno ?? "NULL"}, ` +
        `'${baja ? "BAJA_ADMINISTRATIVA" : "ACTIVO"}', ${baja ? c.perfil!.baja : "NULL"})`,
    );
    if (c.contrato) {
      const k = c.contrato;
      contratos.push(
        `('${id(c.n + 5000)}', '${id(c.n)}', '${k.tipo ?? "PRESENCIAL"}', '${k.estado}', 5, ${hoy} - 60, ${k.fin}, ` +
          `${k.plan ? `'${k.plan}'` : "NULL"}, ${k.actividad ? `'${k.actividad}'` : "NULL"})`,
      );
      if (c.cobro) {
        cobros.push(
          `('${id(c.n + 5000)}', '${id(c.n)}', date_trunc('month', ${c.cobro.vence})::date, 1000, ${c.cobro.vence}, '${c.cobro.estado}')`,
        );
      }
    }
    for (const a of c.explicitas ?? []) actividades.push(`('${id(c.n)}', '${a}', 2, false)`);
    if (c.planActivo) planes.push(`('${COACH}', '${id(c.n)}', '${c.planActivo}', 'ACTIVO')`);
  }
  return `
    INSERT INTO auth.users (id, email) VALUES ('${COACH}', 'fc1@t'), ('${SIN_PERMISO}', 'fc2@t'),
      ${casos.map((c) => `('${id(c.n)}', 'f${c.n}@t')`).join(", ")};
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, acceso_financiero) VALUES
      ('${COACH}', 'fc1@t', 'Coach Filtros', 'ENTRENADOR', true),
      ('${SIN_PERMISO}', 'fc2@t', 'Coach Sinpermiso', 'ENTRENADOR', false)
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, nombre_completo = EXCLUDED.nombre_completo, acceso_financiero = EXCLUDED.acceso_financiero;
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia, created_at, ultimo_entreno_at, estado_cuenta, fecha_baja)
    VALUES ${alumnos.join(",\n")}
    ON CONFLICT (id) DO UPDATE SET nombre_completo = EXCLUDED.nombre_completo, rol = EXCLUDED.rol,
      profesor_asignado_id = EXCLUDED.profesor_asignado_id, estado_membresia = EXCLUDED.estado_membresia,
      created_at = EXCLUDED.created_at, ultimo_entreno_at = EXCLUDED.ultimo_entreno_at,
      estado_cuenta = EXCLUDED.estado_cuenta, fecha_baja = EXCLUDED.fecha_baja;
    -- El auxiliar sin permiso financiero apoya a los mismos alumnos.
    UPDATE public.perfiles SET profesor_apoyo_id = '${SIN_PERMISO}' WHERE profesor_asignado_id = '${COACH}';
    INSERT INTO public.planes_membresia (id, nombre, limite_semanal, cantidad_actividades, duracion_meses, precio) VALUES
      ('${PLAN_MEM}', 'Funcional 3x', 3, 1, 1, 30000),
      ('${PLAN_LIBRE}', 'Pase libre filtros', NULL, 2, 1, 45000);
    INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, estado, dia_vencimiento, fecha_inicio, fecha_fin, plan_membresia_id, actividad)
    VALUES ${contratos.join(",\n")};
    INSERT INTO public.cobros (contratacion_id, alumno_id, periodo, monto, fecha_vencimiento, estado)
    VALUES ${cobros.join(",\n")};
    INSERT INTO public.alumno_actividades (alumno_id, actividad, veces_por_semana, pase_libre) VALUES ${actividades.join(", ")};
    INSERT INTO public.planes_entrenamiento (profesor_id, alumno_id, nombre, estado) VALUES ${planes.join(", ")};
    ANALYZE;
  `;
}

type Dataset = {
  rol: string;
  acceso_financiero: boolean;
  alumnos: Array<Record<string, unknown> & { id: string; nombre_completo: string; email: string | null; created_at: string; fecha_baja: string | null; rol: string; estado_membresia: string; ultimo_entreno_at: string | null; estado_cuenta: string }>;
  planes: Array<{ alumno_id: string | null; estado: string; nombre: string }>;
  alumno_actividades: unknown[];
  contrataciones: unknown[];
  cobros: Array<{ alumno_id: string; estado: string; fecha_vencimiento: string }>;
  estados_alumno: Array<{ alumno_id: string; al_dia: boolean | null; estado: string | null }>;
};

/** Lo que mostraba el cliente para un filtro, con sus predicados actuales sobre el dataset. */
function cliente(d: Dataset, viewer: string, filtro: Filtro) {
  const ahora = Date.now();
  const cobros = mapaEstadoCobros(
    d.cobros.map((c) => ({ alumnoId: c.alumno_id, estado: c.estado, fechaVencimiento: c.fecha_vencimiento })),
    claveDia(new Date()),
  );
  const estados = new Map(d.estados_alumno.map((e) => [e.alumno_id, e]));
  const financiero = puedeVerFinanzas({ userId: viewer, rol: d.rol, accesoFinanciero: d.acceso_financiero });
  const cuota = (a: Dataset["alumnos"][number]) => resolverEstadoCuotaDirectorio(a as never, cobros, estados, ahora);
  const q = (filtro.q ?? "").trim().toLowerCase();
  const sinPestana = d.alumnos.filter((a) => {
    const plan = d.planes.find((p) => p.alumno_id === a.id && p.estado === "ACTIVO");
    const matchQ =
      !q || a.nombre_completo.toLowerCase().includes(q) || (a.email?.toLowerCase().includes(q) ?? false) || (plan?.nombre.toLowerCase().includes(q) ?? false);
    const matchSin =
      !filtro.sin_entrenar ||
      (a.rol === "ALUMNO" && a.estado_membresia === "ACTIVA" && superaDiasSinEntrenar(a, ahora));
    const matchAct = alumnoTieneActividad({
      alumnoId: a.id,
      actividad: (filtro.actividad ?? "TODAS") as FiltroActividad,
      alumnoActividades: d.alumno_actividades as never,
      contrataciones: d.contrataciones as never,
      planes: d.planes as never,
      alumno: a as never,
    });
    return matchQ && matchSin && matchAct;
  });
  const enCuota = (a: Dataset["alumnos"][number]) =>
    !filtro.cuota ||
    (filtro.cuota === "al_dia" && financiero && cuota(a) === "AL_DIA") ||
    (filtro.cuota === "pendiente" && financiero && ["PENDIENTE", "VENCIDA"].includes(cuota(a))) ||
    (filtro.cuota === "debe" && financiero && cuota(a) === "VENCIDA") ||
    (filtro.cuota === "nuevos" && esAlumnoNuevo(a.created_at, ahora));
  // GOZS-1502: «Inactivos» = no dado de baja y membresía no activa o sin entrenar 7+ días.
  const inactivo = (a: Dataset["alumnos"][number]) => esAlumnoInactivo(a as never, ahora);
  const enPestana = (a: Dataset["alumnos"][number]) =>
    !filtro.pestana ||
    (filtro.pestana === "inactivos" ? inactivo(a) : (filtro.pestana === "baja") === estaDeBaja(a as never));
  // De baja: la más reciente primero; a igual fecha, id descendente (desempate del keyset).
  const filas = sinPestana.filter((a) => enCuota(a) && enPestana(a));
  if (filtro.pestana === "baja") {
    filas.sort((a, b) => b.id.localeCompare(a.id)).sort((a, b) => compararBajaMasReciente(a, b));
  }
  const conPestana = sinPestana.filter(enPestana);
  return {
    ids: filas.map((a) => a.id),
    conteo: {
      todos: conPestana.length,
      al_dia: conPestana.filter((a) => financiero && cuota(a) === "AL_DIA").length,
      pendiente: conPestana.filter((a) => financiero && ["PENDIENTE", "VENCIDA"].includes(cuota(a))).length,
      debe: conPestana.filter((a) => financiero && cuota(a) === "VENCIDA").length,
      nuevos: conPestana.filter((a) => esAlumnoNuevo(a.created_at, ahora)).length,
      // Inicio (20261231241000): membresía activa sin rutina activa.
      sin_rutina: conPestana.filter(
        (a) => a.estado_membresia === "ACTIVA" && !d.planes.some((p) => p.alumno_id === a.id && p.estado === "ACTIVO"),
      ).length,
      // GOZS-1672: las pestañas cuentan el total, sin el chip de cuota.
      activos: sinPestana.filter((a) => !estaDeBaja(a as never)).length,
      inactivos: sinPestana.filter(inactivo).length,
      baja: sinPestana.filter((a) => estaDeBaja(a as never)).length,
    },
    estados: d.alumnos.map(cuota),
  };
}

async function dataset(sub: string): Promise<Dataset> {
  const r = await como<{ d: Dataset }>(
    sub,
    `WITH yo AS (
       SELECT rol::text AS rol,
              (rol = 'ADMIN' OR (rol IS DISTINCT FROM 'ALUMNO' AND public.tiene_acceso_financiero())) AS acceso_financiero
       FROM public.perfiles WHERE id = auth.uid()
     ),
     al AS (
       SELECT p.id, p.nombre_completo, p.email, p.rol::text AS rol, p.estado_membresia::text AS estado_membresia,
              p.estado_cuenta::text AS estado_cuenta, p.fecha_baja, p.fecha_vencimiento_cuota,
              p.ultimo_entreno_at, p.created_at, p.profesor_asignado_id, p.profesor_apoyo_id
       FROM public.perfiles p, yo
       WHERE public.es_alumno(p.rol, p.tambien_entrena)
         AND (
           yo.rol = 'ADMIN'
           OR (yo.rol = 'ENTRENADOR' AND (p.profesor_asignado_id = auth.uid() OR p.profesor_apoyo_id = auth.uid()))
           OR (yo.rol = 'ALUMNO' AND p.id = auth.uid())
         )
       ORDER BY p.nombre_completo, p.id
     )
     SELECT jsonb_build_object(
       'rol', (SELECT rol FROM yo),
       'acceso_financiero', (SELECT acceso_financiero FROM yo),
       'alumnos', COALESCE((SELECT jsonb_agg(to_jsonb(al)) FROM al), '[]'::jsonb),
       'planes', COALESCE((SELECT jsonb_agg(to_jsonb(pl) ORDER BY pl.created_at DESC) FROM public.planes_entrenamiento pl WHERE pl.alumno_id IN (SELECT id FROM al)), '[]'::jsonb),
       'alumno_actividades', COALESCE((SELECT jsonb_agg(to_jsonb(aa) ORDER BY aa.created_at ASC) FROM public.alumno_actividades aa WHERE aa.alumno_id IN (SELECT id FROM al)), '[]'::jsonb),
       'contrataciones', COALESCE((SELECT jsonb_agg(to_jsonb(ct) ORDER BY ct.created_at DESC) FROM public.contrataciones ct WHERE ct.alumno_id IN (SELECT id FROM al) AND (SELECT acceso_financiero FROM yo)), '[]'::jsonb),
       'cobros', COALESCE((SELECT jsonb_agg(to_jsonb(cb) ORDER BY cb.fecha_vencimiento DESC) FROM public.cobros cb WHERE cb.alumno_id IN (SELECT id FROM al) AND (SELECT acceso_financiero FROM yo)), '[]'::jsonb),
       'estados_alumno', COALESCE((SELECT jsonb_agg(to_jsonb(ea) ORDER BY ea.alumno_id ASC) FROM public.v_estado_alumno ea WHERE ea.alumno_id IN (SELECT id FROM al) AND (SELECT acceso_financiero FROM yo)), '[]'::jsonb)
     ) AS d`,
  );
  return r.rows[0]!.d;
}

describe("GOZS-1445 · filtros y contadores del directorio en la base", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(seed());
  });

  it("el seed cubre todos los estados de cuota del cliente", async () => {
    const d = await dataset(COACH);
    const estados = new Set(cliente(d, COACH, {}).estados);
    expect([...estados].sort()).toEqual(["AL_DIA", "EN_PAUSA", "PENDIENTE", "SIN_PLAN", "VENCIDA"]);
  });

  it("PARIDAD: cada chip, pestaña, actividad y «sin entrenar» da las mismas filas y conteos que el cliente", async () => {
    for (const viewer of [COACH, SIN_PERMISO]) {
      const d = await dataset(viewer);
      for (const pestana of ["activos", "baja", "inactivos"] as const)
        for (const cuota of [undefined, "al_dia", "pendiente", "nuevos", "debe"] as const)
          for (const actividad of [undefined, "FUNCIONAL", "BOXEO", "RUTINAS"])
            for (const sin_entrenar of [false, true])
              for (const q of [undefined, "fuerza", "ba"]) {
                const filtro: Filtro = { pestana, cuota, actividad, sin_entrenar, q };
                const esperado = cliente(d, viewer, filtro);
                const contexto = JSON.stringify({ viewer, filtro });
                expect(await recorrer(viewer, filtro, 7), contexto).toEqual(esperado.ids);
                expect(await contar(viewer, filtro), contexto).toEqual(esperado.conteo);
              }
    }
  }, 120_000);

  it("GOZS-1672: ninguno de los 8 contadores depende del chip de cuota; búsqueda y actividad sí los cambian", async () => {
    for (const viewer of [COACH, SIN_PERMISO])
      for (const pestana of ["activos", "inactivos", "baja"] as const) {
        const total = await contar(viewer, { pestana });
        for (const cuota of ["al_dia", "pendiente", "nuevos", "debe"] as const)
          expect(await contar(viewer, { pestana, cuota }), `${viewer} ${pestana} ${cuota}`).toEqual(total);
      }
    const total = await contar(COACH, { pestana: "activos", cuota: "debe" });
    expect(total.activos).toBeGreaterThan(total.debe);
    expect((await contar(COACH, { pestana: "activos", cuota: "debe", q: "fuerza" })).activos).toBeLessThan(total.activos);
    expect((await contar(COACH, { pestana: "activos", cuota: "debe", actividad: "BOXEO" })).activos).toBeLessThan(total.activos);
  });

  it("GOZS-1672: `contar_alumnos` conserva SECURITY INVOKER, search_path, permisos y la regla de GOZS-1570", async () => {
    const { rows } = await db.query(
      `SELECT p.prosecdef AS definer, p.provolatile AS vol, p.proconfig AS config, p.prosrc ~ 'GREATEST' AS regla_1570,
              has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') AS autenticado
       FROM pg_proc p WHERE p.oid = 'public.contar_alumnos(jsonb)'::regprocedure`,
    );
    expect(rows).toEqual([{ definer: false, vol: "s", config: ['search_path=""'], regla_1570: true, anon: false, autenticado: true }]);
  });

  it("TRAMPA chips: un alumno con pago pendiente fuera de la primera página aparece con el chip y suma en el contador", async () => {
    const primera = await vista(COACH, { pestana: "activos" }, null, 50);
    expect(primera.filas.map((f) => f.id)).not.toContain(PENDIENTE_LEJOS);
    expect(primera.siguiente).not.toBeNull();

    const conChip = await recorrer(COACH, { pestana: "activos", cuota: "pendiente" }, 50);
    expect(conChip).toContain(PENDIENTE_LEJOS);
    const conteo = await contar(COACH, { pestana: "activos" });
    expect(conteo.pendiente).toBe(conChip.length);
    expect(conteo.pendiente).toBeGreaterThanOrEqual(4);
  });

  it("sin permiso financiero, los chips de cuota no devuelven filas ni cuentan (como el cliente)", async () => {
    expect(await recorrer(SIN_PERMISO, { pestana: "activos", cuota: "pendiente" })).toEqual([]);
    const c = await contar(SIN_PERMISO, { pestana: "activos" });
    expect([c.al_dia, c.pendiente]).toEqual([0, 0]);
    expect(c.todos).toBeGreaterThan(60);
  });

  it("TRAMPA baja: dos bajas con la misma fecha en el borde de una página no se repiten ni se pierden", async () => {
    const ids = await recorrer(COACH, { pestana: "baja" }, 1);
    // La baja sin fecha la fecha el trigger de perfiles con la hora del alta de baja (hoy): va
    // primero; luego 904 (diciembre) y las dos del 1/11 por id descendente.
    expect(ids).toEqual([BAJA_HOY, id(904), BAJA_B, BAJA_A, id(905)]);
    const p1 = await vista(COACH, { pestana: "baja" }, null, 2);
    const p2 = await vista(COACH, { pestana: "baja" }, null, 3);
    expect(p2.siguiente).toEqual({ orden: "baja", fecha_baja: expect.stringMatching(/^2026-11-01/), id: BAJA_B });
    expect(p1.filas.map((f) => f.id)).toEqual([BAJA_HOY, id(904)]);
  });

  it("un cursor de una pestaña usado en la otra se rechaza", async () => {
    const activos = await vista(COACH, { pestana: "activos" }, null, 2);
    const baja = await vista(COACH, { pestana: "baja" }, null, 2);
    await expect(vista(COACH, { pestana: "baja" }, activos.siguiente, 2)).rejects.toThrow(/cursor/);
    await expect(vista(COACH, { pestana: "activos" }, baja.siguiente, 2)).rejects.toThrow(/cursor/);
    await expect(vista(COACH, { pestana: "baja" }, { orden: "baja", fecha_baja: "no-es-fecha", id: BAJA_A }, 2)).rejects.toThrow(/cursor/);
  });

  it("un filtro fuera de la lista se rechaza en el borde (no se ignora)", async () => {
    await expect(vista(COACH, { pestana: "todas" as never })).rejects.toThrow(/filtro inválido: pestana/);
    await expect(contar(COACH, { cuota: "morosos" as never })).rejects.toThrow(/filtro inválido: cuota/);
    await expect(contar(COACH, { actividad: "YOGA" })).rejects.toThrow(/filtro inválido: actividad/);
  });

  it("las lecturas de perfiles por llamada no crecen con la cantidad de alumnos (RLS por conjuntos una vez por consulta)", async () => {
    const lecturas = async () =>
      (
        await db.query<{ n: number }>(
          `SELECT (seq_scan + idx_scan)::int AS n FROM pg_stat_user_tables WHERE relid = 'public.perfiles'::regclass`,
        )
      ).rows[0]!.n;
    await db.exec(`SET stats_fetch_consistency = none`);
    const medir = async (fn: () => Promise<unknown>) => {
      await db.query(`SELECT pg_stat_force_next_flush()`);
      const antes = await lecturas();
      await fn();
      await db.query(`SELECT pg_stat_force_next_flush()`);
      return (await lecturas()) - antes;
    };
    // Con una sentencia por alumno eran más de 1000 lecturas por llamada con 80 alumnos. Con el doble
    // de alumnos, la cantidad de lecturas tiene que quedar igual.
    const llamar = async () => {
      await contar(COACH, { pestana: "activos", actividad: "BOXEO" });
      await vista(COACH, { pestana: "activos", cuota: "pendiente" }, null, 50);
    };
    const con80 = await medir(llamar);
    await db.exec(`
      INSERT INTO auth.users (id, email) SELECT ('0f1b0000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'x' || g || '@t' FROM generate_series(1, 80) g;
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id)
        SELECT ('0f1b0000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'x' || g || '@t', 'Extra ' || g, 'ALUMNO', '${COACH}'
        FROM generate_series(1, 80) g
      ON CONFLICT (id) DO UPDATE SET profesor_asignado_id = EXCLUDED.profesor_asignado_id, nombre_completo = EXCLUDED.nombre_completo;
      ANALYZE;
    `);
    const con160 = await medir(llamar);
    expect(con80).toBeLessThan(100);
    expect(con160).toBeLessThanOrEqual(con80 + 4);
  });
});
