import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1767 · Multi-org 6/9: baja de head coach por mayoría (ADR-008 §2.6). Cada escenario usa su propia
// org para que los conteos de head coach no se mezclen. Cada función nueva se prueba además con una
// segunda org (PIRULO): un head coach de otra org no pide, no vota, no cancela ni ve pedidos ajenos.

const uid = (n: number) => `17670000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const SUPER = uid(1);

let db: PGlite;
let siguiente = 0x100;
let nOrg = 0;

type Fila = Record<string, unknown>;

async function como<T extends Fila = Fila>(sub: string, sql: string, params: unknown[] = []): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.exec(`SET LOCAL ROLE authenticated`);
    return (await tx.query<T>(sql, params)).rows;
  });
}

async function filasAfectadas(sub: string, sql: string, params: unknown[] = []): Promise<number> {
  return db.transaction(async (tx) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.exec(`SET LOCAL ROLE authenticated`);
    return (await tx.query(sql, params)).affectedRows ?? 0;
  });
}

/** "código:mensaje" del error, o "ok". */
async function error(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "ok";
  } catch (e) {
    const err = e as { code?: string; message?: string };
    return `${err.code}:${err.message}`;
  }
}

async function altaUsuario(rol: "ADMIN" | "ENTRENADOR" | "ALUMNO", org: string, nombre: string, profesor: string | null = null) {
  const id = uid(siguiente++);
  const email = `${id.slice(-4)}@t1767.test`;
  await db.query(`INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, $2, $3)`, [
    id, email, JSON.stringify({ rol, organizacion_id: org }),
  ]);
  await db.query(
    `INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia)
     VALUES ($1, $2, $3, $4::public.rol_usuario, $5, 'ACTIVA')
     ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
       nombre_completo = EXCLUDED.nombre_completo`,
    [id, email, nombre, rol, profesor],
  );
  return id;
}

/** Org nueva con `heads` head coach, un coach y un alumno del primer head coach. */
async function orgCon(heads: number) {
  nOrg += 1;
  const org = (await como<{ v: string }>(SUPER, `SELECT public.crear_organizacion($1, $2) AS v`, [`Org ${nOrg}`, `org-1767-${nOrg}`]))[0]!.v;
  const hc: string[] = [];
  for (let i = 0; i < heads; i++) hc.push(await altaUsuario("ADMIN", org, `Head ${String.fromCharCode(65 + i)} ${nOrg}`));
  const coach = await altaUsuario("ENTRENADOR", org, `Coach ${nOrg}`);
  const alumno = await altaUsuario("ALUMNO", org, `Alumno ${nOrg}`, hc[0] ?? null);
  return { org, hc, coach, alumno };
}

const pedir = (sub: string, afectado: string) =>
  como<{ id: string }>(sub, `SELECT public.pedir_baja_head_coach($1) AS id`, [afectado]).then((r) => r[0]!.id);
const votar = (sub: string, pedido: string, aprueba: boolean) =>
  como<{ r: string }>(sub, `SELECT public.votar_baja_head_coach($1, $2) AS r`, [pedido, aprueba]).then((r) => r[0]!.r);
const listar = (sub: string, org: string | null) =>
  como<{ id: string; afectado_id: string; solicitante_id: string; estado: string; votos: Array<{ perfil_id: string; aprobo: boolean }>; necesarias: number }>(
    sub, `SELECT * FROM public.listar_pedidos_baja($1)`, [org]);

async function miembro(perfil: string) {
  const r = await db.query<{ rol: string; estado: string; fecha_baja: string | null }>(
    `SELECT rol::text, estado, fecha_baja::text FROM public.organizacion_miembros WHERE perfil_id = $1`, [perfil]);
  return r.rows[0];
}
async function perfil(id: string) {
  const r = await db.query<{ rol: string; estado_cuenta: string; fecha_baja: string | null }>(
    `SELECT rol::text, estado_cuenta, fecha_baja::text FROM public.perfiles WHERE id = $1`, [id]);
  return r.rows[0];
}
async function estadoPedido(id: string) {
  return (await db.query<{ estado: string }>(`SELECT estado FROM public.bajas_head_coach WHERE id = $1`, [id])).rows[0]?.estado;
}
async function pushes(destinatario: string) {
  return (await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM public.push_cola WHERE destinatario_id = $1 AND tipo = 'BAJA_HEAD_COACH'`, [destinatario])).rows[0]!.n;
}

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.query(`INSERT INTO auth.users (id, email) VALUES ($1, 'super@t1767.test')`, [SUPER]);
  await db.query(`INSERT INTO public.platform_admins (user_id) VALUES ($1)`, [SUPER]);
  await db.exec(`UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones'`);
}, 180_000);

