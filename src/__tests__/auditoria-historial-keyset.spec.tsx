import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PaginaAuditoria, RegistroAuditoria } from "@/services/auditoria-service";

// GOZS-1447 (T-21c): el «Historial de cambios» trae la primera página del servidor y el navegador pide
// las siguientes con el cursor. El store de la sección conserva lo ya visto: al volver antes de que venza
// la frescura no se vuelve a pedir.

const rpc = vi.fn();
vi.mock("@/lib/supabase/client", () => ({ supabase: { rpc: (...args: unknown[]) => rpc(...args) } }));

// Specs SSR (AGENTS.md): el hook de Zustand lee `getState()` para ver el store sembrado.
vi.mock("@/store/use-auditoria-store", async (importOriginal) => {
  const m = await importOriginal<typeof import("@/store/use-auditoria-store")>();
  const hook = Object.assign(
    <T,>(sel: (s: ReturnType<typeof m.useAuditoriaStore.getState>) => T) => sel(m.useAuditoriaStore.getState()),
    m.useAuditoriaStore,
  );
  return { ...m, useAuditoriaStore: hook };
});

const { AUDITORIA_FRESCURA_MS, claveAuditoria, combinarPrimeraPagina, useAuditoriaStore } = await import(
  "@/store/use-auditoria-store"
);
const { AuditoriaHistorial } = await import("@/components/coach/auditoria-historial");

const fila = (n: number): RegistroAuditoria => ({
  id: `id-${String(n).padStart(3, "0")}`,
  entidad: "planes_entrenamiento",
  entidad_id: "p1",
  accion: "UPDATE",
  motivo: `Motivo ${n}`,
  valores_anteriores: null,
  valores_nuevos: null,
  created_at: "2026-12-01T12:00:00.000000+00:00",
  autor_nombre: "Profe Ana",
});
const filas = (desde: number, hasta: number) => Array.from({ length: hasta - desde + 1 }, (_, i) => fila(desde + i));
const cursorDe = (f: RegistroAuditoria) => ({ created_at: f.created_at, id: f.id });
const pagina = (desde: number, hasta: number, hayMas: boolean): PaginaAuditoria => {
  const fs = filas(desde, hasta);
  return { filas: fs, siguiente: hayMas ? cursorDe(fs.at(-1)!) : null };
};

const U = "coach-1";
const SIN_FILTRO = {};
const historial = (userId = U, filtro = SIN_FILTRO) => useAuditoriaStore.getState().historiales[claveAuditoria(userId, filtro)];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-12T12:00:00Z"));
  rpc.mockReset();
  useAuditoriaStore.getState().reset();
});
afterEach(() => vi.useRealTimers());

