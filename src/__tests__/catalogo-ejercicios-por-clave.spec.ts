import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { fetchCatalogoEjercicios } from "@/services/alumnos-service";

// OPT-19 (GOZS-1649): el cargador del catálogo de ejercicios pagina por clave (`nombre > último`) en vez
// de `offset`/`Range`. Cliente real de supabase-js contra un PostgREST falso que, como el real, corta en
// 1.000 filas: así se ve la URL exacta de cada pedido.

const MAX_ROWS = 1000;

interface Pedido {
  url: URL;
  range: string | null;
}

function servidorFalso(ejercicios: Array<{ id: string; nombre: string; creado_por: string | null }>) {
  const pedidos: Pedido[] = [];
  const fetchFalso = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const headers = new Headers(init?.headers);
    pedidos.push({ url, range: headers.get("Range") });
    let filas = [...ejercicios].sort((a, b) => (a.nombre < b.nombre ? -1 : a.nombre > b.nombre ? 1 : 0));
    const gt = url.searchParams.get("nombre");
    if (gt) {
      expect(gt.startsWith("gt.")).toBe(true);
      const valor = gt.slice(3);
      filas = filas.filter((f) => f.nombre > valor);
    }
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limite = Math.min(Number(url.searchParams.get("limit") ?? MAX_ROWS), MAX_ROWS);
    filas = filas.slice(offset, offset + limite);
    return new Response(JSON.stringify(filas), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const client = createClient<Database>("http://postgrest.falso", "clave-falsa", {
    global: { fetch: fetchFalso as typeof fetch },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return { client, pedidos };
}

/** Nombres únicos con comas, paréntesis y acentos, que son los que rompen un filtro mal armado. */
function catalogo(n: number) {
  const raros = ["Press, banca", "Remo (polea baja)", "Sentadilla búlgara", "Ñandú, (salto)", "Elevación á,(b)"];
  return Array.from({ length: n }, (_, i) => ({
    id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    nombre: `${raros[i % raros.length]} ${String(i).padStart(4, "0")}`,
    creado_por: null,
  }));
}

describe("OPT-19 · catálogo de ejercicios paginado por clave", () => {
  beforeEach(() => {
    // Sin caché remota del catálogo global: se lee todo con la sesión.
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("con 1.001 ejercicios hace 2 pedidos, sin offset ni Range, y devuelve 1.001 filas sin repetidos", async () => {
    const { client, pedidos } = servidorFalso(catalogo(1001));
    const { ejercicios, error } = await fetchCatalogoEjercicios(client);
    expect(error).toBeNull();
    expect(pedidos).toHaveLength(2);
    for (const p of pedidos) {
      expect(p.url.searchParams.has("offset")).toBe(false);
      expect(p.range).toBeNull();
      expect(p.url.searchParams.get("limit")).toBe("1000");
      expect(p.url.searchParams.get("order")).toBe("nombre.asc");
    }
    expect(ejercicios).toHaveLength(1001);
    expect(new Set(ejercicios.map((e) => e.id)).size).toBe(1001);
  });

  it("con 2.500 ejercicios hace 3 pedidos; desde el segundo, `nombre=gt.<último de la página anterior>`", async () => {
    const datos = catalogo(2500);
    const { client, pedidos } = servidorFalso(datos);
    const { ejercicios } = await fetchCatalogoEjercicios(client);
    expect(pedidos).toHaveLength(3);
    expect(pedidos[0]!.url.searchParams.has("nombre")).toBe(false);
    expect(pedidos[1]!.url.searchParams.get("nombre")).toBe(`gt.${ejercicios[999]!.nombre}`);
    expect(pedidos[2]!.url.searchParams.get("nombre")).toBe(`gt.${ejercicios[1999]!.nombre}`);
    expect(ejercicios).toHaveLength(2500);
    expect(new Set(ejercicios.map((e) => e.id)).size).toBe(2500);
    const esperados = [...datos].sort((a, b) => (a.nombre < b.nombre ? -1 : 1)).map((e) => e.id);
    expect(ejercicios.map((e) => e.id)).toEqual(esperados);
  });

  it("con menos de 1.000 ejercicios hace un solo pedido", async () => {
    const { client, pedidos } = servidorFalso(catalogo(825));
    const { ejercicios } = await fetchCatalogoEjercicios(client);
    expect(pedidos).toHaveLength(1);
    expect(ejercicios).toHaveLength(825);
  });
});
