#!/usr/bin/env node
// GOZS-1884: entorno local (Supabase en Docker + seeds). Ver docs/operations/entorno-local.md.
//   node scripts/entorno-local.mjs up      levanta Supabase local y escribe .env.local
//   node scripts/entorno-local.mjs reset   migraciones + seeds desde cero (borra los datos locales)
//   node scripts/entorno-local.mjs env     reescribe .env.local con las claves locales del CLI
//   node scripts/entorno-local.mjs dev     next dev contra el Supabase local (args extra van a next)
//   node scripts/entorno-local.mjs down    apaga los contenedores (conserva los datos)
import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const SUPABASE = "npx -y supabase@3.8.0";
const LOCAL_URL = /^http:\/\/(127\.0\.0\.1|localhost):\d+$/;

function sh(cmd) {
  execSync(cmd, { stdio: "inherit" });
}

function leerLocal() {
  const salida = execSync(`${SUPABASE} status -o env`, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const vars = Object.fromEntries(
    salida
      .split(/\r?\n/)
      .map((l) => l.match(/^([A-Z_]+)="?(.*?)"?$/))
      .filter(Boolean)
      .map((m) => [m[1], m[2]]),
  );
  // Nunca escribir algo que no sea el Supabase local.
  if (!LOCAL_URL.test(vars.API_URL ?? "") || !vars.ANON_KEY || !vars.SERVICE_ROLE_KEY) {
    throw new Error("supabase status no devolvió un Supabase local; ¿corriste `up`?");
  }
  return {
    NEXT_PUBLIC_SUPABASE_URL: vars.API_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: vars.ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: vars.SERVICE_ROLE_KEY,
    NEXT_PUBLIC_APP_ENV: "local",
  };
}

function escribirEnv() {
  const local = leerLocal();
  const contenido = [
    "# Generado por scripts/entorno-local.mjs (GOZS-1884). Solo claves locales del CLI de Supabase.",
    ...Object.entries(local).map(([k, v]) => `${k}=${v}`),
    "",
  ].join("\n");
  writeFileSync(new URL("../.env.local", import.meta.url), contenido, "utf8");
  console.log(`.env.local → ${local.NEXT_PUBLIC_SUPABASE_URL}`);
}

// Next da prioridad a las variables del proceso sobre .env.local: si la terminal (o el runtime
// de un agente) ya trae NEXT_PUBLIC_SUPABASE_* de dev, `npm run dev` iría contra dev. `dev`
// las pisa con las locales.
function dev(args) {
  const local = leerLocal();
  console.log(`next dev → ${local.NEXT_PUBLIC_SUPABASE_URL} (abrí http://localhost, no 127.0.0.1)`);
  execSync(`npx next dev ${args.join(" ")}`, { stdio: "inherit", env: { ...process.env, ...local } });
}

const comando = process.argv[2];
if (comando === "up") {
  sh(`${SUPABASE} start`);
  escribirEnv();
} else if (comando === "reset") {
  sh(`${SUPABASE} db reset --local`);
} else if (comando === "env") {
  escribirEnv();
} else if (comando === "dev") {
  dev(process.argv.slice(3));
} else if (comando === "down") {
  sh(`${SUPABASE} stop`);
} else {
  console.error("Uso: node scripts/entorno-local.mjs <up|reset|env|dev|down>");
  process.exit(1);
}
