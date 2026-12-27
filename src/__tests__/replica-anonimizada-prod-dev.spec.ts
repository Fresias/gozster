import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  DOMINIO_REPLICA,
  PROYECTO_DEV,
  PROYECTO_PRODUCCION,
  REGLAS,
  SQL_COLUMNAS,
  TEXTO_ANONIMO,
  agruparColumnas,
  anonimizarTablas,
  buscarFugas,
  columnasSinRegla,
  construirIdentidades,
  construirPii,
  crearClienteDev,
  crearClienteProd,
  elegirCuentasPrueba,
  ejecutarReplica,
  parsearArgs,
  type ClienteDev,
  type ClienteProd,
} from "../../scripts/replica-anonimizada-prod-dev.mjs";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// "Prod" de prueba: datos personales reales escondidos donde un anonimizador
// ingenuo no mira (nombre del plan, jsonb de auditoría, concepto del cobro,
// mensajes, teléfono dentro de un texto, endpoint de push, video del alumno).
const ADMIN = "00000000-0000-4000-8000-0000000000a1";
const ADMIN_2 = "00000000-0000-4000-8000-0000000000a2";
const COACH = "00000000-0000-4000-8000-0000000000c1";
const COACH_2 = "00000000-0000-4000-8000-0000000000c2";
const ALU = "00000000-0000-4000-8000-0000000000d1";
const ALU_2 = "00000000-0000-4000-8000-0000000000d2";
const SIN_PERFIL = "00000000-0000-4000-8000-0000000000e1";
const PLAN = "00000000-0000-4000-8000-000000000b01";
const DIA = "00000000-0000-4000-8000-000000000c01";
const EJ = "00000000-0000-4000-8000-000000000a01";
const SES = "00000000-0000-4000-8000-000000000d01";
const CONV = "00000000-0000-4000-8000-000000000f01";
const MEMB = "00000000-0000-4000-8000-000000000f02";
const CONTR = "00000000-0000-4000-8000-000000000f03";
const COBRO = "00000000-0000-4000-8000-000000000f04";

const REALES = [
  "gonzalo.real@gmail.com",
  "Gonzalo Fernández",
  "coach.real@hotmail.com",
  "Lucía Benítez",
  "martina.perez@yahoo.com",
  "Martina Pérez",
  "Martina",
  "Pérez",
  "Perez",
  "1155554444",
  "+54 11 5555-4444",
  "otro.coach@gmail.com",
  "sin.perfil@gmail.com",
  "fcm.googleapis.com",
];

const AUTH_EXTRA = `
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS last_sign_in_at timestamptz,
    ADD COLUMN IF NOT EXISTS confirmation_token text, ADD COLUMN IF NOT EXISTS recovery_token text,
    ADD COLUMN IF NOT EXISTS email_change_token_new text, ADD COLUMN IF NOT EXISTS email_change text;
  CREATE TABLE IF NOT EXISTS auth.identities (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), provider_id text NOT NULL,
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, identity_data jsonb NOT NULL,
    provider text NOT NULL, last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz
  );
`;

