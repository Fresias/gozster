import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";

const asignarSuscripcionYCobroMock = vi.hoisted(() => vi.fn());
const supabaseMock = vi.hoisted(() => ({ cliente: null as unknown }));

vi.mock("@/lib/reportar-error-app", () => ({ reportarErrorApp: vi.fn(async () => true) }));
vi.mock("@/services/cobros-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/cobros-service")>();
  return { ...actual, asignarSuscripcionYCobro: asignarSuscripcionYCobroMock };
});
vi.mock("@/lib/supabase/perezoso", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase/perezoso")>();
  return {
    ...actual,
    supabaseSiCargado: () => supabaseMock.cliente,
    obtenerSupabase: async () => supabaseMock.cliente,
  };
});
// SSR (React 19): el hook lee getState() en vez del snapshot inicial del servidor.
vi.mock("@/store/use-cobros-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/store/use-cobros-store")>();
  const real = actual.useCobrosStore;
  const hook = ((sel: (s: ReturnType<typeof real.getState>) => unknown) => sel(real.getState())) as unknown as typeof real;
  Object.assign(hook, real);
  return { ...actual, useCobrosStore: hook };
});
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

import {
  InviteStudentModal,
  persistirDatosPostAlta,
  type DatosPostAlta,
} from "@/components/coach/invite-student-modal";
import type { PlanMembresiaConVigencia } from "@/lib/planes";
import { sugerirPlanActividad } from "@/lib/plan-sugerido";
import { mapearCobrosDataset, mapearPlanesMembresia, useCobrosStore } from "@/store/use-cobros-store";
import { crearDbMigrada } from "./helpers/pglite-migrada";

const ALUMNO_ID = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f1584";
const PLAN_F2 = "00000000-0000-4000-8000-0000000f1582";
const PLAN_F4 = "00000000-0000-4000-8000-0000000f1584";
const PLAN_FL = "00000000-0000-4000-8000-0000000f158f";
const PLAN_B2 = "00000000-0000-4000-8000-0000000b1582";

function plan(id: string, nombre: string, limite: number | null, precio: number, duracion = 1): PlanMembresiaConVigencia {
  return mapearPlanesMembresia([
    {
      id,
      nombre,
      limite_semanal: limite,
      cantidad_actividades: 1,
      duracion_meses: duracion,
      precio,
      activo: true,
      notas: null,
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-01T00:00:00Z",
    },
  ])[0]!;
}

const F2 = plan(PLAN_F2, "Funcional x2", 2, 30000);
const F4 = plan(PLAN_F4, "Funcional x4", 4, 50000);
const FL = plan(PLAN_FL, "Funcional pase libre", null, 70000);
const B2 = plan(PLAN_B2, "Boxeo x2", 2, 28000);

/** Cliente Supabase falso: registra cada escritura y devuelve lo que se le indica. */
function clienteFalso(opts: { errorInsert?: string } = {}) {
  const escrituras: Array<{ tabla: string; op: string; valores: unknown; filtro?: [string, unknown] }> = [];
  const from = (tabla: string) => ({
    insert: (valores: Record<string, unknown>) => {
      escrituras.push({ tabla, op: "insert", valores });
      const res = opts.errorInsert
        ? { data: null, error: { message: opts.errorInsert } }
        : { data: { ...valores, created_at: "2026-12-18T00:00:00Z", updated_at: "2026-12-18T00:00:00Z" }, error: null };
      return Object.assign(Promise.resolve(res), { select: () => ({ single: async () => res }) });
    },
    update: (valores: unknown) => ({
      eq: async (col: string, val: unknown) => {
        escrituras.push({ tabla, op: "update", valores, filtro: [col, val] });
        return { error: null };
      },
    }),
  });
  return { escrituras, cliente: { from } };
}

const MANANA = (() => {
  const d = new Date();
  d.setDate(d.getDate() + 2);
  return d.toISOString().slice(0, 10);
})();

