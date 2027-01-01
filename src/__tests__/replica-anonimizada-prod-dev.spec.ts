import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PROYECTO_DEV,
  PROYECTO_PRODUCCION,
  anonimizarFila,
  columnasSinClasificar,
  crearClientes,
  errorSinDatos,
  replicar,
  soloLectura,
  validarProyectoDev,
  valorAnonimo,
  verificar,
} from "../../scripts/replica-anonimizada-prod-dev.mjs";
import { crearDbMigrada } from "./helpers/pglite-migrada";

const COACH = "00000000-0000-4000-8000-0000000000e1";
const ALU = "00000000-0000-4000-8000-0000000000e2";
const ADMIN = "00000000-0000-4000-8000-0000000000e3";
const DEV_VIEJO = "00000000-0000-4000-8000-0000000000f9";
const PLAN = "00000000-0000-4000-8000-000000000b03";
const DIA = "00000000-0000-4000-8000-000000000c03";
const SES = "00000000-0000-4000-8000-000000000d03";
const CONV = "00000000-0000-4000-8000-000000000a11";
const MEMBRESIA = "00000000-0000-4000-8000-000000000f01";
const CONTR = "00000000-0000-4000-8000-000000000e03";
const COBRO = "00000000-0000-4000-8000-000000000e11";
const EJ = "00000000-0000-4000-8000-000000000a01";

// Datos "reales" de prod: cada literal personal tiene que desaparecer de dev.
const PII = {
  emailAlu: "lucia.perez@gmail.test",
  nombreAlu: "Lucía Pérez",
  telAlu: "+5491155550101",
  emailCoach: "gonzalo@gozs.test",
  nombreCoach: "Gonzalo Real",
  mensaje: "Lucía, mañana te paso la rutina nueva",
  nota: "Dolor lumbar tras la mudanza",
  plan: "Plan Lucía Pérez",
  push: "https://fcm.googleapis.com/fcm/send/secreto-real",
  idem: "pago-lucia-1",
  conceptoCobro: "Cuota de Lucía Pérez",
  // Pago informado por el alumno y rechazado: motivo libre y nombre de la foto del comprobante.
  idemInforme: "informe-lucia-1",
  motivoRechazo: "Lucía, la transferencia no figura en la cuenta",
  comprobante: "transferencia-lucia-perez",
};

// Se siembra sin triggers (replica) para que prod tenga solo lo que se inserta aquí.
const SEMILLA_PROD = `
  SET session_replication_role = replica;
  INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data, encrypted_password) VALUES
    ('${COACH}','${PII.emailCoach}','{"rol":"ENTRENADOR"}','{"nombre_completo":"${PII.nombreCoach}"}','$2a$10$hashreal'),
    ('${ALU}','${PII.emailAlu}','{"rol":"ALUMNO"}','{"nombre_completo":"${PII.nombreAlu}"}','$2a$10$hashreal'),
    ('${ADMIN}','admin@gozs.test','{"rol":"ADMIN"}','{}','$2a$10$hashreal');
  INSERT INTO public.perfiles (id, email, nombre_completo, telefono, rol, profesor_asignado_id, estado_membresia) VALUES
    ('${COACH}','${PII.emailCoach}','${PII.nombreCoach}',NULL,'ENTRENADOR',NULL,'ACTIVA'),
    ('${ADMIN}','admin@gozs.test','Admin Real',NULL,'ADMIN',NULL,'ACTIVA'),
    ('${ALU}','${PII.emailAlu}','${PII.nombreAlu}','${PII.telAlu}','ALUMNO','${COACH}','ACTIVA');
  INSERT INTO public.planes_membresia (id, nombre, limite_semanal, cantidad_actividades, duracion_meses, precio)
    VALUES ('${MEMBRESIA}','Pase libre',NULL,2,1,30000);
  INSERT INTO public.planes_entrenamiento (id, nombre, alumno_id, profesor_id, comentarios) VALUES
    ('${PLAN}','${PII.plan}','${ALU}','${COACH}','${PII.nota}');
  INSERT INTO public.ejercicios (id, nombre, creado_por) VALUES ('${EJ}','Sentadilla replica',NULL);
  INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES ('${DIA}','${PLAN}','Día A',1);
  INSERT INTO public.registro_sesiones (id, alumno_id, dia_id) VALUES ('${SES}','${ALU}','${DIA}');
  INSERT INTO public.alumno_historial_dolor (alumno_id, sesion_id, ejercicio_id, zona_articular, notas_alumno)
    VALUES ('${ALU}','${SES}','${EJ}','LUMBAR','${PII.nota}');
  INSERT INTO public.conversaciones (id, alumno_id, responsable_id) VALUES ('${CONV}','${ALU}','${COACH}');
  INSERT INTO public.mensajes (conversacion_id, remitente_id, contenido) VALUES ('${CONV}','${COACH}','${PII.mensaje}');
  INSERT INTO public.push_suscripciones (usuario_id, endpoint, p256dh, auth)
    VALUES ('${ALU}','${PII.push}','clave-real','auth-real');
  INSERT INTO public.contrataciones
    (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, plan_membresia_id, precio_pactado) VALUES
    ('${CONTR}','${ALU}','PRESENCIAL',5,CURRENT_DATE - 10,CURRENT_DATE + 30,'VIGENTE','${MEMBRESIA}',30000);
  INSERT INTO public.cobros (id, contratacion_id, alumno_id, periodo, monto, fecha_vencimiento, concepto) VALUES
    ('${COBRO}','${CONTR}','${ALU}',date_trunc('month', CURRENT_DATE)::date,30000,CURRENT_DATE + 5,'${PII.conceptoCobro}');
  INSERT INTO public.pagos (contratacion_id, alumno_id, cobro_id, monto, medio_pago, idempotency_key, confirmado_por, nota)
    VALUES ('${CONTR}','${ALU}','${COBRO}',30000,'EFECTIVO','${PII.idem}','${COACH}','${PII.nota}');
  INSERT INTO public.pagos
    (contratacion_id, alumno_id, cobro_id, monto, medio_pago, estado, idempotency_key,
     comprobante_path, informado_por, informado_at, resuelto_por, resuelto_at, motivo_rechazo)
    VALUES ('${CONTR}','${ALU}','${COBRO}',30000,'TRANSFERENCIA','RECHAZADO','${PII.idemInforme}',
     '${ALU}/${PII.comprobante}.png','${ALU}',now() - interval '2 days','${ADMIN}',now() - interval '1 day','${PII.motivoRechazo}');
  SET session_replication_role = origin;
`;

