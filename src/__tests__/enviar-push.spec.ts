import { describe, it, expect, beforeAll, vi, type Mock } from "vitest";
import { type PGlite } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";
import {
  autorizado,
  refProyecto,
  payloadPara,
  procesarCola,
  type ProcesarPushDeps,
  type PushPendiente,
  type SuscripcionPush,
} from "../../supabase/functions/enviar-push/handler";
import { urlBase64ToBytes } from "@/lib/push-notifications";

const sub = (id: string, usuario_id: string): SuscripcionPush => ({
  id,
  usuario_id,
  endpoint: `https://push.test/${id}`,
  p256dh: "k",
  auth: "a",
});

/** Cede el turno varias veces: el resto de los trabajadores arranca antes de que termine este envío. */
async function ceder() {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

function deps(over: Partial<ProcesarPushDeps> & { pendientes?: string[]; subs?: SuscripcionPush[] }) {
  const { pendientes = [], subs = [], ...resto } = over;
  return {
    reclamarPendientes: vi.fn().mockResolvedValue(pendientes.map((d, i) => ({ id: `c${i}`, destinatario_id: d }))),
    suscripciones: vi.fn().mockResolvedValue(subs),
    enviar: vi.fn().mockResolvedValue(201),
    eliminarSuscripciones: vi.fn().mockResolvedValue(undefined),
    ...resto,
  } satisfies ProcesarPushDeps;
}

describe("enviar-push: procesarCola", () => {
  it("cola vacía no consulta suscripciones", async () => {
    const d = deps({});
    expect(await procesarCola(d)).toMatchObject({ procesados: 0, enviados: 0 });
    expect(d.suscripciones).not.toHaveBeenCalled();
  });

  it("agrupa los mensajes de un destinatario en un push por suscripción", async () => {
    const d = deps({ pendientes: ["u1", "u1", "u1"], subs: [sub("s1", "u1"), sub("s2", "u1")] });
    const r = await procesarCola(d);
    expect(r).toMatchObject({ procesados: 3, enviados: 2 });
    expect(d.enviar).toHaveBeenCalledTimes(2);
    expect((d.enviar as Mock).mock.calls[0]![1].body).toContain("3 mensajes");
  });

  it("no incluye contenido del mensaje y cuenta destinatarios sin suscripción", async () => {
    const d = deps({ pendientes: ["u1", "u2"], subs: [sub("s1", "u1")] });
    const r = await procesarCola(d);
    expect(r).toMatchObject({ enviados: 1, sinSuscripcion: 1 });
    expect((d.enviar as Mock).mock.calls[0]![1].body).toBe("Tenés un mensaje nuevo.");
  });

  it("elimina suscripciones expiradas (404/410) y cuenta fallos sin cortar el lote", async () => {
    const enviar = vi.fn().mockResolvedValueOnce(410).mockResolvedValueOnce(500).mockRejectedValueOnce(new Error("red"));
    const d = deps({ pendientes: ["u1"], subs: [sub("s1", "u1"), sub("s2", "u1"), sub("s3", "u1")], enviar });
    const r = await procesarCola(d);
    expect(r).toMatchObject({ expiradas: 1, fallidos: 2, enviados: 0 });
    expect(d.eliminarSuscripciones).toHaveBeenCalledWith(["s1"]);
  });

  it("OPT-22: los envíos van en paralelo con tope de concurrencia", async () => {
    const usuarios = Array.from({ length: 40 }, (_, i) => `u${i}`);
    let enVuelo = 0;
    let maxEnVuelo = 0;
    const enviar = vi.fn(async () => {
      enVuelo++;
      maxEnVuelo = Math.max(maxEnVuelo, enVuelo);
      await ceder();
      enVuelo--;
      return 201;
    });
    const d = deps({ pendientes: usuarios, subs: usuarios.map((u) => sub(`s-${u}`, u)), enviar });
    const r = await procesarCola(d, 100, 8);
    expect(r).toEqual({ procesados: 40, enviados: 40, sinSuscripcion: 0, expiradas: 0, fallidos: 0 });
    expect(enviar).toHaveBeenCalledTimes(40);
    expect(maxEnVuelo).toBe(8);
    expect(d.eliminarSuscripciones).not.toHaveBeenCalled();
  });

  it("OPT-22: un enviar que rechaza no impide contar los demás ni supera la concurrencia; las vencidas se borran juntas", async () => {
    let enVuelo = 0;
    let maxEnVuelo = 0;
    const respuestas: Record<string, number | Error> = { s1: 410, s2: new Error("red"), s3: 201, s4: 404, s5: 201 };
    const enviar = vi.fn(async (s: SuscripcionPush) => {
      enVuelo++;
      maxEnVuelo = Math.max(maxEnVuelo, enVuelo);
      await ceder();
      enVuelo--;
      const v = respuestas[s.id]!;
      if (v instanceof Error) throw v;
      return v;
    });
    const subs = ["s1", "s2", "s3", "s4", "s5"].map((id, i) => sub(id, `u${i}`));
    const d = deps({ pendientes: ["u0", "u1", "u2", "u3", "u4"], subs, enviar });
    const r = await procesarCola(d, 100, 2);
    expect(r).toEqual({ procesados: 5, enviados: 2, sinSuscripcion: 0, expiradas: 2, fallidos: 1 });
    expect(maxEnVuelo).toBe(2);
    expect(d.eliminarSuscripciones).toHaveBeenCalledTimes(1);
    expect((d.eliminarSuscripciones as Mock).mock.calls[0]![0].slice().sort()).toEqual(["s1", "s4"]);
  });

  it("OPT-22: si el borrado en lote falla, el resultado del lote no cambia", async () => {
    const enviar = vi.fn().mockResolvedValueOnce(410).mockResolvedValueOnce(201);
    const d = deps({
      pendientes: ["u1"],
      subs: [sub("s1", "u1"), sub("s2", "u1")],
      enviar,
      eliminarSuscripciones: vi.fn().mockRejectedValue(new Error("db")),
    });
    const r = await procesarCola(d);
    expect(r).toEqual({ procesados: 1, enviados: 1, sinSuscripcion: 0, expiradas: 1, fallidos: 0 });
  });

  it("emite payload diferenciado sin PII para SESION_COMPLETADA (singular y plural) y agrupa por (destinatario_id, tipo)", async () => {
    expect(payloadPara(1, "SESION_COMPLETADA")).toEqual({
      title: "GOZSter",
      body: "Un alumno finalizó su entrenamiento.",
      url: "/studio",
      tag: "gozs-workout-completed",
    });
    expect(payloadPara(3, "SESION_COMPLETADA")).toEqual({
      title: "GOZSter",
      body: "3 alumnos finalizaron su entrenamiento.",
      url: "/studio",
      tag: "gozs-workout-completed",
    });

    const items: PushPendiente[] = [
      { id: "c1", destinatario_id: "coach1", tipo: "MENSAJE_CHAT" },
      { id: "c2", destinatario_id: "coach1", tipo: "MENSAJE_CHAT" },
      { id: "c3", destinatario_id: "coach1", tipo: "SESION_COMPLETADA" },
      { id: "c4", destinatario_id: "coach1", tipo: "SESION_COMPLETADA" },
      { id: "c5", destinatario_id: "coach2", tipo: "SESION_COMPLETADA" },
    ];
    const d = deps({
      reclamarPendientes: vi.fn().mockResolvedValue(items),
      subs: [sub("sc1", "coach1"), sub("sc2", "coach2")],
    });
    const r = await procesarCola(d);
    expect(r).toMatchObject({ procesados: 5, enviados: 3, sinSuscripcion: 0 });
    expect(d.suscripciones).toHaveBeenCalledWith(["coach1", "coach2"]);

    const llamadas = (d.enviar as Mock).mock.calls.map(([s, payload]) => ({ subId: s.id, payload }));
    expect(llamadas).toEqual([
      {
        subId: "sc1",
        payload: {
          title: "GOZSter",
          body: "Tenés 2 mensajes nuevos.",
          url: "/",
          tag: "gozs-chat-notification",
        },
      },
      {
        subId: "sc1",
        payload: {
          title: "GOZSter",
          body: "2 alumnos finalizaron su entrenamiento.",
          url: "/studio",
          tag: "gozs-workout-completed",
        },
      },
      {
        subId: "sc2",
        payload: {
          title: "GOZSter",
          body: "Un alumno finalizó su entrenamiento.",
          url: "/studio",
          tag: "gozs-workout-completed",
        },
      },
    ]);
  });

  it("GOZS-1075: cierre_automatico=false mantiene el texto del cierre manual y true agrega la leyenda", async () => {
    expect(payloadPara(1, "SESION_COMPLETADA", false).body).toBe("Un alumno finalizó su entrenamiento.");
    expect(payloadPara(1, "SESION_COMPLETADA", true)).toEqual({
      title: "GOZSter",
      body: "Un alumno finalizó su entrenamiento. Cierre automático tras 3 horas de inactividad.",
      url: "/studio",
      tag: "gozs-workout-auto-closed",
    });
    expect(payloadPara(2, "SESION_COMPLETADA", true).body).toBe(
      "2 alumnos finalizaron su entrenamiento. Cierre automático tras 3 horas de inactividad.",
    );
    // La marca solo aplica a SESION_COMPLETADA
    expect(payloadPara(1, "MENSAJE_CHAT", true).body).toBe("Tenés un mensaje nuevo.");

    const items: PushPendiente[] = [
      { id: "c1", destinatario_id: "coach1", tipo: "SESION_COMPLETADA", cierre_automatico: false },
      { id: "c2", destinatario_id: "coach1", tipo: "SESION_COMPLETADA", cierre_automatico: true },
    ];
    const d = deps({ reclamarPendientes: vi.fn().mockResolvedValue(items), subs: [sub("sc1", "coach1")] });
    const r = await procesarCola(d);
    expect(r).toMatchObject({ procesados: 2, enviados: 2 });
    const bodies = (d.enviar as Mock).mock.calls.map(([, payload]) => payload.body);
    expect(bodies).toEqual([
      "Un alumno finalizó su entrenamiento.",
      "Un alumno finalizó su entrenamiento. Cierre automático tras 3 horas de inactividad.",
    ]);
  });

  it("GOZS-1767: BAJA_HEAD_COACH lleva a Equipo, sin nombres en el texto", async () => {
    expect(payloadPara(1, "BAJA_HEAD_COACH")).toEqual({
      title: "GOZSter",
      body: "Hay novedades en un pedido de baja del equipo.",
      url: "/studio/equipo",
      tag: "gozs-baja-head-coach",
    });
    const d = deps({
      reclamarPendientes: vi.fn().mockResolvedValue([{ id: "b1", destinatario_id: "head1", tipo: "BAJA_HEAD_COACH" }]),
      subs: [sub("sh1", "head1")],
    });
    expect(await procesarCola(d)).toMatchObject({ procesados: 1, enviados: 1 });
    expect((d.enviar as Mock).mock.calls[0]![1].url).toBe("/studio/equipo");
  });
});

describe("enviar-push: autorizado", () => {
  it("solo acepta el bearer exacto de service_role", () => {
    expect(autorizado("Bearer clave", "clave")).toBe(true);
    expect(autorizado("Bearer otra!", "clave")).toBe(false);
    expect(autorizado("Bearer clave", undefined)).toBe(false);
    expect(autorizado(null, "clave")).toBe(false);
    expect(autorizado("clave", "clave")).toBe(false);
  });

  // GOZS-1837: en dev el cron mandaba un JWT service_role válido y la función
  // tenía otra clave en el entorno → 401 en cada corrida.
  const jwt = (claims: object) =>
    `eyJhbGciOiJIUzI1NiJ9.${btoa(JSON.stringify(claims)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_")}.firma`;

  it("acepta un JWT service_role del mismo proyecto aunque el entorno tenga otra clave", () => {
    const token = jwt({ iss: "supabase", ref: "twxlq", role: "service_role" });
    expect(autorizado(`Bearer ${token}`, "sb_secret_otra", "twxlq")).toBe(true);
    expect(autorizado(`Bearer ${token}`, undefined, "twxlq")).toBe(true);
  });

  it("rechaza anon, otro proyecto, tokens rotos o sin ref configurado", () => {
    const anon = jwt({ ref: "twxlq", role: "anon" });
    const otro = jwt({ ref: "otroproy", role: "service_role" });
    const propio = jwt({ ref: "twxlq", role: "service_role" });
    expect(autorizado(`Bearer ${anon}`, "clave", "twxlq")).toBe(false);
    expect(autorizado(`Bearer ${otro}`, "clave", "twxlq")).toBe(false);
    expect(autorizado("Bearer a.%%%.c", "clave", "twxlq")).toBe(false);
    expect(autorizado(`Bearer ${propio}`, "clave", undefined)).toBe(false);
  });

  it("refProyecto saca el ref del host de SUPABASE_URL", () => {
    expect(refProyecto("https://twxlq.supabase.co")).toBe("twxlq");
    expect(refProyecto(undefined)).toBeUndefined();
    expect(refProyecto("no es url")).toBeUndefined();
  });
});

describe("urlBase64ToBytes", () => {
  it("decodifica base64url sin padding", () => {
    expect(Array.from(urlBase64ToBytes("-_8"))).toEqual([251, 255]);
  });
});

describe("migración push_procesador_cola (PGlite)", () => {
  let db: PGlite;
  const U1 = "00000000-0000-0000-0000-0000000000a1";
  const U2 = "00000000-0000-0000-0000-0000000000a2";

  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES ('${U1}','a@t'),('${U2}','b@t');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia) VALUES
        ('${U1}','a@t','A','ENTRENADOR','ACTIVA'),('${U2}','b@t','B','ALUMNO','ACTIVA')
        ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, nombre_completo = EXCLUDED.nombre_completo;
    `);
  });

  it("reclamar marca como enviadas, respeta el límite y no repite filas", async () => {
    await db.exec(`
      INSERT INTO public.conversaciones (alumno_id, responsable_id) VALUES ('${U2}','${U1}');
    `);
    const conv = (await db.query<{ id: string }>(`SELECT id FROM public.conversaciones LIMIT 1`)).rows[0]!.id;
    for (let i = 0; i < 3; i++) {
      await db.query(`INSERT INTO public.mensajes (conversacion_id, remitente_id, contenido) VALUES ($1,$2,'hola')`, [conv, U2]);
    }
    const pend = (await db.query(`SELECT count(*)::int AS n FROM public.push_cola WHERE enviado_at IS NULL`)).rows[0] as { n: number };
    expect(pend.n).toBeGreaterThanOrEqual(3);

    const a = await db.query(`SELECT * FROM public.reclamar_push_pendientes(2)`);
    expect(a.rows).toHaveLength(2);
    const b = await db.query(`SELECT * FROM public.reclamar_push_pendientes(100)`);
    expect(b.rows).toHaveLength(pend.n - 2);
    const c = await db.query(`SELECT * FROM public.reclamar_push_pendientes(100)`);
    expect(c.rows).toHaveLength(0);
  });

  it("purgar borra solo lo enviado hace más de 7 días", async () => {
    await db.exec(`UPDATE public.push_cola SET enviado_at = now() - interval '8 days'`);
    const conv = (await db.query<{ id: string }>(`SELECT id FROM public.conversaciones LIMIT 1`)).rows[0]!.id;
    await db.query(`INSERT INTO public.mensajes (conversacion_id, remitente_id, contenido) VALUES ($1,$2,'nuevo')`, [conv, U2]);
    const borradas = (await db.query<{ n: number }>(`SELECT public.purgar_push_cola() AS n`)).rows[0]!.n;
    expect(borradas).toBeGreaterThan(0);
    const resto = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.push_cola`)).rows[0]!.n;
    expect(resto).toBeGreaterThan(0);
  });

  it("reclamar_push_pendientes retorna tipo MENSAJE_CHAT y SESION_COMPLETADA", async () => {
    await db.exec(`
      UPDATE public.perfiles SET profesor_asignado_id = '${U1}' WHERE id = '${U2}';
      DELETE FROM public.push_cola;
      INSERT INTO public.registro_sesiones (alumno_id, estado) VALUES ('${U2}', 'COMPLETADA');
    `);
    const conv = (await db.query<{ id: string }>(`SELECT id FROM public.conversaciones LIMIT 1`)).rows[0]!.id;
    await db.query(`INSERT INTO public.mensajes (conversacion_id, remitente_id, contenido) VALUES ($1,$2,'ping')`, [conv, U2]);

    const filas = (
      await db.query<{ id: string; destinatario_id: string; tipo: string }>(
        `SELECT id::text, destinatario_id::text, tipo FROM public.reclamar_push_pendientes(100) ORDER BY tipo`,
      )
    ).rows;
    expect(filas.map((f) => ({ destinatario_id: f.destinatario_id, tipo: f.tipo }))).toEqual([
      { destinatario_id: U1, tipo: "MENSAJE_CHAT" },
      { destinatario_id: U1, tipo: "SESION_COMPLETADA" },
    ]);
  });

  it("GOZS-1075: reclamar_push_pendientes expone cierre_automatico de la sesión (false para chat/manual)", async () => {
    await db.exec(`
      DELETE FROM public.push_cola;
      INSERT INTO public.registro_sesiones (alumno_id, estado, cierre_automatico) VALUES ('${U2}', 'COMPLETADA', true);
    `);
    const conv = (await db.query<{ id: string }>(`SELECT id FROM public.conversaciones LIMIT 1`)).rows[0]!.id;
    await db.query(`INSERT INTO public.mensajes (conversacion_id, remitente_id, contenido) VALUES ($1,$2,'pong')`, [conv, U2]);

    const filas = (
      await db.query<{ tipo: string; cierre_automatico: boolean }>(
        `SELECT tipo, cierre_automatico FROM public.reclamar_push_pendientes(100) ORDER BY tipo`,
      )
    ).rows;
    expect(filas).toEqual([
      { tipo: "MENSAJE_CHAT", cierre_automatico: false },
      { tipo: "SESION_COMPLETADA", cierre_automatico: true },
    ]);
  });
});