describe("GOZS-1767 · umbral (§2.6)", () => {
  it("con 1 nunca, con 2 ambos, con más la mayoría simple de los n-1 que votan", async () => {
    const r = await db.query<{ n: number; u: number | null }>(
      `SELECT n, private.umbral_baja_head_coach(n) AS u FROM generate_series(1, 6) n ORDER BY n`);
    expect(r.rows).toEqual([
      { n: 1, u: null }, { n: 2, u: 2 }, { n: 3, u: 2 }, { n: 4, u: 2 }, { n: 5, u: 3 }, { n: 6, u: 3 },
    ]);
  });
});

describe("GOZS-1767 · baja de head coach por mayoría", () => {
  it("Gherkin 1: con 2 head coach, uno pide la baja del otro y con una sola autorización no se ejecuta", async () => {
    const { org, hc: [A, B] } = await orgCon(2);
    const pedido = await pedir(A!, B!);
    expect(await miembro(B!)).toMatchObject({ rol: "HEAD_COACH", estado: "ACTIVO" });
    // Votan ambos (también el afectado): A ya aprobó al pedir, falta B.
    const [fila] = await listar(A!, org);
    expect(fila).toMatchObject({ id: pedido, afectado_id: B, solicitante_id: A, estado: "PENDIENTE", necesarias: 2 });
    expect(fila!.votos).toEqual(expect.arrayContaining([
      expect.objectContaining({ perfil_id: A, aprobo: true }),
      expect.objectContaining({ perfil_id: B, aprobo: false }),
    ]));
    expect(fila!.votos).toHaveLength(2);
    // A no puede votar dos veces para alcanzar el umbral solo.
    expect(await error(votar(A!, pedido, true))).toMatch(/^22023:Ya votaste/);
    expect(await estadoPedido(pedido)).toBe("PENDIENTE");
    expect(await pushes(B!)).toBe(1);
  });

  it("Gherkin 2: con la mayoría, queda dado de baja (soft-delete) y se conserva su historial", async () => {
    const { org, hc: [A, B], alumno } = await orgCon(2);
    const pedido = await pedir(B!, A!);
    expect(await votar(A!, pedido, true)).toBe("APROBADA");

    expect(await miembro(A!)).toMatchObject({ rol: "HEAD_COACH", estado: "BAJA" });
    expect((await miembro(A!))!.fecha_baja).not.toBeNull();
    expect(await perfil(A!)).toMatchObject({ estado_cuenta: "BAJA_ADMINISTRATIVA" });
    expect((await perfil(A!))!.fecha_baja).not.toBeNull();
    // Historial: el perfil, la membresía, el pedido con sus votos y el alumno asignado siguen ahí.
    expect(await estadoPedido(pedido)).toBe("APROBADA");
    const votos = await db.query(`SELECT 1 FROM public.bajas_head_coach_votos WHERE baja_id = $1`, [pedido]);
    expect(votos.rows).toHaveLength(2);
    const asignado = await db.query<{ p: string }>(`SELECT profesor_asignado_id::text AS p FROM public.perfiles WHERE id = $1`, [alumno]);
    expect(asignado.rows[0]!.p).toBe(A);
    // A ya no es head coach: no ve los pedidos ni pide bajas; B sigue y la org no quedó vacía.
    expect(await como(A!, `SELECT public.es_head_coach() AS v`)).toEqual([{ v: false }]);
    expect(await error(pedir(A!, B!))).toMatch(/^42501:/);
    expect(await listar(B!, org)).toEqual([]);
    expect(await miembro(B!)).toMatchObject({ rol: "HEAD_COACH", estado: "ACTIVO" });
  });

  it("TRAMPA (alcance): con 3, se pide la baja de A, B autoriza y C no responde → no se ejecuta; A no vota", async () => {
    const { org, hc: [A, B, C] } = await orgCon(3);
    const pedido = await pedir(B!, A!);
    const [fila] = await listar(C!, org);
    expect(fila!.necesarias).toBe(2);
    expect(fila!.votos.map((v) => v.perfil_id).sort()).toEqual([B, C].sort());
    expect(await miembro(A!)).toMatchObject({ estado: "ACTIVO" });
    // El afectado no vota (ni para aprobar su propia baja).
    expect(await error(votar(A!, pedido, true))).toMatch(/^42501:No votás/);
    expect(await estadoPedido(pedido)).toBe("PENDIENTE");
    // Avisos a los votantes que no pidieron (C), no al afectado.
    expect(await pushes(C!)).toBe(1);
    expect(await pushes(A!)).toBe(0);
    // C aprueba: 2 de 2 → se ejecuta.
    expect(await votar(C!, pedido, true)).toBe("APROBADA");
    expect(await miembro(A!)).toMatchObject({ estado: "BAJA" });
  });

  it("con 4, alcanzan 2 de los 3 que votan", async () => {
    const { hc: [A, B, C, D] } = await orgCon(4);
    const pedido = await pedir(B!, A!);
    expect(await votar(C!, pedido, true)).toBe("APROBADA");
    expect(await miembro(A!)).toMatchObject({ estado: "BAJA" });
    expect(await miembro(D!)).toMatchObject({ estado: "ACTIVO" });
  });

  it("con 5, 2 aprobaciones dejan el pedido pendiente y la tercera lo aprueba", async () => {
    const { org, hc: [A, B, C, D, E] } = await orgCon(5);
    const pedido = await pedir(B!, A!);
    expect(await votar(C!, pedido, true)).toBe("PENDIENTE");
    const [fila] = await listar(D!, org);
    expect(fila).toMatchObject({ id: pedido, estado: "PENDIENTE", necesarias: 3 });
    expect(fila!.votos.filter((v) => v.aprobo)).toHaveLength(2);
    expect(await miembro(A!)).toMatchObject({ estado: "ACTIVO" });
    expect(await votar(D!, pedido, true)).toBe("APROBADA");
    expect(await miembro(A!)).toMatchObject({ estado: "BAJA" });
    expect(await miembro(E!)).toMatchObject({ estado: "ACTIVO" });
  });

  it("Gherkin 3: con un solo head coach, la baja se rechaza (pedido, superadmin y autodegradación)", async () => {
    const { org, hc: [A], coach } = await orgCon(1);
    expect(await error(pedir(A!, A!))).toMatch(/^22023:La organización necesita al menos un head coach/);
    await como(SUPER, `SELECT public.fijar_organizacion_activa($1)`, [org]);
    expect(await error(como(SUPER, `SELECT public.baja_directa_head_coach($1)`, [A]))).toMatch(/^22023:La organización necesita al menos un head coach/);
    expect(await error(como(SUPER, `SELECT public.cambiar_rol_miembro($1, 'COACH')`, [A]))).toMatch(/^22023:La organización necesita/);
    // GOZS-1788: el superadmin ya no escribe la membresía directo (sin privilegio)...
    expect(await error(como(SUPER, `UPDATE public.organizacion_miembros SET estado = 'BAJA', fecha_baja = now() WHERE perfil_id = $1`, [A])))
      .toMatch(/^42501:/);
    // ...y el piso sigue frenando una escritura directa con privilegios hecha con un usuario en sesión.
    expect(await error(db.transaction(async (tx) => {
      await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: SUPER, role: "authenticated" })]);
      await tx.query(`UPDATE public.organizacion_miembros SET estado = 'BAJA', fecha_baja = now() WHERE perfil_id = $1`, [A]);
    }))).toMatch(/^22023:La organización necesita/);
    // Autodegradación por perfiles.rol.
    expect(await error(como(A!, `UPDATE public.perfiles SET rol = 'ENTRENADOR' WHERE id = $1`, [A]))).toMatch(/^42501:/);
    expect(await miembro(A!)).toMatchObject({ rol: "HEAD_COACH", estado: "ACTIVO" });
    expect(await perfil(A!)).toMatchObject({ rol: "ADMIN", estado_cuenta: "ACTIVO" });
    expect(await miembro(coach)).toMatchObject({ rol: "COACH" });
  });

  it("con 3, un rechazo ya hace imposible la mayoría: cierra el pedido y avisa a quien lo pidió", async () => {
    const { hc: [A, B, C] } = await orgCon(3);
    const pedido = await pedir(B!, A!);
    expect(await votar(C!, pedido, false)).toBe("RECHAZADA");
    expect(await estadoPedido(pedido)).toBe("RECHAZADA");
    expect(await pushes(B!)).toBe(1);
    expect(await miembro(A!)).toMatchObject({ estado: "ACTIVO" });
    expect(await error(votar(C!, pedido, true))).toMatch(/^22023:El pedido de baja ya está cerrado/);
    // Se puede pedir de nuevo.
    expect(await pedir(C!, A!)).toMatch(/^[0-9a-f-]{36}$/);
  });

  // GOZS-1822 (H2 de GOZS-1819): sin veto individual. Un "no" cierra el pedido solo cuando
  // votantes - "no" < umbral; si la mayoría todavía es posible, sigue pendiente.
  it("GOZS-1822 · con 4, un \"no\" deja el pedido pendiente y la siguiente aprobación lo aprueba", async () => {
    const { hc: [A, B, C, D] } = await orgCon(4);
    const pedido = await pedir(B!, A!);
    expect(await votar(C!, pedido, false)).toBe("PENDIENTE");
    expect(await estadoPedido(pedido)).toBe("PENDIENTE");
    expect(await pushes(B!)).toBe(0);
    expect(await votar(D!, pedido, true)).toBe("APROBADA");
    expect(await miembro(A!)).toMatchObject({ estado: "BAJA" });
  });

  it("GOZS-1822 · con 4, el segundo \"no\" hace imposible el umbral y rechaza", async () => {
    const { hc: [A, B, C, D] } = await orgCon(4);
    const pedido = await pedir(B!, A!);
    expect(await votar(C!, pedido, false)).toBe("PENDIENTE");
    expect(await votar(D!, pedido, false)).toBe("RECHAZADA");
    expect(await estadoPedido(pedido)).toBe("RECHAZADA");
    expect(await pushes(B!)).toBe(1);
    expect(await miembro(A!)).toMatchObject({ estado: "ACTIVO" });
  });

  it("GOZS-1822 · Gherkin 1: con 5, B pide, C aprueba y D rechaza → sigue pendiente y E puede votar", async () => {
    const { org, hc: [A, B, C, D, E] } = await orgCon(5);
    const pedido = await pedir(B!, A!);
    expect(await votar(C!, pedido, true)).toBe("PENDIENTE");
    expect(await votar(D!, pedido, false)).toBe("PENDIENTE");
    const [fila] = await listar(E!, org);
    expect(fila).toMatchObject({ id: pedido, estado: "PENDIENTE", necesarias: 3 });
    expect(await votar(E!, pedido, true)).toBe("APROBADA");
    expect(await miembro(A!)).toMatchObject({ estado: "BAJA" });
  });

  it("GOZS-1822 · Gherkin 2: con 5, el \"no\" que deja el umbral fuera de alcance rechaza y nadie más vota", async () => {
    // 4 votantes (B, C, D, E), umbral 3: con 2 "no" solo quedan 2 posibles "sí".
    const { hc: [A, B, C, D, E] } = await orgCon(5);
    const pedido = await pedir(B!, A!);
    expect(await votar(C!, pedido, false)).toBe("PENDIENTE");
    expect(await votar(D!, pedido, false)).toBe("RECHAZADA");
    expect(await estadoPedido(pedido)).toBe("RECHAZADA");
    expect(await pushes(B!)).toBe(1);
    expect(await error(votar(E!, pedido, true))).toMatch(/^22023:El pedido de baja ya está cerrado/);
    expect(await miembro(A!)).toMatchObject({ estado: "ACTIVO" });
  });

  it("GOZS-1822 · con 6, dos \"no\" no cierran; el tercero sí", async () => {
    // 5 votantes (B..F), umbral 3.
    const { hc: [A, B, C, D, E] } = await orgCon(6);
    const pedido = await pedir(B!, A!);
    expect(await votar(C!, pedido, false)).toBe("PENDIENTE");
    expect(await votar(D!, pedido, false)).toBe("PENDIENTE");
    expect(await votar(E!, pedido, false)).toBe("RECHAZADA");
    expect(await miembro(A!)).toMatchObject({ estado: "ACTIVO" });
  });

  it("GOZS-1822 · con 6, dos \"no\" y dos \"sí\" más el de quien pidió alcanzan el umbral", async () => {
    const { hc: [A, B, C, D, E, F] } = await orgCon(6);
    const pedido = await pedir(B!, A!);
    expect(await votar(C!, pedido, false)).toBe("PENDIENTE");
    expect(await votar(D!, pedido, false)).toBe("PENDIENTE");
    expect(await votar(E!, pedido, true)).toBe("PENDIENTE");
    expect(await votar(F!, pedido, true)).toBe("APROBADA");
    expect(await miembro(A!)).toMatchObject({ estado: "BAJA" });
  });

  it("solo quien pidió cancela; un pedido pendiente por afectado", async () => {
    const { hc: [A, B, C] } = await orgCon(3);
    const pedido = await pedir(B!, A!);
    expect(await error(pedir(C!, A!))).toMatch(/^22023:Ya hay un pedido de baja pendiente/);
    expect(await error(como(C!, `SELECT public.cancelar_pedido_baja($1)`, [pedido]))).toMatch(/^42501:Solo quien pidió/);
    await como(B!, `SELECT public.cancelar_pedido_baja($1)`, [pedido]);
    expect(await estadoPedido(pedido)).toBe("CANCELADA");
    expect(await error(votar(C!, pedido, true))).toMatch(/^22023:El pedido de baja ya está cerrado/);
  });

  it("vence a los 7 días sin mayoría: no se vota más, figura VENCIDO y se puede pedir de nuevo", async () => {
    const { org, hc: [A, B, C] } = await orgCon(3);
    const pedido = await pedir(B!, A!);
    const vence = await db.query<{ dias: number }>(
      `SELECT round(extract(epoch FROM expira_at - created_at) / 86400)::int AS dias FROM public.bajas_head_coach WHERE id = $1`, [pedido]);
    expect(vence.rows[0]!.dias).toBe(7);
    await db.query(`UPDATE public.bajas_head_coach SET expira_at = now() - interval '1 minute' WHERE id = $1`, [pedido]);
    expect(await error(votar(C!, pedido, true))).toMatch(/^22023:El pedido venció/);
    expect(await miembro(A!)).toMatchObject({ estado: "ACTIVO" });
    expect((await listar(B!, org)).map((p) => [p.id, p.estado])).toEqual([[pedido, "VENCIDO"]]);
    const nuevo = await pedir(B!, A!);
    expect(await estadoPedido(pedido)).toBe("VENCIDA");
    expect((await listar(B!, org)).map((p) => [p.id, p.estado])).toEqual([[nuevo, "PENDIENTE"]]);
  });

  it("superadmin: baja directa sin votación (cancela el pedido abierto); un head coach no puede", async () => {
    const { org, hc: [A, B] } = await orgCon(2);
    const pedido = await pedir(B!, A!);
    expect(await error(como(B!, `SELECT public.baja_directa_head_coach($1)`, [A]))).toMatch(/^42501:/);
    await como(SUPER, `SELECT public.fijar_organizacion_activa($1)`, [org]);
    await como(SUPER, `SELECT public.baja_directa_head_coach($1)`, [A]);
    expect(await miembro(A!)).toMatchObject({ estado: "BAJA" });
    expect(await perfil(A!)).toMatchObject({ estado_cuenta: "BAJA_ADMINISTRATIVA" });
    expect(await estadoPedido(pedido)).toBe("CANCELADA");
    // Queda uno: tampoco el superadmin lo da de baja.
    expect(await error(como(SUPER, `SELECT public.baja_directa_head_coach($1)`, [B]))).toMatch(/^22023:La organización necesita/);
  });

  it("el coach y el alumno no piden, no votan ni ven pedidos", async () => {
    const { org, hc: [A, B], coach, alumno } = await orgCon(2);
    const pedido = await pedir(A!, B!);
    for (const quien of [coach, alumno]) {
      expect(await error(pedir(quien, A!)), quien).toMatch(/^42501:/);
      expect(await error(votar(quien, pedido, true)), quien).toMatch(/^42501:/);
      expect(await error(como(quien, `SELECT public.cancelar_pedido_baja($1)`, [pedido])), quien).toMatch(/^42501:/);
      expect(await listar(quien, org), quien).toEqual([]);
      expect(await como(quien, `SELECT id FROM public.bajas_head_coach`), quien).toEqual([]);
      expect(await como(quien, `SELECT id FROM public.bajas_head_coach_votos`), quien).toEqual([]);
    }
    expect(await estadoPedido(pedido)).toBe("PENDIENTE");
  });

  it("la tabla no se escribe directo: solo por las funciones", async () => {
    const { org, hc: [A, B] } = await orgCon(2);
    expect(await error(como(A!, `INSERT INTO public.bajas_head_coach (organizacion_id, afectado_id, solicitante_id) VALUES ($1, $2, $3)`, [org, B, A])))
      .toMatch(/^42501:/);
    const pedido = await pedir(A!, B!);
    expect(await error(como(A!, `INSERT INTO public.bajas_head_coach_votos (baja_id, organizacion_id, votante_id, aprueba) VALUES ($1, $2, $3, true)`, [pedido, org, B])))
      .toMatch(/^42501:/);
    expect(await error(como(A!, `UPDATE public.bajas_head_coach SET estado = 'APROBADA' WHERE id = $1`, [pedido]))).toMatch(/^42501:/);
  });
});