const PROD = `
  INSERT INTO auth.users (id, email, created_at) VALUES
    ('${ADMIN}','gonzalo.real@gmail.com','2025-01-01'),('${ADMIN_2}','otro.admin@gmail.com','2025-01-02'),
    ('${COACH}','coach.real@hotmail.com','2025-02-01'),('${COACH_2}','otro.coach@gmail.com','2025-02-02'),
    ('${ALU}','martina.perez@yahoo.com','2025-03-01'),('${ALU_2}','juan.alumno@gmail.com','2025-03-02'),
    ('${SIN_PERFIL}','sin.perfil@gmail.com','2025-04-01');
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, profesor_asignado_id, telefono, peso_corporal_kg) VALUES
    ('${ADMIN}','gonzalo.real@gmail.com','Gonzalo Fernández','ADMIN','ACTIVA',NULL,NULL,NULL),
    ('${ADMIN_2}','otro.admin@gmail.com','Rodrigo Admin Real','ADMIN','ACTIVA',NULL,NULL,NULL),
    ('${COACH}','coach.real@hotmail.com','Lucía Benítez','ENTRENADOR','ACTIVA',NULL,NULL,NULL),
    ('${COACH_2}','otro.coach@gmail.com','Esteban Quiroga','ENTRENADOR','ACTIVA',NULL,NULL,NULL),
    ('${ALU}','martina.perez@yahoo.com','Martina Pérez','ALUMNO','ACTIVA','${COACH}','+54 11 5555-4444',62.5),
    ('${ALU_2}','juan.alumno@gmail.com','Juan Sosa','ALUMNO','ACTIVA','${COACH}',NULL,80)
  ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, nombre_completo = EXCLUDED.nombre_completo, rol = EXCLUDED.rol,
    profesor_asignado_id = EXCLUDED.profesor_asignado_id, telefono = EXCLUDED.telefono, peso_corporal_kg = EXCLUDED.peso_corporal_kg;
  UPDATE public.perfiles SET nombre_preferido = 'Martu' WHERE id = '${ALU}';

  INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJ}','Sentadilla');
  INSERT INTO public.planes_entrenamiento (id, nombre, alumno_id, profesor_id, comentarios) VALUES
    ('${PLAN}','Plan Martina Pérez','${ALU}','${COACH}','Martina tiene la rodilla sensible');
  INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES ('${DIA}','${PLAN}','Día A de Martina',1);
  INSERT INTO public.ejercicios_en_rutina (dia_id, ejercicio_id, orden, series, repeticiones) VALUES ('${DIA}','${EJ}',1,3,'8');
  INSERT INTO public.registro_sesiones (id, alumno_id, dia_id) VALUES ('${SES}','${ALU}','${DIA}');
  INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, video_url, notas) VALUES
    ('${SES}','${EJ}',1,100,'https://videos.example/martina.mp4','Martina subió bien');
  INSERT INTO public.conversaciones (id, alumno_id) VALUES ('${CONV}','${ALU}');
  INSERT INTO public.mensajes (conversacion_id, remitente_id, contenido) VALUES
    ('${CONV}','${COACH}','Hola Martina, llamame al 1155554444 o escribime a coach.real@hotmail.com');
  INSERT INTO public.push_suscripciones (usuario_id, endpoint, p256dh, auth) VALUES
    ('${ALU}','https://fcm.googleapis.com/fcm/send/abc','clave-p256dh-real','clave-auth-real');
  INSERT INTO public.auditoria_cambios (entidad, entidad_id, accion, usuario_id, valores_anteriores, valores_nuevos) VALUES
    ('perfiles','${ALU}','UPDATE','${COACH}',
     '{"email":"martina.perez@yahoo.com","nombre_completo":"Martina Pérez","telefono":"+54 11 5555-4444"}',
     '{"email":"martina.nueva@gmail.com","nombre_completo":"Martina Perez","notas":"cambio pedido por Martina","peso_corporal_kg":61}');
  INSERT INTO public.planes_membresia (id, nombre, limite_semanal, cantidad_actividades, duracion_meses, precio)
    VALUES ('${MEMB}','Pase libre',NULL,2,1,30000);
  INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, plan_membresia_id, precio_pactado)
    VALUES ('${CONTR}','${ALU}','PRESENCIAL',5,CURRENT_DATE - 10,CURRENT_DATE + 30,'VIGENTE','${MEMB}',30000);
  INSERT INTO public.cobros (id, contratacion_id, alumno_id, periodo, monto, fecha_vencimiento, concepto) VALUES
    ('${COBRO}','${CONTR}','${ALU}',date_trunc('month', CURRENT_DATE)::date,30000,CURRENT_DATE + 5,'Cuota de Martina Perez');
  INSERT INTO public.pagos (contratacion_id, alumno_id, cobro_id, monto, medio_pago, idempotency_key, confirmado_por) VALUES
    ('${CONTR}','${ALU}','${COBRO}',30000,'EFECTIVO','pago-1','${COACH}');
`;

// Dev arranca con datos propios que la réplica debe reemplazar.
const DEV_PREVIO = `
  INSERT INTO auth.users (id, email) VALUES ('00000000-0000-4000-8000-0000000000ff','dogfood-viejo@dogfood.invalid');
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia)
    VALUES ('00000000-0000-4000-8000-0000000000ff','dogfood-viejo@dogfood.invalid','Dogfood viejo','ALUMNO','ACTIVA')
    ON CONFLICT (id) DO NOTHING;
`;