describe("GOZS-1447 · store del historial: páginas siguientes por cursor", () => {
  it("«ver anteriores» pide la página que sigue al cursor y la suma sin repetir filas", async () => {
    const primera = pagina(1, 50, true);
    useAuditoriaStore.getState().sembrar(U, SIN_FILTRO, primera);
    rpc.mockResolvedValueOnce({ data: pagina(51, 100, true), error: null });

    await useAuditoriaStore.getState().cargarSiguiente(U, SIN_FILTRO);

    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("vista_auditoria", {
      p_cursor: primera.siguiente,
      p_limite: 50,
      p_entidad: undefined,
      p_accion: undefined,
    });
    expect(historial()?.filas.map((f) => f.id)).toEqual(filas(1, 100).map((f) => f.id));
    expect(historial()?.siguiente).toEqual(cursorDe(fila(100)));
  });

  it("con filtro, el pedido lleva el filtro (la búsqueda va al servidor, no filtra lo cargado)", async () => {
    const filtro = { entidad: "contrataciones" };
    useAuditoriaStore.getState().sembrar(U, filtro, pagina(1, 2, true));
    rpc.mockResolvedValueOnce({ data: pagina(3, 3, false), error: null });
    await useAuditoriaStore.getState().cargarSiguiente(U, filtro);
    expect(rpc.mock.calls[0]?.[1]).toMatchObject({ p_entidad: "contrataciones", p_cursor: cursorDe(fila(2)) });
    expect(historial(U, filtro)?.siguiente).toBeNull();
  });

  it("en la última página no pide más; dos clics seguidos hacen un solo pedido", async () => {
    useAuditoriaStore.getState().sembrar(U, SIN_FILTRO, pagina(1, 3, false));
    await useAuditoriaStore.getState().cargarSiguiente(U, SIN_FILTRO);
    expect(rpc).not.toHaveBeenCalled();

    useAuditoriaStore.getState().sembrar("coach-2", SIN_FILTRO, pagina(1, 50, true));
    let resolver: (v: unknown) => void = () => {};
    rpc.mockReturnValueOnce(new Promise((r) => (resolver = r)));
    const a = useAuditoriaStore.getState().cargarSiguiente("coach-2", SIN_FILTRO);
    const b = useAuditoriaStore.getState().cargarSiguiente("coach-2", SIN_FILTRO);
    resolver({ data: pagina(51, 60, false), error: null });
    await Promise.all([a, b]);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(historial("coach-2")?.filas).toHaveLength(60);
  });

  it("si falla, conserva lo cargado y avisa", async () => {
    useAuditoriaStore.getState().sembrar(U, SIN_FILTRO, pagina(1, 50, true));
    rpc.mockResolvedValueOnce({ data: null, error: { message: "timeout" } });
    await useAuditoriaStore.getState().cargarSiguiente(U, SIN_FILTRO);
    expect(historial()?.filas).toHaveLength(50);
    expect(historial()?.siguiente).toEqual(cursorDe(fila(50)));
    expect(useAuditoriaStore.getState().errores[claveAuditoria(U, SIN_FILTRO)]).toMatch(/No pudimos cargar más cambios/);
  });
});

describe("GOZS-1447 · frescura: volver a la vista no vuelve a pedir lo ya visto", () => {
  async function verDosPaginas() {
    useAuditoriaStore.getState().sembrar(U, SIN_FILTRO, pagina(1, 50, true));
    rpc.mockResolvedValueOnce({ data: pagina(51, 100, true), error: null });
    await useAuditoriaStore.getState().cargarSiguiente(U, SIN_FILTRO);
    rpc.mockClear();
  }

  it("GIVEN se vuelve antes de que venza THEN muestra las 2 páginas vistas sin pedirlas otra vez", async () => {
    await verDosPaginas();
    vi.setSystemTime(Date.now() + AUDITORIA_FRESCURA_MS - 1);
    // Al volver, la página del servidor trae la primera página otra vez.
    useAuditoriaStore.getState().sembrar(U, SIN_FILTRO, pagina(1, 50, true));
    expect(rpc).not.toHaveBeenCalled();
    expect(historial()?.filas).toHaveLength(100);
    expect(historial()?.siguiente).toEqual(cursorDe(fila(100)));
  });

  it("GIVEN entraron cambios nuevos mientras tanto THEN aparecen arriba y lo visto sigue debajo, sin repetir", async () => {
    await verDosPaginas();
    // Llegaron 2 cambios más nuevos: la primera página ahora es [n1, n2, 1..48].
    const nuevos = [{ ...fila(900), id: "nuevo-1" }, { ...fila(901), id: "nuevo-2" }];
    const primera = { filas: [...nuevos, ...filas(1, 48)], siguiente: cursorDe(fila(48)) };
    useAuditoriaStore.getState().sembrar(U, SIN_FILTRO, primera);
    const ids = historial()!.filas.map((f) => f.id);
    expect(ids).toEqual(["nuevo-1", "nuevo-2", ...filas(1, 100).map((f) => f.id)]);
    expect(historial()?.siguiente).toEqual(cursorDe(fila(100)));
  });

  it("GIVEN venció la frescura THEN vuelve a la primera página del servidor", async () => {
    await verDosPaginas();
    vi.setSystemTime(Date.now() + AUDITORIA_FRESCURA_MS);
    useAuditoriaStore.getState().sembrar(U, SIN_FILTRO, pagina(1, 50, true));
    expect(historial()?.filas).toHaveLength(50);
    expect(historial()?.siguiente).toEqual(cursorDe(fila(50)));
  });

  it("combinarPrimeraPagina: si entraron más cambios que una página (hueco) o es otro usuario, empieza de nuevo", () => {
    const previo = { userId: U, filas: filas(1, 100), siguiente: cursorDe(fila(100)), ms: Date.now() };
    const sinSolape = { filas: filas(500, 549), siguiente: cursorDe(fila(549)) };
    expect(combinarPrimeraPagina(previo, U, sinSolape).filas).toEqual(sinSolape.filas);
    expect(combinarPrimeraPagina(previo, "otro", pagina(1, 50, true)).filas).toHaveLength(50);
  });

  it("el cierre de sesión (reset) borra el historial de la memoria", async () => {
    await verDosPaginas();
    useAuditoriaStore.getState().reset();
    expect(historial()).toBeUndefined();
  });
});