describe("GOZS-1767 · cambio de rol", () => {
  it("head coach nombra head coach a un coach sin votación; quitar el rol a un head coach pide la mayoría", async () => {
    const { hc: [A, B], coach } = await orgCon(2);
    await como(A!, `SELECT public.cambiar_rol_miembro($1, 'HEAD_COACH')`, [coach]);
    expect(await miembro(coach)).toMatchObject({ rol: "HEAD_COACH", estado: "ACTIVO" });
    expect(await perfil(coach)).toMatchObject({ rol: "ADMIN" });
    expect(await error(como(A!, `SELECT public.cambiar_rol_miembro($1, 'COACH')`, [B]))).toMatch(/^42501:.*pedí su baja/);
    expect(await miembro(B!)).toMatchObject({ rol: "HEAD_COACH" });
  });

  it("el superadmin degrada un head coach si queda otro; un coach no cambia roles", async () => {
    const { org, hc: [A, B], coach } = await orgCon(2);
    expect(await error(como(coach, `SELECT public.cambiar_rol_miembro($1, 'COACH')`, [A]))).toMatch(/^42501:/);
    await como(SUPER, `SELECT public.fijar_organizacion_activa($1)`, [org]);
    await como(SUPER, `SELECT public.cambiar_rol_miembro($1, 'COACH')`, [B]);
    expect(await miembro(B!)).toMatchObject({ rol: "COACH" });
    expect(await perfil(B!)).toMatchObject({ rol: "ENTRENADOR" });
  });
});