// Dev arranca con otros datos (una cuenta dogfood) que la réplica tiene que reemplazar.
const SEMILLA_DEV = `
  INSERT INTO auth.users (id, email) VALUES ('${DEV_VIEJO}','dogfood-coach@dogfood.invalid');
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia)
    VALUES ('${DEV_VIEJO}','dogfood-coach@dogfood.invalid','dogfood','ENTRENADOR','ACTIVA')
  ON CONFLICT (id) DO NOTHING;
`;

function soloSelectDe(db: PGlite) {
  const enviadas: string[] = [];
  const leerProd = vi.fn(async (sql: string) => {
    enviadas.push(soloLectura(sql));
    return (await db.query(sql)).rows;
  });
  return { leerProd, enviadas };
}

function escribirEn(db: PGlite) {
  return vi.fn(async (sql: string) => {
    const resultados = await db.exec(sql);
    return resultados.at(-1)?.rows ?? [];
  });
}

async function huellaBase(db: PGlite): Promise<string> {
  const tablas = await db.query<{ t: string }>(
    `SELECT c.oid::regclass::text AS t FROM pg_class c
      WHERE c.relkind = 'r' AND c.relnamespace IN ('public'::regnamespace, 'auth'::regnamespace) ORDER BY 1`,
  );
  const partes: string[] = [];
  for (const { t } of tablas.rows) {
    const r = await db.query<{ h: string }>(`SELECT coalesce(md5(string_agg(x::text, '|' ORDER BY x::text)), '') h FROM ${t} x`);
    partes.push(`${t}:${r.rows[0]!.h}`);
  }
  return partes.join("\n");
}

