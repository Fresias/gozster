import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// GOZS-1816: `supabase db push` en dev falló en 20261231252000 porque el ALTER FUNCTION ... OWNER TO org_definer
// no tenía el par GRANT/REVOKE CREATE ON SCHEMA. En Postgres, el nuevo dueño necesita CREATE en el schema de la
// función; en Supabase el rol que migra no es superusuario, así que sin el GRANT falla. PGlite corre como
// superusuario y no lo reproduce: por eso se valida el texto de las migraciones.
//
// Regla: cada OWNER TO org_definer está dentro de una ventana abierta por GRANT CREATE ON SCHEMA <schema> TO
// org_definer y cerrada por REVOKE CREATE ON SCHEMA <schema> FROM org_definer (para un ALTER con schema explícito,
// ese schema; para un EXECUTE format dinámico, alguna ventana abierta), y toda ventana se cierra en el archivo.

const dir = path.resolve(__dirname, "..", "..", "supabase", "migrations");
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();

type Problema = { file: string; line: number; text: string };

function revisar(file: string, sql: string): Problema[] {
  const problemas: Problema[] = [];
  const abiertos = new Set<string>();
  const schemas = (lista: string) => lista.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  sql.split(/\r?\n/).forEach((raw, i) => {
    const text = raw.replace(/--.*$/, "");
    const grant = text.match(/GRANT\s+CREATE\s+ON\s+SCHEMA\s+([\w\s,]+?)\s+TO\s+org_definer/i);
    if (grant?.[1]) schemas(grant[1]).forEach((s) => abiertos.add(s));
    const revoke = text.match(/REVOKE\s+CREATE\s+ON\s+SCHEMA\s+([\w\s,]+?)\s+FROM\s+org_definer/i);
    if (revoke?.[1]) schemas(revoke[1]).forEach((s) => abiertos.delete(s));
    if (!/OWNER\s+TO\s+org_definer/i.test(text)) return;
    const estatico = text.match(/ALTER\s+FUNCTION\s+(\w+)\./i);
    const ok = estatico?.[1] ? abiertos.has(estatico[1].toLowerCase()) : abiertos.size > 0;
    if (!ok) problemas.push({ file, line: i + 1, text: raw.trim() });
  });
  if (abiertos.size > 0) problemas.push({ file, line: 0, text: `ventana sin REVOKE: ${[...abiertos].join(", ")}` });
  return problemas;
}

describe("migraciones: OWNER TO org_definer con GRANT/REVOKE CREATE ON SCHEMA (GOZS-1816)", () => {
  it("GIVEN las migraciones del repo THEN ningún OWNER TO org_definer queda fuera de la ventana GRANT/REVOKE", () => {
    const problemas = files.flatMap((f) => revisar(f, readFileSync(path.join(dir, f), "utf8")));
    expect(problemas).toEqual([]);
  });

  it("GIVEN 20261231252000 THEN fijar_ve_finanzas_coach cambia de dueño dentro de la ventana de public", () => {
    const f = "20261231252000_multi_org_finanzas_rol_catalogo.sql";
    const sql = readFileSync(path.join(dir, f), "utf8");
    expect(sql).toMatch(/OWNER TO org_definer/);
    expect(revisar(f, sql)).toEqual([]);
  });

  it("GIVEN un ALTER sin GRANT, con el GRANT de otro schema o sin REVOKE THEN la regla lo detecta", () => {
    const alter = "ALTER FUNCTION public.f() OWNER TO org_definer;";
    expect(revisar("a.sql", alter)).toHaveLength(1);
    expect(revisar("b.sql", `GRANT CREATE ON SCHEMA private TO org_definer;\n${alter}\nREVOKE CREATE ON SCHEMA private FROM org_definer;`)).toHaveLength(1);
    expect(revisar("c.sql", `GRANT CREATE ON SCHEMA public TO org_definer;\n${alter}`)).toHaveLength(1);
    expect(revisar("d.sql", `GRANT CREATE ON SCHEMA public, private TO org_definer;\n${alter}\nREVOKE CREATE ON SCHEMA public, private FROM org_definer;`)).toEqual([]);
  });
});
