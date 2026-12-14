import { beforeAll, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import type { PGlite, Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1501: RPC `buscar_ejercicios_biblioteca` sobre Postgres real (PGlite). Datos inventados.
// Filtros por bloque/patrón/enfoque/grupo/equipamiento, página acotada, ranking GOZS-1486 y RLS
// de `ejercicios` (GOZS-1521): la RPC es SECURITY INVOKER, así que nunca muestra lo ajeno.

const MIG = "20261225120000_buscar_ejercicios_biblioteca.sql";
const SQL_MIG = fs.readFileSync(path.join(MIGRATIONS_DIR, MIG), "utf-8");

const ADMIN = "00000000-0000-4000-8000-0000001501ad";
const COACH_A = "00000000-0000-4000-8000-0000001501ca";
const COACH_B = "00000000-0000-4000-8000-0000001501cb";
const PROPIO_A = "31000000-0000-4000-8000-000000150199";

interface Respuesta {
  total: number;
  items: Array<{ id: string; nombre: string; creado_por: string | null }>;
  facetas: Array<{ bloque_num: number; bloque: string; patron_movimiento: string; total: number }>;
}

let db: PGlite;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

async function buscar(sub: string, args: Record<string, unknown>): Promise<Respuesta> {
  const res = await como<{ r: Respuesta }>(
    sub,
    `SELECT public.buscar_ejercicios_biblioteca(
       p_busqueda => $1, p_bloque_num => $2::smallint, p_patron => $3, p_enfoques => $4::text[],
       p_grupo => $5, p_equipamiento => $6, p_limite => $7, p_offset => $8) AS r`,
    [
      args.busqueda ?? null,
      args.bloque ?? null,
      args.patron ?? null,
      args.enfoques ?? null,
      args.grupo ?? null,
      args.equipamiento ?? null,
      args.limite ?? 48,
      args.offset ?? 0,
    ],
  );
  return res.rows[0]!.r;
}

// Prefijo propio para no mezclar con el seed de la Biblioteca Maestra.
const Z = "zz1501";
const n = (s: string) => `${Z} ${s}`;

beforeAll(async () => {
  db = await crearDbMigrada();
  await aplicarMigracion(db, SQL_MIG); // idempotente
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${ADMIN}','ad1501@t'),('${COACH_A}','ca1501@t'),('${COACH_B}','cb1501@t');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol) VALUES
      ('${ADMIN}','ad1501@t','Admin 1501','ADMIN'),
      ('${COACH_A}','ca1501@t','Coach A 1501','ENTRENADOR'),
      ('${COACH_B}','cb1501@t','Coach B 1501','ENTRENADOR')
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol;
    INSERT INTO public.ejercicios
      (nombre, musculos_principales, bloque_num, bloque, patron_movimiento, enfoque, grupo_muscular_macro, equipamiento_tags, archivado, creado_por)
    VALUES
      ('${n("Peso muerto rumano")}','{Isquiosurales}',1,'Bisagra 1501','Bisagra 1501','Fuerza','{Isquiosurales}','{Barra}',false,NULL),
      ('${n("Buenos días")}','{Isquiosurales}',1,'Bisagra 1501','Bisagra 1501','Hipertrofia','{Isquiosurales}','{Barra}',false,NULL),
      ('${n("Hip thrust")}','{Glúteos}',1,'Bisagra 1501','Bisagra 1501','Fuerza e hipertrofia','{Glúteos}','{Banco / Cajón}',false,NULL),
      ('${n("Swing ruso")}','{Glúteos}',8,'Potencia 1501','Balísticos 1501','Potencia','{Glúteos}','{Kettlebell}',false,NULL),
      ('${n("Cargada colgante")}','{Glúteos}',8,'Potencia 1501','Balísticos 1501','Potencia','{Glúteos,Espalda}','{Barra}',false,NULL),
      ('${n("Salto al cajón")}','{Cuádriceps}',8,'Potencia 1501','Pliometría 1501','Potencia','{Cuádriceps}','{Banco / Cajón}',false,NULL),
      ('${n("Swing archivado")}','{Glúteos}',8,'Potencia 1501','Balísticos 1501','Potencia','{Glúteos}','{Kettlebell}',true,NULL),
      ('${n("Remo con mancuerna")}','{Espalda}',4,'Tracción 1501','Horizontal 1501','Hipertrofia','{Espalda}','{Mancuernas}',false,NULL),
      ('${n("Remo")}','{Espalda}',4,'Tracción 1501','Horizontal 1501','Fuerza','{Espalda}','{Barra}',false,NULL);
    INSERT INTO public.ejercicios (id, nombre, musculos_principales, bloque_num, bloque, patron_movimiento, enfoque, creado_por)
    VALUES ('${PROPIO_A}','${n("Swing propio de A")}','{Glúteos}',8,'Potencia 1501','Balísticos 1501','Potencia','${COACH_A}');
  `);
}, 120_000);

const nombres = (r: Respuesta) => r.items.map((i) => i.nombre);

describe("GOZS-1501 · buscar_ejercicios_biblioteca", () => {
  it("bloque Bisagra + enfoque Fuerza devuelve solo esos ejercicios", async () => {
    const r = await buscar(COACH_B, { busqueda: Z, bloque: 1, enfoques: ["Fuerza", "Fuerza e hipertrofia", "Fuerza y potencia"] });
    expect(nombres(r).sort()).toEqual([n("Hip thrust"), n("Peso muerto rumano")].sort());
    expect(r.total).toBe(2);
  });

  it("bloque Potencia + enfoque Potencia: no incluye archivados ni propios ajenos", async () => {
    const r = await buscar(COACH_B, { busqueda: Z, bloque: 8, enfoques: ["Potencia"] });
    expect(nombres(r).sort()).toEqual([n("Cargada colgante"), n("Salto al cajón"), n("Swing ruso")].sort());
  });

  it("patrón fino dentro del bloque acota al sub-patrón", async () => {
    const r = await buscar(COACH_B, { busqueda: Z, bloque: 8, patron: "Balísticos 1501" });
    expect(nombres(r).sort()).toEqual([n("Cargada colgante"), n("Swing ruso")].sort());
  });

  it("3 filtros combinados + página acotada: devuelve como máximo `limite` filas y el total real", async () => {
    const pagina1 = await buscar(COACH_B, { busqueda: Z, bloque: 8, enfoques: ["Potencia"], grupo: "Glúteos", limite: 1 });
    expect(pagina1.total).toBe(2);
    expect(pagina1.items).toHaveLength(1);
    const pagina2 = await buscar(COACH_B, { busqueda: Z, bloque: 8, enfoques: ["Potencia"], grupo: "Glúteos", limite: 1, offset: 1 });
    expect(pagina2.items).toHaveLength(1);
    expect(pagina2.items[0]!.id).not.toBe(pagina1.items[0]!.id);
  });

  it("el límite de página nunca pasa de 100 aunque se pida más", async () => {
    const r = await buscar(COACH_B, { limite: 100000 });
    expect(r.items.length).toBeLessThanOrEqual(100);
    expect(r.total).toBeGreaterThan(r.items.length);
  });

  it("filtra por equipamiento", async () => {
    const r = await buscar(COACH_B, { busqueda: Z, bloque: 1, equipamiento: "Banco / Cajón" });
    expect(nombres(r)).toEqual([n("Hip thrust")]);
  });

  it("ranking GOZS-1486: el nombre exacto va primero, sin tildes ni mayúsculas", async () => {
    const r = await buscar(COACH_B, { busqueda: "ZZ1501 REMO" });
    expect(nombres(r)[0]).toBe(n("Remo"));
    expect(nombres(r)).toContain(n("Remo con mancuerna"));
    const tilde = await buscar(COACH_B, { busqueda: "buenos dias" });
    expect(nombres(tilde)).toContain(n("Buenos días"));
  });

  it("facetas bloque → patrón salen de los datos", async () => {
    const r = await buscar(COACH_B, {});
    const potencia = r.facetas.filter((f) => f.bloque_num === 8 && f.patron_movimiento.endsWith("1501")).map((f) => f.patron_movimiento);
    expect(potencia).toEqual(["Balísticos 1501", "Pliometría 1501"]);
  });

  it("RLS: el entrenador A ve su ejercicio propio en la biblioteca; el B no", async () => {
    const a = await buscar(COACH_A, { busqueda: Z, bloque: 8, patron: "Balísticos 1501" });
    expect(a.items.map((i) => i.id)).toContain(PROPIO_A);
    const b = await buscar(COACH_B, { busqueda: "swing propio" });
    expect(b.total).toBe(0);
  });

  it("RLS: el entrenador B no puede modificar el propio de A ni un entrenador el catálogo global", async () => {
    const upd = await como(COACH_B, `UPDATE public.ejercicios SET nombre = 'hackeado' WHERE id = $1`, [PROPIO_A]);
    expect(upd.affectedRows ?? 0).toBe(0);
    const glob = await como(
      COACH_A,
      `UPDATE public.ejercicios SET nombre = 'hackeado' WHERE nombre = $1 AND creado_por IS NULL`,
      [n("Remo")],
    );
    expect(glob.affectedRows ?? 0).toBe(0);
    const del = await como(COACH_A, `DELETE FROM public.ejercicios WHERE nombre = $1`, [n("Remo")]);
    expect(del.affectedRows ?? 0).toBe(0);
  });

  it("RLS: el entrenador A sí edita su propio ejercicio", async () => {
    const upd = await como(COACH_A, `UPDATE public.ejercicios SET comentario = 'ok' WHERE id = $1`, [PROPIO_A]);
    expect(upd.affectedRows).toBe(1);
  });
});
