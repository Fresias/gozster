import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite, Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1407 · Escenario trampa: las RPC compuestas de Studio (`obtener_agenda_rango` y
// `obtener_dataset_studio`) tienen que pasar por RLS. Una versión SECURITY DEFINER, o con un filtro
// propio, le arma bien la grilla al coach dueño pero le entrega a otro coach (o a un alumno) filas
// ajenas. Postgres real (PGlite) con todas las migraciones.

const COACH_A = "00000000-0000-4000-8000-0000000000a0";
const COACH_B = "00000000-0000-4000-8000-0000000000b0";
const ALUMNO_A = "00000000-0000-4000-8000-0000000000a1";
const ALUMNO_A2 = "00000000-0000-4000-8000-0000000000a2";
const ALUMNO_B = "00000000-0000-4000-8000-0000000000b1";
const CLASE_A = "00000000-0000-4000-8000-0000000000ca";
const CLASE_B = "00000000-0000-4000-8000-0000000000cb";
const RESERVA_A = "00000000-0000-4000-8000-000000000ea1";
const RESERVA_A2 = "00000000-0000-4000-8000-000000000ea2";
const RESERVA_B = "00000000-0000-4000-8000-000000000eb1";
const CONTRATACION_A = "00000000-0000-4000-8000-000000000fa1";
const CONTRATACION_B = "00000000-0000-4000-8000-000000000fb1";
const COBRO_A = "00000000-0000-4000-8000-0000000c0ba1";
const COBRO_B = "00000000-0000-4000-8000-0000000c0bb1";
const PLAN_A = "00000000-0000-4000-8000-0000000091a1";
const PLAN_B = "00000000-0000-4000-8000-0000000091b1";

const DESDE = "2026-12-07T03:00:00.000Z";
const HASTA = "2026-12-14T03:00:00.000Z";

// Lo que tiene que aparecer solo del lado de A (y nunca para B ni para el alumno de B).
const IDS_DE_A = [ALUMNO_A, ALUMNO_A2, RESERVA_A, RESERVA_A2, CONTRATACION_A, COBRO_A, PLAN_A];
const IDS_DE_B = [ALUMNO_B, RESERVA_B, CONTRATACION_B, COBRO_B, PLAN_B];

const SEED = `
  INSERT INTO auth.users (id, email) VALUES
    ('${COACH_A}','a@t'),('${COACH_B}','b@t'),('${ALUMNO_A}','a1@t'),('${ALUMNO_A2}','a2@t'),('${ALUMNO_B}','b1@t');
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id) VALUES
    ('${COACH_A}','a@t','Coach A','ENTRENADOR',NULL),
    ('${COACH_B}','b@t','Coach B','ENTRENADOR',NULL),
    ('${ALUMNO_A}','a1@t','Alumno A','ALUMNO','${COACH_A}'),
    ('${ALUMNO_A2}','a2@t','Alumno A2','ALUMNO','${COACH_A}'),
    ('${ALUMNO_B}','b1@t','Alumno B','ALUMNO','${COACH_B}')
  ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, nombre_completo = EXCLUDED.nombre_completo,
    profesor_asignado_id = EXCLUDED.profesor_asignado_id;

  INSERT INTO public.clases (id, actividad, inicio, duracion_minutos, capacidad) VALUES
    ('${CLASE_A}','FUNCIONAL','2026-12-09T13:00:00Z',60,10),
    ('${CLASE_B}','BOXEO','2026-12-10T13:00:00Z',60,10);
  INSERT INTO public.clases_profesores (clase_id, profesor_id) VALUES
    ('${CLASE_A}','${COACH_A}'),('${CLASE_B}','${COACH_B}');
  ALTER TABLE public.reservas DISABLE TRIGGER USER;
  INSERT INTO public.reservas (id, clase_id, alumno_id, estado) VALUES
    ('${RESERVA_A}','${CLASE_A}','${ALUMNO_A}','ANOTADO'),
    ('${RESERVA_A2}','${CLASE_A}','${ALUMNO_A2}','ANOTADO'),
    ('${RESERVA_B}','${CLASE_B}','${ALUMNO_B}','ANOTADO');
  ALTER TABLE public.reservas ENABLE TRIGGER USER;
  ALTER TABLE public.feedback_clase DISABLE TRIGGER USER;
  INSERT INTO public.feedback_clase (reserva_id, sensacion) VALUES
    ('${RESERVA_A}',3),('${RESERVA_A2}',2),('${RESERVA_B}',4);
  ALTER TABLE public.feedback_clase ENABLE TRIGGER USER;

  ALTER TABLE public.contrataciones DISABLE TRIGGER USER;
  INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, estado, dia_vencimiento, fecha_inicio, fecha_fin, actividad, precio_pactado) VALUES
    ('${CONTRATACION_A}','${ALUMNO_A}','PRESENCIAL','VIGENTE',10,'2026-12-01','2027-01-31','FUNCIONAL',50000),
    ('${CONTRATACION_B}','${ALUMNO_B}','PRESENCIAL','VIGENTE',10,'2026-12-01','2027-01-31','BOXEO',40000);
  ALTER TABLE public.contrataciones ENABLE TRIGGER USER;
  ALTER TABLE public.cobros DISABLE TRIGGER USER;
  INSERT INTO public.cobros (id, contratacion_id, alumno_id, periodo, monto, fecha_vencimiento, estado) VALUES
    ('${COBRO_A}','${CONTRATACION_A}','${ALUMNO_A}','2026-12-01',50000,'2026-12-10','PAGADO'),
    ('${COBRO_B}','${CONTRATACION_B}','${ALUMNO_B}','2026-12-01',40000,'2026-12-10','PENDIENTE');
  ALTER TABLE public.cobros ENABLE TRIGGER USER;
  INSERT INTO public.alumno_actividades (alumno_id, actividad, veces_por_semana, pase_libre) VALUES
    ('${ALUMNO_A}','FUNCIONAL',2,false),('${ALUMNO_B}','BOXEO',3,false);
  INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre) VALUES
    ('${PLAN_A}','${COACH_A}','${ALUMNO_A}','Rutina A'),
    ('${PLAN_B}','${COACH_B}','${ALUMNO_B}','Rutina B');
`;

let db: PGlite;

type Rol = "anon" | "authenticated";

function como<T>(rol: Rol, sub: string | null, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(sub ? { sub, role: rol } : { role: rol }),
    ]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql, params);
  });
}