describe("GOZS-1767 · hallazgo #4: perfiles.rol y DELETE ya no son vías de baja", () => {
  it("TRAMPA: con dos socios, uno no degrada al otro por perfiles.rol ni lo borra", async () => {
    const { hc: [A, B] } = await orgCon(2);
    expect(await error(como(A!, `UPDATE public.perfiles SET rol = 'ENTRENADOR' WHERE id = $1`, [B]))).toMatch(/^42501:El rol de head coach/);
    expect(await error(como(A!, `UPDATE public.perfiles SET rol = 'ALUMNO' WHERE id = $1`, [B]))).toMatch(/^42501:/);
    expect(await filasAfectadas(A!, `DELETE FROM public.perfiles WHERE id = $1`, [B])).toBe(0);
    // QA ronda 1: tampoco le da la baja de cuenta sin votación.
    expect(await error(como(A!, `UPDATE public.perfiles SET estado_cuenta = 'BAJA_ADMINISTRATIVA' WHERE id = $1`, [B])))
      .toMatch(/^42501:La baja de un head coach/);
    expect(await miembro(B!)).toMatchObject({ rol: "HEAD_COACH", estado: "ACTIVO" });
    expect(await perfil(B!)).toMatchObject({ rol: "ADMIN", estado_cuenta: "ACTIVO", fecha_baja: null });
  });

  it("TRAMPA: el head coach único no se da la baja de cuenta a sí mismo", async () => {
    const { hc: [A] } = await orgCon(1);
    expect(await error(como(A!, `UPDATE public.perfiles SET estado_cuenta = 'BAJA_ADMINISTRATIVA' WHERE id = $1`, [A])))
      .toMatch(/^42501:La baja de un head coach/);
    expect(await perfil(A!)).toMatchObject({ estado_cuenta: "ACTIVO", fecha_baja: null });
    expect(await miembro(A!)).toMatchObject({ rol: "HEAD_COACH", estado: "ACTIVO" });
  });

  it("la baja de cuenta de un alumno sigue igual (head coach, estado_cuenta)", async () => {
    const { hc: [A], alumno } = await orgCon(1);
    expect(await filasAfectadas(A!, `UPDATE public.perfiles SET estado_cuenta = 'BAJA_ADMINISTRATIVA' WHERE id = $1`, [alumno])).toBe(1);
    expect(await perfil(alumno)).toMatchObject({ estado_cuenta: "BAJA_ADMINISTRATIVA" });
  });

  it("tampoco se nombra head coach por perfiles.rol (solo por cambiar_rol_miembro)", async () => {
    const { hc: [A], coach } = await orgCon(1);
    expect(await error(como(A!, `UPDATE public.perfiles SET rol = 'ADMIN' WHERE id = $1`, [coach]))).toMatch(/^42501:El rol de head coach/);
    expect(await miembro(coach)).toMatchObject({ rol: "COACH" });
  });

  it("un head coach tampoco borra un alumno de su org (la baja es estado_cuenta)", async () => {
    const { hc: [A], alumno } = await orgCon(1);
    expect(await filasAfectadas(A!, `DELETE FROM public.perfiles WHERE id = $1`, [alumno])).toBe(0);
    expect(await perfil(alumno)).toBeDefined();
  });
});