describe("replica-anonimizada: guardas", () => {
  it("a prod solo viaja un SELECT de una sentencia", () => {
    expect(soloLectura("select 1 as r")).toBe("select 1 as r");
    expect(() => soloLectura("delete from perfiles")).toThrow(/SELECT/);
    expect(() => soloLectura("select 1; delete from perfiles")).toThrow(/SELECT/);
    expect(() => soloLectura("with x as (delete from perfiles returning *) select * from x")).toThrow(/escritura/);
    expect(() => soloLectura("select * from perfiles for update")).toThrow(/escritura/);
  });

  it("solo escribe en gozster-dev", () => {
    expect(validarProyectoDev(PROYECTO_DEV)).toBe(PROYECTO_DEV);
    expect(() => validarProyectoDev(PROYECTO_PRODUCCION)).toThrow(/PRODUCCIÓN/);
    expect(() => validarProyectoDev("otro")).toThrow(/no permitido/);
  });

  it("el cliente manda read_only a prod y rechaza escrituras antes de llamar a la API", async () => {
    const fetchImpl = vi.fn(async () => new Response("[]", { status: 200 }));
    const c = crearClientes({ accessToken: "t", fetchImpl: fetchImpl as unknown as typeof fetch });
    await c.leerProd("select 1 as r");
    await c.consultarDev("begin; select 1; commit;");
    await expect(c.leerProd("truncate perfiles")).rejects.toThrow(/SELECT/);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const [urlProd, initProd] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const [urlDev] = fetchImpl.mock.calls[1] as unknown as [string, RequestInit];
    expect(urlProd).toContain(PROYECTO_PRODUCCION);
    expect(JSON.parse(initProd.body as string)).toMatchObject({ read_only: true });
    expect(urlDev).toContain(PROYECTO_DEV);
  });

  it("los errores no arrastran filas", () => {
    expect(errorSinDatos('ERROR: duplicate key\nDETAIL: Key (email)=(lucia@x) exists')).toBe("ERROR: duplicate key");
    expect(errorSinDatos("Failing row contains (lucia@x, Lucía)")).toBe("Failing row contains (…)");
  });

  it("anonimiza de forma determinista, por id y preservando null", () => {
    const fila = { id: ALU, email: PII.emailAlu, nombre_completo: PII.nombreAlu, telefono: null, rol: "ALUMNO" };
    const a = anonimizarFila("perfiles", fila);
    expect(a).toEqual(anonimizarFila("perfiles", fila));
    expect(a.email).not.toBe(PII.emailAlu);
    expect(a.email).toMatch(/@anon\.gozster\.invalid$/);
    expect(a.nombre_completo).not.toContain("Lucía");
    expect(a.telefono).toBeNull();
    expect(a.rol).toBe("ALUMNO");
    // El valor falso no depende del valor real: dos personas con el mismo nombre no quedan vinculadas.
    expect(valorAnonimo("nombre", "perfiles.nombre_completo", "otro-id", PII.nombreAlu)).not.toBe(a.nombre_completo);
  });

  it("la ruta de un comprobante conserva la carpeta del alumno y cambia el nombre del archivo", () => {
    const fila = { id: COBRO, alumno_id: ALU, comprobante_path: `${ALU}/${PII.comprobante}.webp`, motivo_rechazo: PII.motivoRechazo, nota: null };
    const a = anonimizarFila("pagos", fila);
    expect(a).toEqual(anonimizarFila("pagos", fila));
    expect(a.comprobante_path).toMatch(new RegExp(`^${ALU}/anon-[0-9a-f]{16}\\.webp$`));
    expect(a.comprobante_path).not.toContain("lucia");
    expect(a.motivo_rechazo).not.toContain("Lucía");
    expect(String(a.motivo_rechazo).length).toBeLessThanOrEqual(120);
    expect(a.nota).toBeNull();
    // Sin pago informado no hay ruta ni motivo: null se conserva.
    expect(anonimizarFila("pagos", { id: COBRO, comprobante_path: null, motivo_rechazo: null })).toMatchObject({ comprobante_path: null, motivo_rechazo: null });
    // Una carpeta que no es un id, o una extensión que no es de imagen, no se copian.
    const rara = String(valorAnonimo("ruta", "pagos.comprobante_path", COBRO, "lucia-perez/foto.lucia"));
    expect(rara).toMatch(/^[0-9a-f]{16}\/anon-[0-9a-f]{16}\.jpg$/);
    expect(rara).not.toContain("lucia");
  });

  it("una columna de texto sin clasificar se detecta", () => {
    const cols = [
      { table_schema: "public", table_name: "perfiles", column_name: "email", data_type: "text" },
      { table_schema: "public", table_name: "perfiles", column_name: "dni", data_type: "text" },
      { table_schema: "public", table_name: "perfiles", column_name: "peso", data_type: "numeric" },
    ];
    expect(columnasSinClasificar(cols, ["perfiles"])).toEqual(["perfiles.dni"]);
  });
});

/** GOZS-1763: el prod de hoy, sin la migración de la fundación multi-org. */
const SIN_FUNDACION = `
  DROP TABLE public.organizacion_miembros, public.organizacion_features, public.platform_admins, public.organizaciones CASCADE;
  DO $$ DECLARE v text; BEGIN
    FOR v IN SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'organizacion_id' LOOP
      -- CASCADE: también se van las políticas de aislamiento por org (GOZS-1765), que ese prod no tiene.
          EXECUTE format('ALTER TABLE public.%I DROP COLUMN organizacion_id CASCADE', v);
    END LOOP;
  END $$;
`;