describe("GOZS-1584 · persistencia de planes en planes_membresia", () => {
  beforeEach(() => {
    useCobrosStore.setState({ planes: [], isLiveMode: true, error: null });
  });

  it("GIVEN modo real WHEN el coach crea un plan THEN se inserta en planes_membresia y lo que vuelve de la base queda en el store", async () => {
    const { escrituras, cliente } = clienteFalso();
    supabaseMock.cliente = cliente;
    const creado = await useCobrosStore.getState().crearPlan({
      nombre: "x2",
      actividad: "BOXEO",
      duracionMeses: 1,
      limiteSemanal: 2,
      precio: 28000,
      fechaVigencia: MANANA,
    });

    expect(escrituras).toHaveLength(1);
    expect(escrituras[0]).toMatchObject({
      tabla: "planes_membresia",
      op: "insert",
      valores: { nombre: "Boxeo x2", limite_semanal: 2, cantidad_actividades: 1, duracion_meses: 1, precio: 28000, activo: true },
    });
    expect(useCobrosStore.getState().planes.map((p) => p.id)).toEqual([creado.id]);
    // F5: la fila que vuelve de la base (sin columna de actividad) se sigue leyendo como Boxeo.
    expect(mapearPlanesMembresia([escrituras[0]!.valores as never])[0]!.actividad_tipo).toBe("BOXEO");
  });

  it("GIVEN la base rechaza el insert WHEN el coach crea un plan THEN falla con el motivo y el plan no aparece", async () => {
    supabaseMock.cliente = clienteFalso({ errorInsert: "permiso denegado" }).cliente;
    await expect(
      useCobrosStore.getState().crearPlan({
        nombre: "Funcional x3",
        actividad: "FUNCIONAL",
        duracionMeses: 1,
        limiteSemanal: 3,
        precio: 40000,
        fechaVigencia: MANANA,
      }),
    ).rejects.toThrow(/permiso denegado/);
    expect(useCobrosStore.getState().planes).toEqual([]);
  });

  it("GIVEN un plan guardado WHEN el coach lo edita con precio nuevo THEN guarda el precio en el historial (vigencia futura) y el resto en planes_membresia", async () => {
    const { escrituras, cliente } = clienteFalso();
    supabaseMock.cliente = cliente;
    useCobrosStore.setState({ planes: [F2] });
    await useCobrosStore.getState().modificarPlan({
      planId: PLAN_F2,
      nombre: "Funcional x2 mañana",
      precio: 33000,
      fechaVigencia: MANANA,
      limiteSemanal: 2,
      notas: "turno mañana",
    });
    expect(escrituras).toEqual([
      { tabla: "planes_membresia_precios", op: "insert", valores: { plan_membresia_id: PLAN_F2, precio: 33000, vigente_desde: MANANA } },
      expect.objectContaining({
        tabla: "planes_membresia",
        op: "update",
        filtro: ["id", PLAN_F2],
        valores: expect.objectContaining({ nombre: "Funcional x2 mañana", limite_semanal: 2, notas: "turno mañana" }),
      }),
    ]);
  });

  it("GIVEN modo demo WHEN se crea un plan THEN no escribe en la base", async () => {
    const { escrituras, cliente } = clienteFalso();
    supabaseMock.cliente = cliente;
    useCobrosStore.setState({ isLiveMode: false });
    await useCobrosStore.getState().crearPlan({
      nombre: "Funcional x2",
      actividad: "FUNCIONAL",
      duracionMeses: 1,
      limiteSemanal: 2,
      precio: 30000,
      fechaVigencia: MANANA,
    });
    expect(escrituras).toEqual([]);
  });
});