type Agenda = {
  clases: Array<{ id: string }>;
  reservas: Array<{ id: string; alumno_id: string; perfiles: { nombre_completo: string } | null }>;
  profesores: Array<{ clase_id: string; profesor_id: string; nombre_completo: string | null }>;
  feedbacks: Array<{ reserva_id: string; sensacion: number }>;
};

type Dataset = {
  rol: string | null;
  alumnos: Array<{ id: string }>;
  planes: Array<{ id: string }>;
  alumno_actividades: Array<{ alumno_id: string }>;
  contrataciones: Array<{ id: string; alumno_id: string }>;
  planes_membresia: unknown[];
  cobros: Array<{ id: string; alumno_id: string }>;
  estados_alumno: Array<{ alumno_id: string }>;
  planes_compartidos: unknown[];
  entrenadores_staff: Array<{ id: string }>;
};

async function agendaDe(sub: string): Promise<Agenda> {
  const r = await como<{ a: Agenda }>(
    "authenticated",
    sub,
    `SELECT public.obtener_agenda_rango($1::timestamptz, $2::timestamptz) AS a`,
    [DESDE, HASTA],
  );
  return r.rows[0]!.a;
}

async function datasetDe(sub: string): Promise<Dataset> {
  const r = await como<{ d: Dataset }>("authenticated", sub, `SELECT public.obtener_dataset_studio() AS d`);
  return r.rows[0]!.d;
}

const ids = (filas: Array<{ id: string }>) => filas.map((f) => f.id).sort();

