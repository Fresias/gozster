import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1656 (OPT-08): tras guardar «También entrena» el Studio pide el delta de `sync_studio`
// (con sus versiones) en vez de forzar el dataset entero. Este spec prueba que el delta trae el cambio.

const uid = (n: number) => `16562000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ADMIN = uid(1);
const COACH = uid(2);
const ALUMNO = uid(3);

type Respuesta = {
  sin_cambios: boolean;
  versiones: Record<string, string>;
  bloques: { perfil?: { tambien_entrena: boolean }; directorio_p1?: { filas: Array<{ id: string }> } };
};

let db: PGlite;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

const sync = async (sub: string, versiones: Record<string, string> | null) =>
  (await como<{ r: Respuesta }>(sub, `SELECT public.sync_studio($1::jsonb) AS r`, [versiones ? JSON.stringify(versiones) : null]))
    .rows[0]!.r;

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES ('${ADMIN}', 'ad16562@t'), ('${COACH}', 'co16562@t'), ('${ALUMNO}', 'al16562@t');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia, estado_cuenta) VALUES
      ('${ADMIN}', 'ad16562@t', 'Admin', 'ADMIN', NULL, 'ACTIVA', 'ACTIVO'),
      ('${COACH}', 'co16562@t', 'Coach Entrena', 'ENTRENADOR', NULL, 'ACTIVA', 'ACTIVO'),
      ('${ALUMNO}', 'al16562@t', 'Alumno', 'ALUMNO', '${ADMIN}', 'ACTIVA', 'ACTIVO')
    ON CONFLICT (id) DO UPDATE SET
      email = EXCLUDED.email, nombre_completo = EXCLUDED.nombre_completo, rol = EXCLUDED.rol,
      profesor_asignado_id = EXCLUDED.profesor_asignado_id, estado_membresia = EXCLUDED.estado_membresia,
      estado_cuenta = EXCLUDED.estado_cuenta;
  `);
}, 120_000);

describe("GOZS-1656 · «También entrena» llega por el delta de sync_studio (PGlite)", () => {
  it("GIVEN el ADMIN con sus versiones al día WHEN activa «También entrena» a un entrenador THEN el delta trae el directorio con ese entrenador", async () => {
    const primera = await sync(ADMIN, null);
    const sinCambios = await sync(ADMIN, primera.versiones);
    expect(sinCambios.bloques.directorio_p1).toBeUndefined();

    await como(ADMIN, `SELECT public.configurar_tambien_entrena($1::uuid, true, $1::uuid)`, [COACH]);

    const delta = await sync(ADMIN, primera.versiones);
    expect(delta.versiones.directorio).not.toBe(primera.versiones.directorio);
    expect(delta.bloques.directorio_p1?.filas.map((f) => f.id)).toContain(COACH);
  });

  it("GIVEN el propio entrenador WHEN activa su «También entrena» THEN el delta trae el bloque perfil con la bandera", async () => {
    const antes = await sync(COACH, null);
    expect(antes.bloques.perfil?.tambien_entrena).toBe(true); // lo activó el ADMIN en el caso anterior
    await como(COACH, `SELECT public.configurar_tambien_entrena($1::uuid, false, NULL)`, [COACH]);
    const apagado = await sync(COACH, antes.versiones);
    expect(apagado.bloques.perfil?.tambien_entrena).toBe(false);
    await como(COACH, `SELECT public.configurar_tambien_entrena($1::uuid, true, $1::uuid)`, [COACH]);
    const prendido = await sync(COACH, apagado.versiones);
    expect(prendido.bloques.perfil?.tambien_entrena).toBe(true);
  });
});
