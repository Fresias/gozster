import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";

import { AuditoriaCambiosPanel } from "@/components/coach/auditoria-cambios-panel";
import {
  LIMITE_AUDITORIA,
  pedirPaginaAuditoria,
  normalizarFiltroAuditoria,
  resumirCambio,
  type RegistroAuditoria,
} from "@/services/auditoria-service";

const registro = (over: Partial<RegistroAuditoria> = {}): RegistroAuditoria => ({
  id: "a1",
  entidad: "contrataciones",
  entidad_id: "c1",
  accion: "EXTENSION_EXCEPCIONAL",
  motivo: "Lesión documentada",
  valores_anteriores: { fecha_fin: "2026-11-30", estado: "VIGENTE" },
  valores_nuevos: { fecha_fin: "2026-12-15", estado: "VIGENTE" },
  created_at: "2026-11-20T15:00:00Z",
  autor_nombre: "Profe Ana",
  ...over,
});

/** Cliente mínimo que registra la llamada a la RPC y devuelve `resultado`. */
function clienteFalso(resultado: { data: unknown; error: unknown }) {
  const rpc = vi.fn(async () => resultado);
  const client = { rpc } as unknown as SupabaseClient<Database>;
  return { client, rpc };
}

describe("Historial de cambios en Coach Studio (GOZS-723)", () => {
  it("GIVEN registros THEN muestra acción, entidad, autor, motivo y solo los campos que cambiaron", () => {
    const html = renderToStaticMarkup(<AuditoriaCambiosPanel userId="u1" pagina={{ filas: [registro()], siguiente: null }} />);
    expect(html).toContain('data-testid="auditoria-lista"');
    expect(html).toContain("Extensión excepcional");
    expect(html).toContain("Contratación");
    expect(html).toContain("Por Profe Ana");
    expect(html).toContain("Motivo: Lesión documentada");
    expect(html).toContain("Fecha fin:");
    expect(html).not.toContain("fecha_fin");
    expect(html).toContain("30 nov 2026 → 15 dic 2026");
    expect(html).not.toContain("estado:");
  });

  it("GIVEN base vacía THEN muestra estado vacío sin datos demo", () => {
    const html = renderToStaticMarkup(<AuditoriaCambiosPanel userId="u1" />);
    expect(html).toContain('data-testid="auditoria-vacia"');
    expect(html).toContain("Todavía no hay cambios registrados");
    expect(html).not.toContain('data-testid="auditoria-registro"');
  });

  it("GIVEN un filtro activo THEN preselecciona las opciones y ofrece limpiar", () => {
    const html = renderToStaticMarkup(
      <AuditoriaCambiosPanel userId="u1" filtro={{ entidad: "dias_rutina", accion: "DELETE" }} />,
    );
    expect(html).toContain('<option value="dias_rutina" selected="">');
    expect(html).toContain('<option value="DELETE" selected="">');
    expect(html).toContain("Sin cambios para este filtro");
    expect(html).toContain("Limpiar");
  });

  it("GIVEN un error de carga THEN lo muestra como alerta y no como base vacía", () => {
    const html = renderToStaticMarkup(<AuditoriaCambiosPanel userId="u1" error="No pudimos cargar el historial de cambios." />);
    expect(html).toContain('role="alert"');
    expect(html).toContain("No pudimos cargar el historial de cambios.");
    expect(html).not.toContain('data-testid="auditoria-vacia"');
  });

  it("normalizarFiltroAuditoria ignora valores desconocidos", () => {
    expect(normalizarFiltroAuditoria({ entidad: "pagos", accion: "UPDATE" })).toEqual({ entidad: undefined, accion: "UPDATE" });
    expect(normalizarFiltroAuditoria({ entidad: "toString" })).toEqual({ entidad: undefined, accion: undefined });
    expect(normalizarFiltroAuditoria(undefined)).toEqual({ entidad: undefined, accion: undefined });
  });

  it("resumirCambio acota valores largos y tolera JSON no objeto", () => {
    expect(resumirCambio({ nota: "x".repeat(200) }, null)).toEqual([
      { campo: "nota", antes: `${"x".repeat(59)}…`, despues: "—" },
    ]);
    expect(resumirCambio(null, ["a"])).toEqual([]);
  });

  it("pedirPaginaAuditoria pide vista_auditoria con filtro, cursor y límite, y devuelve filas y cursor", async () => {
    const siguiente = { created_at: "2026-11-20T15:00:00.123456+00:00", id: "a1" };
    const { client, rpc } = clienteFalso({ data: { filas: [registro()], siguiente }, error: null });
    const pagina = await pedirPaginaAuditoria(
      client,
      { entidad: "contrataciones", accion: "EXTENSION_EXCEPCIONAL" },
      { created_at: "2026-11-21T00:00:00+00:00", id: "z9" },
    );
    expect(rpc).toHaveBeenCalledWith("vista_auditoria", {
      p_cursor: { created_at: "2026-11-21T00:00:00+00:00", id: "z9" },
      p_limite: LIMITE_AUDITORIA,
      p_entidad: "contrataciones",
      p_accion: "EXTENSION_EXCEPCIONAL",
    });
    expect(pagina.filas[0]?.autor_nombre).toBe("Profe Ana");
    expect(pagina.siguiente).toEqual(siguiente);
  });

  it("pedirPaginaAuditoria sin cursor pide la primera página; sin siguiente devuelve null", async () => {
    const { client, rpc } = clienteFalso({ data: { filas: [], siguiente: null }, error: null });
    expect(await pedirPaginaAuditoria(client)).toEqual({ filas: [], siguiente: null });
    expect(rpc).toHaveBeenCalledWith("vista_auditoria", {
      p_cursor: undefined,
      p_limite: LIMITE_AUDITORIA,
      p_entidad: undefined,
      p_accion: undefined,
    });
  });

  it("pedirPaginaAuditoria convierte el error de Supabase en un mensaje genérico", async () => {
    const { client } = clienteFalso({ data: null, error: { message: "permission denied for table" } });
    await expect(pedirPaginaAuditoria(client)).rejects.toThrow("No pudimos cargar el historial de cambios.");
  });
});
