import { beforeEach, describe, expect, it, vi } from "vitest";
import { resolverPaginaServidor } from "@/__tests__/helpers/pagina-servidor";

// GOZS-1436 (T-03): las lecturas de servidor de Studio (hoy solo ranking funcional; dataset del
// layout, Cobros y Auditoría pasaron al navegador en ADR-007 T06/T06b) piden el cliente medido, así cada llamada a Supabase deja su línea `[perf]`.

const createClient = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: (...a: unknown[]) => createClient(...a) }));

function clienteVacio() {
  const vacio = { data: [], error: null, count: 0 };
  const consulta: Record<string, unknown> = {};
  const encadenar = () => consulta;
  for (const m of ["select", "eq", "neq", "or", "in", "gte", "lte", "lt", "gt", "order", "limit", "range", "is", "not", "filter", "match"]) {
    consulta[m] = encadenar;
  }
  consulta.maybeSingle = async () => ({ data: null, error: null });
  consulta.single = async () => ({ data: null, error: null });
  consulta.then = (ok: (v: unknown) => unknown) => Promise.resolve(vacio).then(ok);
  return {
    auth: {
      getClaims: async () => ({ data: { claims: { sub: "u1", app_metadata: { rol: "ENTRENADOR" } } }, error: null }),
      getUser: async () => ({ data: { user: { id: "u1", app_metadata: { rol: "ENTRENADOR" } } }, error: null }),
    },
    from: () => consulta,
    rpc: () => consulta,
  };
}

describe("GOZS-1436 · lecturas de Studio con el cliente medido", () => {
  beforeEach(() => {
    createClient.mockReset();
    createClient.mockImplementation(async () => clienteVacio());
  });

  it("el layout de /studio es shell estático (ADR-007 T06) y emite 0 llamadas createClient en SSR", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const layoutSource = fs.readFileSync(
      path.resolve(__dirname, "../app/(coach)/studio/layout.tsx"),
      "utf8",
    );
    expect(layoutSource).toContain('export const ensureStatic = "shell"');
    expect(layoutSource).toContain("StudioLocalFirstProvider");
    expect(layoutSource).not.toContain("studio-datos-servidor");
    expect(layoutSource).not.toContain("createClient");
  });

  // GOZS-1554 (ADR-007 T06b): Cobros y Auditoría ya no leen en el servidor (las lee el navegador).
  it.each([
    ["auditoria", () => import("@/app/(coach)/studio/auditoria/page")],
    ["cobros", () => import("@/app/(coach)/studio/cobros/page")],
  ])("la página %s es armazón estático: 0 createClient de servidor", async (_etiqueta, cargar) => {
    const { default: Pagina } = (await cargar()) as unknown as { default: (p: unknown) => unknown };
    await resolverPaginaServidor(Pagina({ searchParams: Promise.resolve({}) })).catch(() => {});
    expect(createClient).not.toHaveBeenCalled();
  });

  it.each([
    ["ranking-funcional", () => import("@/app/(coach)/studio/ranking-funcional/page")],
  ])("la página %s usa su etiqueta", async (etiqueta, cargar) => {
    const { default: Pagina } = (await cargar()) as unknown as { default: (p: unknown) => unknown };
    await resolverPaginaServidor(Pagina({ searchParams: Promise.resolve({}) })).catch(() => {});
    expect(createClient).toHaveBeenCalledWith({ medir: etiqueta });
  });
});