describe("GOZS-1407 · trampa: RPC compuestas de Studio respetan RLS (multi-coach y alumno)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(SEED);
    // GOZS-1412: el ADMIN habilitó el permiso financiero a los entrenadores de este escenario.
    await db.exec(`UPDATE public.perfiles SET acceso_financiero = true WHERE rol = 'ENTRENADOR'`);
  }, 120_000);

  it("las dos RPC son SECURITY INVOKER y anon no las puede ejecutar", async () => {
    const r = await db.query<{ proname: string; prosecdef: boolean }>(
      `SELECT proname, prosecdef FROM pg_proc
        WHERE pronamespace = 'public'::regnamespace
          AND proname IN ('obtener_agenda_rango','obtener_dataset_studio') ORDER BY proname`,
    );
    expect(r.rows).toEqual([
      { proname: "obtener_agenda_rango", prosecdef: false },
      { proname: "obtener_dataset_studio", prosecdef: false },
    ]);
    await expect(
      como("anon", null, `SELECT public.obtener_agenda_rango($1::timestamptz, $2::timestamptz)`, [DESDE, HASTA]),
    ).rejects.toThrow(/permission denied/);
    await expect(como("anon", null, `SELECT public.obtener_dataset_studio()`)).rejects.toThrow(/permission denied/);
  });

  it("coach A (control positivo): ve sus reservas con nombre, sus profesores y sus feedbacks", async () => {
    const a = await agendaDe(COACH_A);
    expect(ids(a.reservas)).toEqual([RESERVA_A, RESERVA_A2].sort());
    expect(a.reservas.find((r) => r.id === RESERVA_A)?.perfiles?.nombre_completo).toBe("Alumno A");
    expect(a.profesores).toContainEqual({ clase_id: CLASE_A, profesor_id: COACH_A, nombre_completo: "Coach A" });
    expect(a.feedbacks.map((f) => f.reserva_id).sort()).toEqual([RESERVA_A, RESERVA_A2].sort());

    const d = await datasetDe(COACH_A);
    expect(ids(d.alumnos)).toEqual([ALUMNO_A, ALUMNO_A2].sort());
    expect(ids(d.cobros)).toEqual([COBRO_A]);
    expect(ids(d.contrataciones)).toEqual([CONTRATACION_A]);
    expect(ids(d.planes)).toContain(PLAN_A);
    expect(d.estados_alumno.map((e) => e.alumno_id)).toContain(ALUMNO_A);
  });

  it("coach B llama a obtener_agenda_rango: ninguna reserva ni feedback de A", async () => {
    const b = await agendaDe(COACH_B);
    expect(ids(b.reservas)).toEqual([RESERVA_B]);
    expect(b.feedbacks.map((f) => f.reserva_id)).toEqual([RESERVA_B]);
    const texto = JSON.stringify(b);
    for (const id of IDS_DE_A) expect(texto, id).not.toContain(id);
  });

  it("coach B llama a obtener_dataset_studio: ninguna fila de A en ningún bloque", async () => {
    const d = await datasetDe(COACH_B);
    expect(ids(d.alumnos)).toEqual([ALUMNO_B]);
    expect(ids(d.cobros)).toEqual([COBRO_B]);
    expect(ids(d.contrataciones)).toEqual([CONTRATACION_B]);
    const texto = JSON.stringify(d);
    for (const id of IDS_DE_A) expect(texto, id).not.toContain(id);
  });

  it("el alumno de A llama a las dos: solo lo suyo, igual que un SELECT directo con RLS", async () => {
    const a = await agendaDe(ALUMNO_A);
    const directo = await como<{ id: string }>(
      "authenticated",
      ALUMNO_A,
      `SELECT r.id FROM public.reservas r JOIN public.clases c ON c.id = r.clase_id
        WHERE c.inicio >= $1::timestamptz AND c.inicio < $2::timestamptz`,
      [DESDE, HASTA],
    );
    expect(ids(a.reservas)).toEqual(ids(directo.rows));
    expect(ids(a.reservas)).toEqual([RESERVA_A]);
    expect(a.feedbacks.map((f) => f.reserva_id)).toEqual([RESERVA_A]);

    const d = await datasetDe(ALUMNO_A);
    expect(ids(d.alumnos)).toEqual([ALUMNO_A]);
    expect(ids(d.cobros)).toEqual([COBRO_A]);
    expect(d.planes_compartidos).toEqual([]);
    expect(d.entrenadores_staff).toEqual([]);

    const texto = JSON.stringify({ a, d });
    for (const id of [ALUMNO_A2, RESERVA_A2, ...IDS_DE_B]) expect(texto, id).not.toContain(id);
  });

  it("el dataset de A es idéntico a las lecturas de develop (mismos filtros, mismo orden)", async () => {
    const d = await datasetDe(COACH_A);
    const alumnos = await como<{ id: string }>(
      "authenticated",
      COACH_A,
      `SELECT id FROM public.perfiles
        WHERE profesor_asignado_id = $1 OR profesor_apoyo_id = $1 ORDER BY nombre_completo`,
      [COACH_A],
    );
    expect(d.alumnos.map((a) => a.id)).toEqual(alumnos.rows.map((a) => a.id));
    const membresias = await como<{ id: string }>(
      "authenticated",
      COACH_A,
      `SELECT id FROM public.planes_membresia ORDER BY precio`,
    );
    expect((d.planes_membresia as Array<{ id: string }>).map((p) => p.id)).toEqual(membresias.rows.map((p) => p.id));
  });
});
