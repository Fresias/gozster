import { describe, it, expect } from "vitest";
import {
  corsHeaders,
  parsearOrigenesPermitidos,
  ORIGEN_PRODUCCION,
} from "../../supabase/functions/_shared/cors";
import {
  crearHandler as crearAlta,
  type AltaAlumnoDeps,
} from "../../supabase/functions/alta-alumno-directa/handler";
import {
  crearHandler as crearReset,
  type ResetearPasswordDeps,
} from "../../supabase/functions/resetear-password-alumno/handler";

// GOZS-1086 (Refs #816): allowlist exacta de orígenes, sin comodines, Vary: Origin.

const DEV = "https://gozster-git-develop-fresias-projects.vercel.app";
const LOCAL = "http://localhost:3100";
const EVIL = "https://evil.example";

const req = (method: string, origin?: string) =>
  new Request("https://x", { method, headers: origin ? { Origin: origin } : {} });

describe("parsearOrigenesPermitidos", () => {
  it("lista separada por comas, trimmed y sin vacíos", () => {
    expect(parsearOrigenesPermitidos(` ${DEV} ,, ${LOCAL} ,`)).toEqual([DEV, LOCAL]);
  });

  it("descarta comodines", () => {
    expect(parsearOrigenesPermitidos(`*,https://*.vercel.app,${LOCAL}`)).toEqual([LOCAL]);
    expect(parsearOrigenesPermitidos("*")).toEqual([ORIGEN_PRODUCCION]);
  });

  it("retrocompatible con GOZSTER_ALLOWED_ORIGIN singular", () => {
    expect(parsearOrigenesPermitidos(undefined, DEV)).toEqual([DEV]);
    expect(parsearOrigenesPermitidos("", ` ${DEV} `)).toEqual([DEV]);
  });

  it("la lista plural tiene prioridad sobre el singular", () => {
    expect(parsearOrigenesPermitidos(LOCAL, DEV)).toEqual([LOCAL]);
  });

  it("sin env vars: solo producción", () => {
    expect(parsearOrigenesPermitidos(undefined, undefined)).toEqual(["https://gozster.vercel.app"]);
    expect(parsearOrigenesPermitidos(null, null)).toEqual(["https://gozster.vercel.app"]);
  });
});

describe("corsHeaders", () => {
  const permitidos = parsearOrigenesPermitidos(`${DEV},${LOCAL}`);

  it("eco exacto del origen permitido + Vary: Origin", () => {
    const h = corsHeaders(req("POST", LOCAL), permitidos);
    expect(h["Access-Control-Allow-Origin"]).toBe(LOCAL);
    expect(h.Vary).toBe("Origin");
  });

  it("no refleja un origen rechazado (ni variantes de prefijo/sufijo)", () => {
    for (const o of [EVIL, `${LOCAL}.evil.example`, "http://localhost:31000", DEV.toUpperCase()]) {
      const h = corsHeaders(req("POST", o), permitidos);
      expect(h["Access-Control-Allow-Origin"]).toBe(DEV);
      expect(h.Vary).toBe("Origin");
    }
  });
});

const altaDeps: AltaAlumnoDeps = {
  usuarioDesdeToken: async () => null,
  rolDePerfil: async () => null,
  crearUsuario: async () => ({ error: "otro" }),
  upsertPerfil: async () => false,
  eliminarUsuario: async () => {},
  enviarCredenciales: async () => false,
};

const resetDeps: ResetearPasswordDeps = {
  generarPassword: () => "x",
  usuarioDesdeToken: async () => null,
  perfil: async () => null,
  organizacionDelLlamante: async () => null,
  cambiarPassword: async () => false,
  marcarCambioObligatorio: async () => false,
};

describe.each([
  ["alta-alumno-directa", (o: string[]) => crearAlta(altaDeps, o)],
  ["resetear-password-alumno", (o: string[]) => crearReset(resetDeps, o)],
])("%s", (_nombre, crear) => {
  const dev = crear(parsearOrigenesPermitidos(`${DEV},${LOCAL}`));

  it.each(["OPTIONS", "POST"])("%s desde origen permitido: eco + Vary", async (method) => {
    const res = await dev(req(method, LOCAL));
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(LOCAL);
    expect(res.headers.get("Vary")).toBe("Origin");
  });

  it.each(["OPTIONS", "POST"])("%s desde origen rechazado: sin eco, con Vary", async (method) => {
    const res = await dev(req(method, EVIL));
    expect(res.headers.get("Access-Control-Allow-Origin")).not.toBe(EVIL);
    expect(res.headers.get("Vary")).toBe("Origin");
  });

  it("producción (solo singular o sin env): idéntico al actual", async () => {
    for (const h of [crear(parsearOrigenesPermitidos(undefined, ORIGEN_PRODUCCION)), crear(parsearOrigenesPermitidos())]) {
      for (const origin of [ORIGEN_PRODUCCION, EVIL, undefined]) {
        const res = await h(req("OPTIONS", origin));
        expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://gozster.vercel.app");
        expect(res.headers.get("Vary")).toBe("Origin");
      }
    }
  });
});