describe("GOZS-1447 · AuditoriaHistorial: lo que ve el entrenador", () => {
  it("sin store sembrado (HTML del servidor) muestra la primera página y el botón para ver anteriores", () => {
    const html = renderToStaticMarkup(<AuditoriaHistorial userId={U} filtro={SIN_FILTRO} primeraPagina={pagina(1, 3, true)} />);
    expect(html.match(/data-testid="auditoria-registro"/g)).toHaveLength(3);
    expect(html).toContain('data-testid="auditoria-cargar-mas"');
    expect(html).toContain("Ver más cambios");
  });

  it("con dos páginas en el store muestra las dos; en la última no ofrece más", async () => {
    useAuditoriaStore.getState().sembrar(U, SIN_FILTRO, pagina(1, 3, true));
    rpc.mockResolvedValueOnce({ data: pagina(4, 5, false), error: null });
    await useAuditoriaStore.getState().cargarSiguiente(U, SIN_FILTRO);
    const html = renderToStaticMarkup(<AuditoriaHistorial userId={U} filtro={SIN_FILTRO} primeraPagina={pagina(1, 3, true)} />);
    expect(html.match(/data-testid="auditoria-registro"/g)).toHaveLength(5);
    expect(html).toContain("Motivo 5");
    expect(html).not.toContain('data-testid="auditoria-cargar-mas"');
  });

  it("si falla la página siguiente muestra el aviso y deja las filas", async () => {
    useAuditoriaStore.getState().sembrar(U, SIN_FILTRO, pagina(1, 3, true));
    rpc.mockRejectedValueOnce(new Error("Failed to fetch"));
    await useAuditoriaStore.getState().cargarSiguiente(U, SIN_FILTRO);
    const html = renderToStaticMarkup(<AuditoriaHistorial userId={U} filtro={SIN_FILTRO} primeraPagina={pagina(1, 3, true)} />);
    expect(html).toContain('data-testid="auditoria-mas-error"');
    expect(html.match(/data-testid="auditoria-registro"/g)).toHaveLength(3);
    expect(html).toContain('data-testid="btn-reintentar-auditoria-mas"');
  });

  it("sin filas muestra el estado vacío, según haya filtro o no", () => {
    const vacia = { filas: [], siguiente: null };
    expect(renderToStaticMarkup(<AuditoriaHistorial userId={U} filtro={SIN_FILTRO} primeraPagina={vacia} />)).toContain(
      "Todavía no hay cambios registrados",
    );
    expect(
      renderToStaticMarkup(<AuditoriaHistorial userId={U} filtro={{ accion: "DELETE" }} primeraPagina={vacia} />),
    ).toContain("Sin cambios para este filtro");
  });
});