describe("replica-anonimizada: prod → dev en PGlite migrada", () => {
  let prod: PGlite;
  let dev: PGlite;

  beforeEach(async () => {
    prod = await crearDbMigrada();
    dev = await crearDbMigrada();
    await prod.exec(SEMILLA_PROD);
    await dev.exec(SEMILLA_DEV);
  }, 120_000);
  afterEach(async () => {
    await prod.close();
    await dev.close();
  });

  it("replica con conteos iguales, FK íntegras, sin PII de prod y sin tocar prod; re-ejecutar deja dev igual", async () => {
    const huellaProd = await huellaBase(prod);
    const { leerProd, enviadas } = soloSelectDe(prod);
    const consultarDev = escribirEn(dev);

    const v1 = await replicar({ leerProd, consultarDev, passwordDev: "dev-pass" });
    expect(v1.conteosDistintos).toEqual([]);
    expect(v1.huerfanas).toEqual([]);
    expect(v1.coincidenciasPii).toEqual([]);
    expect(v1.ok).toBe(true);

    // Prod solo se leyó.
    expect(enviadas.length).toBeGreaterThan(0);
    expect(await huellaBase(prod)).toBe(huellaProd);

    // Conteos: perfiles y auth.users iguales a prod; la cuenta vieja de dev no queda.
    const n = async (db: PGlite, sql: string) => (await db.query<{ n: number }>(sql)).rows[0]!.n;
    for (const t of ["public.perfiles", "auth.users", "public.mensajes", "public.push_cola", "public.alertas_entrenador"]) {
      expect(await n(dev, `SELECT count(*)::int n FROM ${t}`)).toBe(await n(prod, `SELECT count(*)::int n FROM ${t}`));
    }
    expect(await n(dev, `SELECT count(*)::int n FROM auth.users WHERE id = '${DEV_VIEJO}'`)).toBe(0);

    // Ningún literal personal de prod aparece en dev (en ninguna tabla).
    const volcado = await huellaVolcado(dev);
    for (const valor of Object.values(PII)) expect(volcado).not.toContain(valor);
    expect(volcado).not.toContain("$2a$10$hashreal");

    // El pago informado llega entero y válido para las reglas de dev: la ruta del comprobante conserva la
    // carpeta del alumno y la extensión, con otro nombre de archivo; el motivo es texto anonimizado.
    const informados = (
      await dev.query<{ estado: string; comprobante_path: string; motivo_rechazo: string }>(
        `SELECT estado, comprobante_path, motivo_rechazo FROM public.pagos WHERE informado_at IS NOT NULL`,
      )
    ).rows;
    expect(informados).toHaveLength(1);
    expect(informados[0]!.estado).toBe("RECHAZADO");
    expect(informados[0]!.comprobante_path).toMatch(new RegExp(`^${ALU}/anon-[0-9a-f]{16}\\.png$`));
    expect(informados[0]!.motivo_rechazo).toMatch(/^Texto anonimizado [0-9a-f]{8}$/);

    // Relaciones y roles preservados; auth y perfil siguen con el mismo email.
    const perfiles = (
      await dev.query<{ id: string; rol: string; email: string; profesor_asignado_id: string | null; auth_email: string }>(
        `SELECT p.id, p.rol, p.email, p.profesor_asignado_id, u.email AS auth_email
           FROM public.perfiles p JOIN auth.users u ON u.id = p.id ORDER BY p.id`,
      )
    ).rows;
    const rolesProd = (await prod.query<{ id: string; rol: string }>(`SELECT id, rol FROM public.perfiles ORDER BY id`)).rows;
    expect(perfiles.map((p) => [p.id, p.rol])).toEqual(rolesProd.map((p) => [p.id, p.rol]));
    expect(perfiles.map((p) => [p.id, p.rol])).toEqual(
      expect.arrayContaining([
        [COACH, "ENTRENADOR"],
        [ALU, "ALUMNO"],
        [ADMIN, "ADMIN"],
      ]),
    );
    expect(perfiles.find((p) => p.id === ALU)!.profesor_asignado_id).toBe(COACH);
    for (const p of perfiles) expect(p.email).toBe(p.auth_email);
    // La contraseña común de dev funciona para todas las cuentas.
    expect(await n(dev, `SELECT count(*)::int n FROM auth.users WHERE encrypted_password = crypt('dev-pass', encrypted_password)`)).toBe(
      await n(prod, `SELECT count(*)::int n FROM auth.users`),
    );

    const v2 = await replicar({ leerProd, consultarDev, passwordDev: "dev-pass" });
    expect(v2.ok).toBe(true);
    expect(v2.huellas).toEqual(v1.huellas);
    expect(await huellaBase(prod)).toBe(huellaProd);

    const v3 = await verificar({ leerProd, consultarDev });
    expect(v3.ok).toBe(true);
  }, 120_000);

  it("una columna personal nueva sin clasificar aborta antes de tocar dev", async () => {
    await prod.exec(`ALTER TABLE public.perfiles ADD COLUMN dni text; UPDATE public.perfiles SET dni = '30111222';`);
    const huellaDev = await huellaBase(dev);
    const { leerProd } = soloSelectDe(prod);
    await expect(replicar({ leerProd, consultarDev: escribirEn(dev) })).rejects.toThrow(/perfiles\.dni/);
    expect(await huellaBase(dev)).toBe(huellaDev);
  }, 120_000);

  it("GOZS-1763: con prod sin la migración de la fundación replica ok y vacía también las tablas que solo existen en dev", async () => {
    await prod.exec(SIN_FUNDACION);
    await dev.exec(`
      -- GOZS-1764: la org GOZS ya la crea la migración del backfill.
      INSERT INTO public.organizacion_miembros (perfil_id, organizacion_id, rol)
        SELECT '${DEV_VIEJO}', id, 'COACH' FROM public.organizaciones WHERE slug = 'gozs'
        ON CONFLICT (perfil_id) DO NOTHING;
    `);
    const { leerProd } = soloSelectDe(prod);
    const v = await replicar({ leerProd, consultarDev: escribirEn(dev), passwordDev: "dev-pass" });
    expect(v.ok).toBe(true);
    expect(v.omitidas).toEqual(["organizaciones", "organizacion_features", "platform_admins", "organizacion_miembros"]);
    const n = async (sql: string) => (await dev.query<{ n: number }>(sql)).rows[0]!.n;
    expect(await n(`SELECT count(*)::int n FROM public.organizacion_miembros`)).toBe(0);
    // GOZS-1764: dev conserva su org GOZS y todas las filas replicadas (sin organizacion_id en prod) quedan en ella.
    expect(await n(`SELECT count(*)::int n FROM public.organizaciones WHERE slug = 'gozs'`)).toBe(1);
    expect(await n(`SELECT count(*)::int n FROM public.planes_entrenamiento p JOIN public.organizaciones o ON o.id = p.organizacion_id AND o.slug = 'gozs'`)).toBe(
      (await prod.query<{ n: number }>(`SELECT count(*)::int n FROM public.planes_entrenamiento`)).rows[0]!.n,
    );
    expect(await n(`SELECT count(*)::int n FROM public.perfiles`)).toBe(
      (await prod.query<{ n: number }>(`SELECT count(*)::int n FROM public.perfiles`)).rows[0]!.n,
    );
  }, 120_000);

  it("verificar detecta PII copiada y FK rotas", async () => {
    const { leerProd } = soloSelectDe(prod);
    const consultarDev = escribirEn(dev);
    await replicar({ leerProd, consultarDev });
    await dev.exec(`
      SET session_replication_role = replica;
      UPDATE public.perfiles SET nombre_completo = '${PII.nombreAlu}' WHERE id = '${ALU}';
      UPDATE public.mensajes SET conversacion_id = '00000000-0000-4000-8000-00000000dead';
      SET session_replication_role = origin;`);
    const v = await verificar({ leerProd, consultarDev });
    expect(v.ok).toBe(false);
    expect(v.coincidenciasPii).toContain("perfiles.nombre_completo");
    expect(v.huerfanas.length).toBeGreaterThan(0);
  }, 120_000);
});

async function huellaVolcado(db: PGlite): Promise<string> {
  const tablas = await db.query<{ t: string }>(
    `SELECT c.oid::regclass::text AS t FROM pg_class c
      WHERE c.relkind = 'r' AND c.relnamespace IN ('public'::regnamespace, 'auth'::regnamespace) ORDER BY 1`,
  );
  const partes: string[] = [];
  for (const { t } of tablas.rows) {
    const r = await db.query<{ v: string }>(`SELECT coalesce(string_agg(x::text, '|'), '') v FROM ${t} x`);
    partes.push(r.rows[0]!.v);
  }
  return partes.join("\n");
}
