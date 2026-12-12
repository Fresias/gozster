import { beforeEach, describe, expect, it, vi } from "vitest";
import { resolverPaginaServidor } from "@/__tests__/helpers/pagina-servidor";

// GOZS-1436 (T-03): las lecturas de servidor de Studio (dataset del layout, auditoría, cobros y
// ranking funcional) piden el cliente medido, así cada llamada a Supabase deja su línea `[perf]`.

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

  it("cargarDatosStudio usa medir: dataset", async () => {
    const { cargarDatosStudio } = await import("@/components/coach/studio-datos-servidor");
    await cargarDatosStudio().catch(() => {});
    expect(createClient).toHaveBeenCalledWith({ medir: "dataset" });
  });

  it.each([
    ["auditoria", () => import("@/app/(coach)/studio/auditoria/page")],
    ["cobros", () => import("@/app/(coach)/studio/cobros/page")],
    ["ranking-funcional", () => import("@/app/(coach)/studio/ranking-funcional/page")],
  ])("la página %s usa su etiqueta", async (etiqueta, cargar) => {
    const { default: Pagina } = (await cargar()) as unknown as { default: (p: unknown) => unknown };
    await resolverPaginaServidor(Pagina({ searchParams: Promise.resolve({}) })).catch(() => {});
    expect(createClient).toHaveBeenCalledWith({ medir: etiqueta });
  });
});
