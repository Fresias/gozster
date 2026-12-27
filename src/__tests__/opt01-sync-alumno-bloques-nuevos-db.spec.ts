import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada, MEMBRESIAS_SIN_TRIGGER } from "./helpers/pglite-migrada";

// GOZS-1652 (OPT-01): `sync_alumno` suma los bloques opcionales consentimiento, dolor y chat.
// Solo se devuelven si el cliente pide su clave: un cliente viejo recibe lo mismo que con OPT-09.

const id = (n: number) => `00000000-0000-4000-8000-${(0x1652000 + n).toString(16).padStart(12, "0")}`;
const COACH = id(0xc1);
const A = id(0xa1);
const B = id(0xb1);
const PLAN = id(0x01);
const DIA = id(0x10);
const EJ = id(0xe1);
const SESION_A = id(0x30);
const SESION_B = id(0x31);
const CONV_A = id(0x40);
const CONV_B = id(0x41);
const TEXTO = "2026-12-v1";

type Bloque = { version: string; sinCambios?: true } & Record<string, unknown>;
type Respuesta = Record<string, Bloque | undefined>;
type Mensaje = { id: string; remitente_id: string; leido: boolean; contenido: string };

let db: PGlite;
let mensajeN = 0x100;

function como<T>(uid: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub: uid, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

async function llamar(fn: string, uid: string, versiones: Record<string, unknown> | null): Promise<Respuesta> {
  const r = await como<{ r: Respuesta }>(uid, `SELECT public.${fn}($1::jsonb) AS r`, [
    versiones === null ? null : JSON.stringify(versiones),
  ]);
  return r.rows[0]!.r;
}

const sync = (versiones: Record<string, unknown> | null, uid = A) => llamar("sync_alumno", uid, versiones);

/** Las claves nuevas que manda el cliente de OPT-01, con versiones opcionales. */
const pedido = (v: { consentimiento?: string | null; dolor?: string | null; chat?: string | null } = {}, sesion = SESION_A) => ({
  plan: null,
  sesiones: null,
  clases: null,
  racha: null,
  consentimiento: v.consentimiento ?? null,
  consentimientoTexto: TEXTO,
  dolor: v.dolor ?? null,
  dolorSesionId: sesion,
  chat: v.chat ?? null,
});

async function mensaje(conv: string, remitente: string, contenido: string, leido = false) {
  const mid = id(mensajeN++);
  await db.query(
    `INSERT INTO public.mensajes (id, conversacion_id, remitente_id, contenido, leido, created_at)
     VALUES ($1, $2, $3, $4, $5, now() + ($6 || ' seconds')::interval)`,
    [mid, conv, remitente, contenido, leido, String(mensajeN)],
  );
  return mid;
}

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    SET session_replication_role = replica;
    INSERT INTO auth.users (id, email) VALUES ('${COACH}', 'c@t1652'), ('${A}', 'a@t1652'), ('${B}', 'b@t1652');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia, estado_cuenta)
    VALUES
      ('${COACH}', 'c@t1652', 'Coach 1652', 'ENTRENADOR', NULL, 'ACTIVA', 'ACTIVO'),
      ('${A}', 'a@t1652', 'Alumna 1652', 'ALUMNO', '${COACH}', 'ACTIVA', 'ACTIVO'),
      ('${B}', 'b@t1652', 'Alumno B 1652', 'ALUMNO', '${COACH}', 'ACTIVA', 'ACTIVO')
    ON CONFLICT (id) DO NOTHING;
    INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJ}', 'Sentadilla 1652');
    INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, tipo)
    VALUES ('${PLAN}', '${COACH}', '${A}', 'Plan 1652', 'ACTIVO', 'DE_ALUMNO');
    INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES ('${DIA}', '${PLAN}', 'Día 1', 1);
    INSERT INTO public.ejercicios_en_rutina (id, dia_id, ejercicio_id, orden, series, repeticiones)
    VALUES ('${id(0x20)}', '${DIA}', '${EJ}', 1, 3, '8');
    INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, fecha, estado) VALUES
      ('${SESION_A}', '${A}', '${DIA}', now(), 'EN_CURSO'),
      ('${SESION_B}', '${B}', NULL, now(), 'EN_CURSO');
    INSERT INTO public.conversaciones (id, alumno_id, responsable_id, estado) VALUES
      ('${CONV_A}', '${A}', '${COACH}', 'ABIERTA'),
      ('${CONV_B}', '${B}', '${COACH}', 'ABIERTA');
    INSERT INTO public.consentimientos_datos (user_id, version, acepta_tratamiento, acepta_datos_salud, aceptado_at)
    VALUES ('${B}', '${TEXTO}', true, true, now());
    INSERT INTO public.alumno_historial_dolor (alumno_id, ejercicio_id, zona_articular, sesion_id, eva)
    VALUES ('${B}', '${EJ}', 'RODILLA', '${SESION_B}', 8);
    SET session_replication_role = origin;
    ${MEMBRESIAS_SIN_TRIGGER}
  `);
  // Definición anterior (OPT-09) con otro nombre, para comparar la respuesta de un cliente viejo.
  const previa = readFileSync(
    join(process.cwd(), "supabase/migrations/20261230110000_opt09_sync_alumno_huella_plan.sql"),
    "utf8",
  );
  const funcion = previa.slice(previa.indexOf("CREATE OR REPLACE FUNCTION"), previa.indexOf("COMMENT ON FUNCTION"));
  await db.exec(funcion.replace("public.sync_alumno(", "public.sync_alumno_opt09("));
  await db.exec(`GRANT EXECUTE ON FUNCTION public.sync_alumno_opt09(jsonb) TO authenticated;`);
  for (let i = 0; i < 7; i++) await mensaje(CONV_A, i % 2 === 0 ? COACH : A, `m${i}`, true);
  await mensaje(CONV_B, COACH, "privado de B");
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe("GOZS-1652 (OPT-01) · sync_alumno con consentimiento, dolor y chat", () => {
  it("GHERKIN 2 · un cliente viejo recibe las mismas claves y el mismo contenido que antes (TRAMPA 2)", async () => {
    for (const versiones of [null, { plan: null, sesiones: null, clases: null, racha: null }]) {
      const nueva = await sync(versiones);
      const vieja = await llamar("sync_alumno_opt09", A, versiones);
      expect(nueva).toEqual(vieja);
      expect(Object.keys(nueva).sort()).toEqual(["plan", "racha", "sesiones"]);
    }
  });

  it("un bloque solo se devuelve si su clave viene, y sin texto ni sesión válida no se devuelve", async () => {
    const soloChat = await sync({ plan: null, chat: null });
    expect(soloChat.chat).toBeDefined();
    expect(soloChat.consentimiento).toBeUndefined();
    expect(soloChat.dolor).toBeUndefined();

    const sinParametros = await sync({ consentimiento: null, dolor: null, dolorSesionId: "no-es-uuid" });
    expect(sinParametros.consentimiento).toBeUndefined();
    expect(sinParametros.dolor).toBeUndefined();
  });

  it("consentimiento: vigente null sin fila; con la fila aceptada cambia la versión y trae las columnas de hoy", async () => {
    const r1 = await sync(pedido());
    expect(r1.consentimiento).toMatchObject({ vigente: null });

    await como(A, `INSERT INTO public.consentimientos_datos (version, acepta_tratamiento, acepta_datos_salud) VALUES ($1, true, false)`, [TEXTO]);
    const r2 = await sync(pedido({ consentimiento: r1.consentimiento!.version }));
    expect(r2.consentimiento!.sinCambios).toBeUndefined();
    expect(r2.consentimiento!.vigente).toMatchObject({
      version: TEXTO,
      acepta_tratamiento: true,
      acepta_datos_salud: false,
      revocado_at: null,
    });
    expect(Object.keys(r2.consentimiento!.vigente as object).sort()).toEqual(
      ["acepta_datos_salud", "acepta_tratamiento", "aceptado_at", "revocado_at", "version"],
    );

    const r3 = await sync(pedido({ consentimiento: r2.consentimiento!.version }));
    expect(r3.consentimiento).toEqual({ version: r2.consentimiento!.version, sinCambios: true });
  });

  it("dolor: cambia al insertar una molestia de esa sesión y trae las 11 columnas", async () => {
    const r1 = await sync(pedido());
    expect(r1.dolor).toMatchObject({ sesionId: SESION_A, filas: [] });
    const igual = await sync(pedido({ dolor: r1.dolor!.version }));
    expect(igual.dolor).toEqual({ version: r1.dolor!.version, sinCambios: true });

    await db.query(
      `INSERT INTO public.alumno_historial_dolor (alumno_id, ejercicio_id, zona_articular, sesion_id, eva, numero_serie)
       VALUES ($1, $2, 'HOMBRO', $3, 4, 2)`,
      [A, EJ, SESION_A],
    );
    const r2 = await sync(pedido({ dolor: r1.dolor!.version }));
    const filas = r2.dolor!.filas as Record<string, unknown>[];
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ sesion_id: SESION_A, zona_articular: "HOMBRO", eva: 4, numero_serie: 2 });
    expect(Object.keys(filas[0]!)).toHaveLength(11);
  });

  it("chat: trae los 5 últimos mensajes, cambia al insertar un mensaje y al marcar como leído", async () => {
    const r1 = await sync(pedido());
    const chat1 = r1.chat!;
    expect((chat1.conversacion as { id: string }).id).toBe(CONV_A);
    const ultimos = chat1.mensajes as Mensaje[];
    expect(ultimos.map((m) => m.contenido)).toEqual(["m2", "m3", "m4", "m5", "m6"]);
    expect(chat1.noLeidos).toBe(0);
    expect((await sync(pedido({ chat: chat1.version }))).chat).toEqual({ version: chat1.version, sinCambios: true });

    // GHERKIN 4: un mensaje nuevo del entrenador llega completo con noLeidos > 0.
    await mensaje(CONV_A, COACH, "nuevo del coach");
    const r2 = await sync(pedido({ chat: chat1.version }));
    expect(r2.chat!.sinCambios).toBeUndefined();
    expect(r2.chat!.noLeidos).toBe(1);
    expect((r2.chat!.mensajes as Mensaje[]).at(-1)).toMatchObject({ contenido: "nuevo del coach", leido: false });

    // Marcar como leído no sube conversaciones.updated_at, pero cambia la versión.
    await como(A, `SELECT public.marcar_mensajes_leidos($1)`, [CONV_A]);
    const r3 = await sync(pedido({ chat: r2.chat!.version }));
    expect(r3.chat!.sinCambios).toBeUndefined();
    expect(r3.chat!.noLeidos).toBe(0);
  });

  it("chat: los no leídos de otro remitente más viejos que los 5 últimos también vienen (aviso del inicio)", async () => {
    const viejo = id(0x90);
    await db.query(
      `INSERT INTO public.mensajes (id, conversacion_id, remitente_id, contenido, leido, requiere_lectura_inicio, created_at)
       VALUES ($1, $2, $3, 'aviso viejo', false, true, now() - interval '1 day')`,
      [viejo, CONV_A, COACH],
    );
    const r = await sync(pedido());
    const mensajes = r.chat!.mensajes as Mensaje[];
    expect(mensajes[0]).toMatchObject({ id: viejo, requiere_lectura_inicio: true });
    expect(mensajes).toHaveLength(6);
    expect(r.chat!.noLeidos).toBe(1);
  });

  it("un alumno no recibe consentimiento, dolor ni chat de otro", async () => {
    // A pide la sesión de B: la RLS y el filtro por auth.uid() la dejan vacía.
    const r = await sync(pedido({}, SESION_B));
    expect(r.dolor).toMatchObject({ sesionId: SESION_B, filas: [] });
    expect((r.chat!.conversacion as { id: string }).id).toBe(CONV_A);
    expect((r.chat!.mensajes as Mensaje[]).some((m) => m.contenido === "privado de B")).toBe(false);

    const deB = await sync(pedido({}, SESION_B), B);
    expect(deB.consentimiento!.vigente).not.toBeNull();
    expect(deB.dolor!.filas as unknown[]).toHaveLength(1);
    expect((deB.chat!.conversacion as { id: string }).id).toBe(CONV_B);
  });

  it("GHERKIN 3 · con las seis versiones vigentes la respuesta pesa menos de 1 kB y todo dice sinCambios", async () => {
    const r1 = await sync(pedido());
    const versiones = {
      ...pedido({
        consentimiento: r1.consentimiento!.version,
        dolor: r1.dolor!.version,
        chat: r1.chat!.version,
      }),
      plan: r1.plan!.version,
      sesiones: r1.sesiones!.version,
      racha: r1.racha!.version,
    };
    const r2 = await sync(versiones);
    for (const bloque of ["plan", "sesiones", "racha", "consentimiento", "dolor", "chat"]) {
      expect(r2[bloque]?.sinCambios, bloque).toBe(true);
    }
    expect(JSON.stringify(r2).length).toBeLessThan(1024);
  });
});