describe("GOZS-1584 · plan sugerido en el alta (exacto o inmediato superior)", () => {
  const planes = [F4, B2, FL, F2];

  it("GIVEN x2 y x4 WHEN elijo Funcional 2x THEN sugiere x2 ($30.000); con 3x sugiere x4 ($50.000)", () => {
    expect(sugerirPlanActividad(planes, "FUNCIONAL", { vecesPorSemana: 2, paseLibre: false })?.id).toBe(PLAN_F2);
    expect(sugerirPlanActividad(planes, "FUNCIONAL", { vecesPorSemana: 3, paseLibre: false })?.id).toBe(PLAN_F4);
    expect(sugerirPlanActividad(planes, "FUNCIONAL", { vecesPorSemana: 1, paseLibre: false })?.id).toBe(PLAN_F2);
  });

  it("GIVEN no hay frecuencia mayor WHEN elijo 5x THEN sugiere el pase libre de la actividad; sin pase libre, nada", () => {
    expect(sugerirPlanActividad(planes, "FUNCIONAL", { vecesPorSemana: 5, paseLibre: false })?.id).toBe(PLAN_FL);
    expect(sugerirPlanActividad(planes, "FUNCIONAL", { vecesPorSemana: null, paseLibre: true })?.id).toBe(PLAN_FL);
    expect(sugerirPlanActividad(planes, "BOXEO", { vecesPorSemana: 3, paseLibre: false })).toBeNull();
  });

  it("GIVEN dos planes x4 de distinta duración THEN prefiere el mensual", () => {
    const f4Trimestral = plan("00000000-0000-4000-8000-0000000f1543", "Funcional x4 trimestral", 4, 140000, 3);
    expect(sugerirPlanActividad([f4Trimestral, F4], "FUNCIONAL", { vecesPorSemana: 3, paseLibre: false })?.id).toBe(PLAN_F4);
  });

  it("GIVEN planes x2/x4 cargados WHEN se abre el alta (Funcional 2x por defecto) THEN el arancel muestra $30.000 editable y no hay chip $0", () => {
    useCobrosStore.setState({ planes });
    const html = renderToStaticMarkup(<InviteStudentModal isOpen={true} onClose={vi.fn()} onInvited={vi.fn()} />);
    const input = html.match(/<input[^>]*data-testid="alta-monto-suscripcion"[^>]*>/)?.[0] ?? "";
    expect(input).toContain('value="30000"');
    expect(input).not.toContain("readonly");
    expect(html).toContain("Plan sugerido: Funcional x2 · $30.000 (editable)");
    expect(html).not.toContain("$0 · Beca o prueba");
    expect(html).not.toContain('data-testid="alta-monto-chip-beca"');
    expect(html).toMatch(/<input[^>]*role="switch"[^>]*data-testid="alta-beca"/);
  });

  it("GIVEN no hay plan para la frecuencia THEN el arancel queda vacío y editable", () => {
    useCobrosStore.setState({ planes: [B2] });
    const html = renderToStaticMarkup(<InviteStudentModal isOpen={true} onClose={vi.fn()} onInvited={vi.fn()} />);
    const input = html.match(/<input[^>]*data-testid="alta-monto-suscripcion"[^>]*>/)?.[0] ?? "";
    expect(input).toContain('value=""');
    expect(html).toContain("Sin plan cargado para esta frecuencia");
  });
});

const BASE: DatosPostAlta = {
  alumnoId: ALUMNO_ID,
  alumnoNombre: "Alumno 1584",
  alumnoEmail: "a1584@test.local",
  alumnoTelefono: null,
  actividades: [
    { actividad: "FUNCIONAL", veces_por_semana: 2, pase_libre: false, sin_dias_fijos: false },
    { actividad: "BOXEO", veces_por_semana: 2, pase_libre: false, sin_dias_fijos: false },
  ],
  clasesFijas: [],
  monto: 58000,
  pagado: false,
  medioPago: "TRANSFERENCIA",
  nota: null,
  fechaPago: "2026-12-10",
  planId: PLAN_F2,
  planNombre: "Funcional x2",
  suscripciones: [
    { actividad: "FUNCIONAL", planId: PLAN_F2, planNombre: "Funcional x2", monto: 30000, vecesPorSemana: 2, paseLibre: false },
    { actividad: "BOXEO", planId: PLAN_B2, planNombre: "Boxeo x2", monto: 28000, vecesPorSemana: 2, paseLibre: false },
  ],
};

function supabaseAlta() {
  const updates: Array<{ tabla: string; valores: unknown; id: unknown }> = [];
  const cliente = {
    // GOZS-1656 (OPT-08): perfil y actividades viajan en la RPC `actualizar_perfil_alumno`.
    rpc: async () => ({ data: {}, error: null }),
    from: (tabla: string) => ({
      upsert: async () => ({ error: null }),
      update: (valores: unknown) => ({
        eq: async (_c: string, id: unknown) => {
          updates.push({ tabla, valores, id });
          return { error: null };
        },
      }),
    }),
  };
  return { updates, cliente: cliente as unknown as Parameters<typeof persistirDatosPostAlta>[0] };
}