describe("GOZS-1767 · aislamiento entre orgs (una prueba por función)", () => {
  let G: Awaited<ReturnType<typeof orgCon>>;
  let P: Awaited<ReturnType<typeof orgCon>>;
  let pedidoG: string;

  beforeAll(async () => {
    G = await orgCon(3);
    P = await orgCon(2);
    pedidoG = await pedir(G.hc[1]!, G.hc[0]!);
  });

  it("pedir_baja_head_coach: no pide la baja de un head coach de otra org", async () => {
    expect(await error(pedir(P.hc[0]!, G.hc[2]!))).toMatch(/^22023:Esa persona no es head coach activo de tu organización/);
    expect((await db.query(`SELECT 1 FROM public.bajas_head_coach WHERE afectado_id = $1`, [G.hc[2]])).rows).toEqual([]);
  });

  it("votar_baja_head_coach: no vota un pedido de otra org (ni lo distingue de uno inexistente)", async () => {
    expect(await error(votar(P.hc[0]!, pedidoG, true))).toBe("22023:Pedido de baja inexistente");
    expect(await error(votar(P.hc[0]!, uid(0xdead), true))).toBe("22023:Pedido de baja inexistente");
    expect(await estadoPedido(pedidoG)).toBe("PENDIENTE");
  });

  it("cancelar_pedido_baja: no cancela un pedido de otra org", async () => {
    expect(await error(como(P.hc[0]!, `SELECT public.cancelar_pedido_baja($1)`, [pedidoG]))).toBe("22023:Pedido de baja inexistente");
    expect(await estadoPedido(pedidoG)).toBe("PENDIENTE");
  });

  it("listar_pedidos_baja y SELECT directo: no ve pedidos ni votos de otra org", async () => {
    expect(await listar(P.hc[0]!, G.org)).toEqual([]);
    expect((await listar(P.hc[0]!, null)).map((p) => p.id)).not.toContain(pedidoG);
    expect(await como(P.hc[0]!, `SELECT id FROM public.bajas_head_coach WHERE id = $1`, [pedidoG])).toEqual([]);
    expect(await como(P.hc[0]!, `SELECT id FROM public.bajas_head_coach_votos WHERE baja_id = $1`, [pedidoG])).toEqual([]);
    // Control: su propia org sí lo ve.
    expect((await listar(G.hc[2]!, G.org)).map((p) => p.id)).toEqual([pedidoG]);
  });

  it("cambiar_rol_miembro: no cambia el rol de un miembro de otra org", async () => {
    expect(await error(como(P.hc[0]!, `SELECT public.cambiar_rol_miembro($1, 'HEAD_COACH')`, [G.coach]))).toMatch(/^22023:/);
    expect(await miembro(G.coach)).toMatchObject({ rol: "COACH" });
  });

  it("baja_directa_head_coach: el superadmin solo actúa en la org activa", async () => {
    await como(SUPER, `SELECT public.fijar_organizacion_activa($1)`, [P.org]);
    expect(await error(como(SUPER, `SELECT public.baja_directa_head_coach($1)`, [G.hc[2]]))).toMatch(/^22023:Esa persona no es head coach activo/);
    expect(await miembro(G.hc[2]!)).toMatchObject({ estado: "ACTIVO" });
  });

  it("perfiles.rol y DELETE: un head coach de otra org no toca a un head coach ajeno", async () => {
    expect(await filasAfectadas(P.hc[0]!, `UPDATE public.perfiles SET rol = 'ENTRENADOR' WHERE id = $1`, [G.hc[2]])).toBe(0);
    expect(await filasAfectadas(P.hc[0]!, `DELETE FROM public.perfiles WHERE id = $1`, [G.hc[2]])).toBe(0);
    expect(await perfil(G.hc[2]!)).toMatchObject({ rol: "ADMIN" });
  });
});