describe("GOZS-1257: invocar_enviar_push sin config de Vault (PGlite)", () => {
  let db: PGlite;
  const U1 = "00000000-0000-0000-0000-0000000000b1";
  const U2 = "00000000-0000-0000-0000-0000000000b2";
  const llamadas = async () =>
    (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM net.llamadas`)).rows[0]!.n;

  beforeAll(async () => {
    db = await crearDbMigrada();
    // Stubs de Vault y pg_net: la función los resuelve en tiempo de ejecución.
    await db.exec(`
      CREATE SCHEMA IF NOT EXISTS vault;
      CREATE TABLE vault.decrypted_secrets (name TEXT, decrypted_secret TEXT);
      CREATE SCHEMA IF NOT EXISTS net;
      CREATE TABLE net.llamadas (url TEXT NOT NULL, auth TEXT);
      CREATE FUNCTION net.http_post(url TEXT, headers JSONB, body JSONB) RETURNS BIGINT
        LANGUAGE sql AS $$ INSERT INTO net.llamadas VALUES (url, headers->>'Authorization') RETURNING 1::bigint $$;
      INSERT INTO auth.users (id, email) VALUES ('${U1}','c@t'),('${U2}','d@t');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia) VALUES
        ('${U1}','c@t','C','ENTRENADOR','ACTIVA'),('${U2}','d@t','D','ALUMNO','ACTIVA')
        ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, nombre_completo = EXCLUDED.nombre_completo;
      INSERT INTO public.conversaciones (alumno_id, responsable_id) VALUES ('${U2}','${U1}');
    `);
  });

  it("sin pendientes no llama", async () => {
    await db.exec(`UPDATE public.push_cola SET enviado_at = now() WHERE enviado_at IS NULL`);
    const r = (await db.query<{ r: string }>(`SELECT public.invocar_enviar_push() AS r`)).rows[0]!.r;
    expect(r).toBe("sin_pendientes");
    expect(await llamadas()).toBe(0);
  });

  it("con pendientes y sin secretos no llama a net.http_post ni falla", async () => {
    const conv = (await db.query<{ id: string }>(`SELECT id FROM public.conversaciones LIMIT 1`)).rows[0]!.id;
    await db.query(`INSERT INTO public.mensajes (conversacion_id, remitente_id, contenido) VALUES ($1,$2,'hola')`, [conv, U2]);
    const r = (await db.query<{ r: string }>(`SELECT public.invocar_enviar_push() AS r`)).rows[0]!.r;
    expect(r).toBe("sin_configuracion");
    expect(await llamadas()).toBe(0);
  });

  it("con un solo secreto tampoco llama", async () => {
    await db.exec(`INSERT INTO vault.decrypted_secrets VALUES ('gozster_functions_url','https://x.test/functions/v1')`);
    const r = (await db.query<{ r: string }>(`SELECT public.invocar_enviar_push() AS r`)).rows[0]!.r;
    expect(r).toBe("sin_configuracion");
    expect(await llamadas()).toBe(0);
  });

  it("con ambos secretos llama con URL no nula a /enviar-push", async () => {
    await db.exec(`INSERT INTO vault.decrypted_secrets VALUES ('gozster_service_key','k')`);
    const r = (await db.query<{ r: string }>(`SELECT public.invocar_enviar_push() AS r`)).rows[0]!.r;
    expect(r).toBe("invocada");
    const fila = (await db.query<{ url: string; auth: string }>(`SELECT url, auth FROM net.llamadas`)).rows;
    expect(fila).toEqual([{ url: "https://x.test/functions/v1/enviar-push", auth: "Bearer k" }]);
  });

  it("anon y authenticated no pueden ejecutarla", async () => {
    const r = await db.query<{ anon: boolean; auth: boolean }>(`
      SELECT has_function_privilege('anon', 'public.invocar_enviar_push()', 'EXECUTE') AS anon,
             has_function_privilege('authenticated', 'public.invocar_enviar_push()', 'EXECUTE') AS auth`);
    expect(r.rows[0]).toEqual({ anon: false, auth: false });
  });
});