describe("GOZS-1584 · una suscripción por actividad y beca", () => {
  beforeEach(() => {
    asignarSuscripcionYCobroMock.mockReset();
    let n = 0;
    asignarSuscripcionYCobroMock.mockImplementation(async () => {
      n += 1;
      return { contratacion_id: `k${n}`, cobro_id: `c${n}` };
    });
    vi.spyOn(useCobrosStore.getState(), "cargarCobros").mockResolvedValue(undefined as never);
  });

  it("GIVEN Funcional y Boxeo WHEN se confirma el alta THEN crea una suscripción por actividad con su plan y monto (sin combo)", async () => {
    const { cliente, updates } = supabaseAlta();
    const r = await persistirDatosPostAlta(cliente, BASE);
    expect(r.advertencias).toEqual([]);
    expect(r.cobroRegistrado).toBe(true);
    expect(asignarSuscripcionYCobroMock).toHaveBeenCalledTimes(2);
    expect(asignarSuscripcionYCobroMock.mock.calls.map((c) => c[0])).toEqual([
      expect.objectContaining({ actividad: "FUNCIONAL", planId: PLAN_F2, monto: 30000, pagado: false, esAdicional: true, vecesPorSemana: 2, paseLibre: false, concepto: "Funcional x2" }),
      expect.objectContaining({ actividad: "BOXEO", planId: PLAN_B2, monto: 28000, pagado: false, esAdicional: true, vecesPorSemana: 2, paseLibre: false, concepto: "Boxeo x2" }),
    ]);
    expect(updates).toEqual([]);
  });

  it("GIVEN Beca activa WHEN se confirma el alta THEN la primera cuota va bonificada ($0 liquidada, nota «Beca») y la suscripción queda por el monto del plan", async () => {
    const { cliente, updates } = supabaseAlta();
    const r = await persistirDatosPostAlta(cliente, { ...BASE, beca: true, nota: "hermano de socio" });
    expect(r.advertencias).toEqual([]);
    expect(asignarSuscripcionYCobroMock.mock.calls.map((c) => c[0])).toEqual([
      expect.objectContaining({ actividad: "FUNCIONAL", monto: 0, pagado: true, medioPago: "OTRO", nota: "Beca · hermano de socio" }),
      expect.objectContaining({ actividad: "BOXEO", monto: 0, pagado: true, medioPago: "OTRO", nota: "Beca · hermano de socio" }),
    ]);
    expect(updates).toEqual([
      { tabla: "contrataciones", valores: { precio_pactado: 30000 }, id: "k1" },
      { tabla: "contrataciones", valores: { precio_pactado: 28000 }, id: "k2" },
    ]);
  });

  it("GIVEN la cuota becada en la base WHEN se lee en Cobros THEN figura bonificada al 100 % con la nota «Beca»", () => {
    const { cobros } = mapearCobrosDataset({
      cobros: [{ id: "c1", contratacion_id: "k1", alumno_id: ALUMNO_ID, periodo: "2026-12-01", monto: 0, fecha_vencimiento: "2026-12-10", estado: "PAGADO", concepto: "Funcional x2", notas: "Beca" }] as never,
      contrataciones: [{ id: "k1", alumno_id: ALUMNO_ID, plan_membresia_id: PLAN_F2, precio_pactado: 30000, dia_vencimiento: 10, estado: "VIGENTE", tipo_servicio: "PRESENCIAL", actividad: "FUNCIONAL", fecha_inicio: "2026-12-10", fecha_fin: "2027-01-10" }] as never,
      planesMembresia: [F2],
      pagos: [{ id: "p1", cobro_id: "c1", contratacion_id: "k1", alumno_id: ALUMNO_ID, monto: 0, monto_lista: 0, nota: "Beca", medio_pago: "OTRO", estado: "CONFIRMADO", confirmado_at: "2026-12-10T12:00:00Z" }] as never,
      alumnoActividades: [],
    });
    expect(cobros[0]).toMatchObject({ monto: 0, montoLista: 30000, descuento: 30000, notaDescuento: "Beca" });
  });

  it("GIVEN falla la suscripción de Boxeo THEN la de Funcional queda y se avisa cuál faltó", async () => {
    asignarSuscripcionYCobroMock.mockReset();
    asignarSuscripcionYCobroMock
      .mockResolvedValueOnce({ contratacion_id: "k1", cobro_id: "c1" })
      .mockRejectedValueOnce(new Error("rpc falló"));
    const r = await persistirDatosPostAlta(supabaseAlta().cliente, BASE);
    expect(r.cobroRegistrado).toBe(true);
    expect(r.advertencias).toEqual(["No pudimos registrar la suscripción de Boxeo."]);
  });
});

