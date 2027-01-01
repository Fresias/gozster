import { execFileSync } from "node:child_process";

/** SQL directo contra el Postgres local del CLI (contenedor `supabase_db_gozster`). Solo para preparar datos. */
export function sql(consulta: string): string {
  return execFileSync("docker", ["exec", "supabase_db_gozster", "psql", "-U", "postgres", "-At", "-c", consulta], {
    encoding: "utf8",
  }).trim();
}

export const ELENA = "10ca1000-0000-4000-8000-0000000000b5";