async function filas(db: PGlite, sql: string): Promise<any[]> {
  const resultados = await db.exec(sql);
  return (resultados.at(-1)?.rows ?? []) as any[];
}

function clienteProd(db: PGlite): ClienteProd & { consultas: string[] } {
  const consultas: string[] = [];
  return {
    consultas,
    leer: async (sql) => {
      consultas.push(sql);
      return filas(db, sql);
    },
  };
}

function clienteDev(db: PGlite): ClienteDev & { escrituras: string[]; passwords: string[] } {
  const escrituras: string[] = [];
  const passwords: string[] = [];
  return {
    escrituras,
    passwords,
    sql: async (sql) => {
      if (!/^\s*select\b/i.test(sql)) escrituras.push(sql);
      return filas(db, sql);
    },
    fijarPassword: async (id) => {
      passwords.push(id);
    },
  };
}

async function volcado(db: PGlite): Promise<string> {
  const tablas = await filas(
    db,
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`
  );
  const partes: string[] = [JSON.stringify(await filas(db, "SELECT * FROM auth.users"))];
  partes.push(JSON.stringify(await filas(db, "SELECT * FROM auth.identities")));
  for (const { table_name } of tablas) partes.push(JSON.stringify(await filas(db, `SELECT * FROM public."${table_name}"`)));
  return partes.join("\n");
}

describe("réplica anonimizada prod → dev (GOZS-1753)", () => {
  let prod: PGlite;
  let dev: PGlite;

  beforeAll(async () => {
    [prod, dev] = await Promise.all([crearDbMigrada(), crearDbMigrada()]);
    await prod.exec(AUTH_EXTRA + PROD);
    await dev.exec(AUTH_EXTRA + DEV_PREVIO);
  }, 120_000);

  afterAll(async () => {
    await Promise.all([prod?.close(), dev?.close()]);
  });

  it("cada columna de texto, json o arreglo del esquema migrado tiene regla, y cada regla apunta a una columna real", async () => {
    const columnas = agruparColumnas(await filas(prod, SQL_COLUMNAS));
    expect(columnasSinRegla(columnas)).toEqual([]);
    const inexistentes = Object.entries(REGLAS).flatMap(([tabla, reglas]) =>
      Object.keys(reglas).filter((col) => !columnas[tabla]?.some((c) => c.nombre === col)).map((col) => `${tabla}.${col}`)
    );
    expect(inexistentes).toEqual([]);
  });

  it("una columna de texto nueva sin regla aborta antes de leer filas", async () => {
    const columnas = agruparColumnas(await filas(prod, SQL_COLUMNAS));
    columnas.perfiles!.push({ nombre: "dni", tipo: "text", generada: false, pk: 0 });
    expect(columnasSinRegla(columnas)).toEqual(["perfiles.dni"]);
  });

  it("trampa: sin anonimizar, el detector encuentra los datos reales en texto, jsonb y teléfono", async () => {
    const tablas = {
      perfiles: await filas(prod, "SELECT * FROM public.perfiles"),
      mensajes: await filas(prod, "SELECT * FROM public.mensajes"),
      auditoria_cambios: await filas(prod, "SELECT * FROM public.auditoria_cambios"),
      cobros: await filas(prod, "SELECT * FROM public.cobros"),
    };
    const usuarios = await filas(prod, "SELECT id, email, created_at FROM auth.users");
    const cuentas = elegirCuentasPrueba({ perfiles: tablas.perfiles }, { admin: ADMIN });
    const identidades = construirIdentidades(tablas.perfiles, usuarios, cuentas);
    const pii = construirPii(tablas.perfiles, usuarios, identidades);

    const fugasCrudas = buscarFugas(tablas, usuarios, pii);
    const lugares = new Set(fugasCrudas.map((f) => `${f.tabla}.${f.columna}`));
    expect(lugares).toEqual(
      new Set([
        "perfiles.email", "perfiles.nombre_completo", "perfiles.nombre_preferido", "perfiles.telefono",
        "mensajes.contenido", "auditoria_cambios.valores_anteriores", "auditoria_cambios.valores_nuevos",
        "cobros.concepto", "auth.users.email",
      ])
    );
    expect(buscarFugas(anonimizarTablas(tablas, { pii, identidades }), [], pii)).toEqual([]);
  });

  it("con más de un ADMIN y sin --admin no adivina cuál es Gonzalo", async () => {
    const perfiles = await filas(prod, "SELECT * FROM public.perfiles");
    expect(() => elegirCuentasPrueba({ perfiles })).toThrow(/hay \d+ ADMIN.*--admin/s);
    expect(() => elegirCuentasPrueba({ perfiles }, { admin: "00000000-0000-4000-8000-000000000999" })).toThrow(/no existe/);
  });

  it("dry-run: lee prod solo con SELECT, informa conteos y no escribe en dev", async () => {
    const p = clienteProd(prod);
    const d = clienteDev(dev);
    const resumen = await ejecutarReplica({ prod: p, dev: d, cuentas: { admin: ADMIN } });

    expect(resumen.ejecutado).toBe(false);
    expect(d.escrituras).toEqual([]);
    expect(p.consultas.every((q) => /^\s*select\b/i.test(q))).toBe(true);
    expect(resumen.fugas).toBe(0);
    const [{ n: perfiles }] = await filas(prod, "SELECT count(*)::int AS n FROM public.perfiles");
    const [{ n: usuarios }] = await filas(prod, "SELECT count(*)::int AS n FROM auth.users");
    expect(perfiles).toBeGreaterThanOrEqual(6);
    expect(resumen.conteosProd.perfiles).toBe(perfiles);
    expect(resumen.usuariosAuth).toBe(usuarios);
    // Coach por defecto: el que tiene más alumnos asignados; alumno: el de más sesiones.
    expect(resumen.cuentasPrueba).toEqual({
      admin: { id: ADMIN, email: `admin@${DOMINIO_REPLICA}` },
      coach: { id: COACH, email: `coach@${DOMINIO_REPLICA}` },
      alumno: { id: ALU, email: `alumno@${DOMINIO_REPLICA}` },
    });
    expect(await filas(dev, "SELECT count(*)::int AS n FROM auth.users WHERE email LIKE 'dogfood-%'")).toEqual([{ n: 1 }]);
  });

  it("--execute: dev queda con las mismas tablas, ids y conteos que prod, sin ningún dato real y con cuentas de prueba", async () => {
    const p = clienteProd(prod);
    const d = clienteDev(dev);
    const resumen = await ejecutarReplica({
      prod: p,
      dev: d,
      ejecutar: true,
      cuentas: { admin: ADMIN },
      password: "contraseña-de-dev-123",
    });

    expect(resumen.ejecutado).toBe(true);
    expect(p.consultas.every((q) => /^\s*select\b/i.test(q))).toBe(true);

    // Mismas tablas y conteos.
    const tablas = Object.keys(resumen.conteosProd);
    expect(tablas.length).toBeGreaterThan(30);
    for (const t of tablas) {
      const [{ n: enProd }] = await filas(prod, `SELECT count(*)::int AS n FROM public."${t}"`);
      const [{ n: enDev }] = await filas(dev, `SELECT count(*)::int AS n FROM public."${t}"`);
      expect({ t, n: enDev }).toEqual({ t, n: enProd });
    }

    // Mismos ids y relaciones; el dato de dev anterior ya no está.
    const idsProd = (await filas(prod, "SELECT id FROM auth.users ORDER BY id")).map((f) => f.id);
    expect((await filas(dev, "SELECT id FROM auth.users ORDER BY id")).map((f) => f.id)).toEqual(idsProd);
    expect(await filas(dev, `SELECT alumno_id, profesor_id FROM public.planes_entrenamiento WHERE id = '${PLAN}'`)).toEqual([
      { alumno_id: ALU, profesor_id: COACH },
    ]);
    expect(await filas(dev, "SELECT count(*)::int AS n FROM auth.identities")).toEqual([{ n: idsProd.length }]);

    // Ningún mail, nombre, teléfono o endpoint real en ninguna tabla de dev.
    const todo = await volcado(dev);
    for (const real of REALES) expect(todo.toLowerCase()).not.toContain(real.toLowerCase());
    expect(await filas(dev, "SELECT count(*)::int AS n FROM auth.users WHERE email NOT LIKE '%@replica.gozster.test'")).toEqual([
      { n: 0 },
    ]);

    // Lo anonimizado sigue siendo usable.
    const [alumna] = await filas(dev, `SELECT * FROM public.perfiles WHERE id = '${ALU}'`);
    expect(alumna.email).toBe(`alumno@${DOMINIO_REPLICA}`);
    expect(alumna.nombre_completo).toBe("Alumno Prueba");
    expect(Number(alumna.peso_corporal_kg)).toBeGreaterThanOrEqual(56.2);
    expect(Number(alumna.peso_corporal_kg)).toBeLessThanOrEqual(68.8);
    const [plan] = await filas(dev, `SELECT nombre, comentarios FROM public.planes_entrenamiento WHERE id = '${PLAN}'`);
    expect(plan).toEqual({ nombre: "Plan Alumno Prueba", comentarios: TEXTO_ANONIMO });
    const [serie] = await filas(dev, "SELECT peso_kg, video_url FROM public.registro_series");
    expect({ peso: Number(serie.peso_kg), video: serie.video_url }).toEqual({ peso: 100, video: null });
    const [pago] = await filas(dev, "SELECT monto FROM public.pagos");
    expect(Number(pago.monto)).toBe(30000);

    // Cuentas de prueba: contraseña conocida de dev fijada por Admin API.
    expect(d.passwords.sort()).toEqual([ADMIN, ALU, COACH].sort());
    // Re-ejecutar es idempotente.
    const otra = await ejecutarReplica({ prod: p, dev: d, ejecutar: true, cuentas: { admin: ADMIN }, password: "contraseña-de-dev-123" });
    expect(otra.conteosDev).toEqual(resumen.conteosDev);
  }, 60_000);

  it("--execute exige contraseña de prueba de 12+ caracteres antes de tocar nada", async () => {
    const d = clienteDev(dev);
    await expect(
      ejecutarReplica({ prod: clienteProd(prod), dev: d, ejecutar: true, cuentas: { admin: ADMIN }, password: "corta" })
    ).rejects.toThrow(/REPLICA_PASSWORD_PRUEBA/);
    expect(d.escrituras).toEqual([]);
  });
});

describe("clientes de la Management API", () => {
  it("prod solo acepta un SELECT y lo manda con read_only al proyecto de producción", async () => {
    const fetchImpl = vi.fn(async () => new Response("[]", { status: 200 }));
    const prod = crearClienteProd({ accessToken: "t", fetchImpl: fetchImpl as unknown as typeof fetch });

    await prod.leer("SELECT 1;");
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://api.supabase.com/v1/projects/${PROYECTO_PRODUCCION}/database/query`);
    expect(JSON.parse(init.body as string)).toEqual({ query: "SELECT 1", read_only: true });

    for (const sql of ["DELETE FROM public.perfiles", "SELECT 1; DROP TABLE public.perfiles", "TRUNCATE public.pagos"]) {
      await expect(prod.leer(sql)).rejects.toThrow(/solo se permite un SELECT/);
    }
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("dev escribe solo en el proyecto dev y rechaza una service key de otro proyecto", async () => {
    const fetchImpl = vi.fn(async () => new Response("[]", { status: 200 }));
    const jwtProd = `x.${Buffer.from(JSON.stringify({ ref: PROYECTO_PRODUCCION })).toString("base64url")}.y`;
    const dev = crearClienteDev({ accessToken: "t", serviceRoleKey: jwtProd, fetchImpl: fetchImpl as unknown as typeof fetch });

    await dev.sql("SELECT 1");
    expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toContain(`/projects/${PROYECTO_DEV}/`);
    await expect(dev.fijarPassword("id", "contraseña-de-dev-123")).rejects.toThrow(/no a dev/);
  });

  it("parsearArgs acepta uuids de las cuentas y rechaza lo demás", () => {
    expect(parsearArgs(["--execute", "--admin", ADMIN])).toEqual({ ejecutar: true, cuentas: { admin: ADMIN } });
    expect(() => parsearArgs(["--coach", "lucia@gmail.com"])).toThrow(/uuid/);
    expect(() => parsearArgs(["--prod-write"])).toThrow(/desconocido/);
  });
});