// Contra la base migrada: lo que hace el alta con beca deja la 2.ª cuota al precio del plan.
const COACH = "00000000-0000-0000-0000-00000000c584";
const ALU = "00000000-0000-0000-0000-00000000a584";
let db: PGlite;

function comoCoach<T>(sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: COACH, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

describe("GOZS-1584 · base: plan creado por el coach y beca", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES ('${COACH}', 'c1584@test.local'), ('${ALU}', 'a1584@test.local');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia, acceso_financiero) VALUES
        -- GOZS-1768: crear planes y dar altas con cobro es del head coach (rol espejo ADMIN); el rechazo del
        -- coach con acceso financiero está en planes-precios-rls-financiero-gozs-1639.
        ('${COACH}', 'c1584@test.local', 'Coach 1584', 'ADMIN', NULL, 'ACTIVA', false),
        ('${ALU}', 'a1584@test.local', 'Alumno 1584', 'ALUMNO', '${COACH}', 'ACTIVA', false)
      ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id, acceso_financiero = EXCLUDED.acceso_financiero;
    `);
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  it("GIVEN el head coach WHEN inserta y edita un plan THEN queda en planes_membresia (lo que lee el próximo arranque)", async () => {
    const ins = await comoCoach<{ id: string }>(
      `INSERT INTO public.planes_membresia (nombre, limite_semanal, cantidad_actividades, duracion_meses, precio, activo)
       VALUES ('Funcional x4', 4, 1, 1, 50000, true) RETURNING id`,
    );
    const id = ins.rows[0]!.id;
    await comoCoach(`UPDATE public.planes_membresia SET notas = 'turno tarde' WHERE id = $1`, [id]);
    const fila = await db.query<{ nombre: string; precio: number; notas: string }>(
      `SELECT nombre, precio::float8 AS precio, notas FROM public.planes_membresia WHERE id = $1`,
      [id],
    );
    expect(fila.rows[0]).toEqual({ nombre: "Funcional x4", precio: 50000, notas: "turno tarde" });
  });

  it("GIVEN alta con beca THEN la 1.ª cuota queda $0 pagada con nota «Beca» y la siguiente se genera al precio del plan", async () => {
    const planId = (await db.query<{ id: string }>(`SELECT id FROM public.planes_membresia WHERE nombre = 'Funcional x4'`)).rows[0]!.id;
    const hace28 = (await db.query<{ d: string }>(
      `SELECT ((now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date - 28)::text AS d`,
    )).rows[0]!.d;
    const res = await comoCoach<{ contratacion_id: string; cobro_id: string; estado_cobro: string }>(
      `SELECT * FROM public.asignar_suscripcion_y_cobro(
         p_fecha_pago => $1::date, p_alumno_id => $2::uuid, p_plan_id => $3::uuid, p_actividad => 'FUNCIONAL',
         p_monto => 0, p_pagado => true, p_medio_pago => 'OTRO', p_es_adicional => true,
         p_concepto => 'Funcional x4', p_nota => 'Beca', p_veces_por_semana => 4, p_pase_libre => false)`,
      [hace28, ALU, planId],
    );
    const { contratacion_id, cobro_id, estado_cobro } = res.rows[0]!;
    expect(estado_cobro).toBe("PAGADO");
    await comoCoach(`UPDATE public.contrataciones SET precio_pactado = 50000 WHERE id = $1`, [contratacion_id]);

    const primera = await db.query<{ monto: number; notas: string }>(
      `SELECT monto::float8 AS monto, notas FROM public.cobros WHERE id = $1`,
      [cobro_id],
    );
    expect(primera.rows[0]).toEqual({ monto: 0, notas: "Beca" });

    await db.query(`SELECT public.job_diario_contrataciones()`);
    const siguientes = await db.query<{ monto: number; estado: string }>(
      `SELECT monto::float8 AS monto, estado FROM public.cobros WHERE contratacion_id = $1 AND id <> $2`,
      [contratacion_id, cobro_id],
    );
    expect(siguientes.rows).toEqual([{ monto: 50000, estado: "PENDIENTE" }]);
  });
});
