// GOZS-1641 (OPT-05) · escenario trampa: el cliente ya no escribe `perfiles.debe_cambiar_password`
// tras el cambio forzado de contraseña; lo hacen los triggers de auth.users en la misma
// transacción que `updateUser({ password })`. Si una migración posterior los borra o los rompe,
// este test (contra la base con TODAS las migraciones aplicadas) falla.
// PGlite trae el esquema `auth` como stub (helpers/pglite-migrada.ts), así que se prueba el
// comportamiento real de los triggers, no solo su existencia.
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

const ALUMNO = "00000000-0000-4000-8000-0000000f0501";

let db: PGlite;

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    INSERT INTO auth.users (id, email, encrypted_password, raw_app_meta_data)
    VALUES ('${ALUMNO}', 'opt05@t', 'hash-temporal', '{"rol":"ALUMNO","must_change_password":true}'::jsonb);
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, debe_cambiar_password)
    VALUES ('${ALUMNO}', 'opt05@t', 'Alumno OPT-05', 'ALUMNO', true)
    ON CONFLICT (id) DO UPDATE SET debe_cambiar_password = true, rol = EXCLUDED.rol;
  `);
});

async function estado() {
  const r = await db.query<{ debe: boolean; must: unknown; rol: unknown }>(`
    SELECT p.debe_cambiar_password AS debe,
           u.raw_app_meta_data -> 'must_change_password' AS must,
           u.raw_app_meta_data ->> 'rol' AS rol
    FROM public.perfiles p JOIN auth.users u ON u.id = p.id
    WHERE p.id = '${ALUMNO}'`);
  return r.rows[0]!;
}

describe("OPT-05 · los triggers de auth.users reemplazan el PATCH a perfiles", () => {
  it("los dos triggers existen y están habilitados sobre auth.users", async () => {
    const r = await db.query<{ tgname: string; tgenabled: string }>(`
      SELECT tgname, tgenabled FROM pg_trigger
      WHERE tgrelid = 'auth.users'::regclass AND NOT tgisinternal
        AND tgname IN ('trg_auth_users_limpiar_debe_cambiar_password', 'trg_auth_users_quitar_must_change_password')
      ORDER BY tgname`);
    expect(r.rows).toEqual([
      { tgname: "trg_auth_users_limpiar_debe_cambiar_password", tgenabled: "O" },
      { tgname: "trg_auth_users_quitar_must_change_password", tgenabled: "O" },
    ]);
  });

  it("cambiar encrypted_password limpia debe_cambiar_password y must_change_password", async () => {
    const antes = await estado();
    expect(antes.debe).toBe(true);
    expect(antes.must).toBe(true);

    // Lo que hace GoTrue con `auth.updateUser({ password })`; el cliente no toca `perfiles`.
    await db.exec(`UPDATE auth.users SET encrypted_password = 'hash-definitivo' WHERE id = '${ALUMNO}'`);

    const despues = await estado();
    expect(despues.debe).toBe(false);
    expect(despues.must).toBeNull();
    // El rol sigue en app_metadata: es lo que lee el redirect tras refreshSession().
    expect(despues.rol).toBe("ALUMNO");
  });

  it("trampa: sin trg_auth_users_limpiar_debe_cambiar_password la bandera del perfil queda en true", async () => {
    await db.exec(`UPDATE public.perfiles SET debe_cambiar_password = true WHERE id = '${ALUMNO}'`);
    const quedo = await db.transaction(async (tx) => {
      await tx.exec(`DROP TRIGGER trg_auth_users_limpiar_debe_cambiar_password ON auth.users`);
      await tx.exec(`UPDATE auth.users SET encrypted_password = 'hash-otro' WHERE id = '${ALUMNO}'`);
      const r = await tx.query<{ debe: boolean }>(
        `SELECT debe_cambiar_password AS debe FROM public.perfiles WHERE id = '${ALUMNO}'`,
      );
      await tx.rollback();
      return r.rows[0]!.debe;
    });
    expect(quedo).toBe(true);
    // El rollback restituye el trigger para el resto de la suite.
    expect((await estado()).debe).toBe(true);
  });
});
