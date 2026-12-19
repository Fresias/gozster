import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// OPT-23 (23.3, GOZS-1661): con `claseId` válido en la URL, la página del ranking del Studio pide las clases
// y `vista_ranking` de esa clase a la vez; sin `claseId`, o si la clase pedida no vuelve, sigue en dos pasos.

const serverClient = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => serverClient.current }));

import StudioRankingFuncionalPage from "@/app/(coach)/studio/ranking-funcional/page";
import { resolverPaginaServidor } from "@/__tests__/helpers/pagina-servidor";

(globalThis as any).React = React;

const PEDIDA = "00000000-0000-4000-8000-0000000000a1";
const FUNCIONAL = "00000000-0000-4000-8000-0000000000f1";
const vista = (claseId: string) => ({ modo: "clase", ejercicio_id: null, reservas: [], filas: [], cursor: null, claseId });

function crearCliente(clases: unknown[]) {
  const eventos: string[] = [];
  let soltarClases: () => void = () => {};
  const clasesListas = new Promise<void>((r) => (soltarClases = r));
  const rpc = vi.fn(async (fn: string, args: { p_clase_id?: string }) => {
    eventos.push(`rpc:${fn}:${args.p_clase_id ?? "-"}`);
    return { data: vista(args.p_clase_id ?? "-"), error: null };
  });
  const builder: any = {
    or: () => builder,
    order: () => builder,
    then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) =>
      clasesListas.then(() => {
        eventos.push("clases:resuelta");
        return { data: clases, error: null };
      }).then(ok, ko),
  };
  const client = { rpc, from: vi.fn(() => ({ select: () => builder })) };
  return { client, rpc, eventos, soltarClases };
}

async function renderizar(params: Record<string, string>, cliente: ReturnType<typeof crearCliente>) {
  serverClient.current = cliente.client;
  const pagina = resolverPaginaServidor(StudioRankingFuncionalPage({ searchParams: Promise.resolve(params) }));
  // Deja correr las microtareas: con la clase en la URL, la vista ya se pidió aunque las clases no volvieron.
  for (let i = 0; i < 10; i++) await Promise.resolve();
  const antesDeClases = [...cliente.eventos];
  cliente.soltarClases();
  const el = await pagina;
  return { antesDeClases, props: el.props as { vistaInicial: { claseId: string; vista: { claseId: string } } | null } };
}

describe("OPT-23 · ranking del Studio: clases y vista en paralelo cuando la URL trae la clase", () => {
  beforeEach(() => vi.clearAllMocks());

  it("GIVEN ?claseId=<uuid> válido WHEN carga THEN pide vista_ranking antes de que vuelvan las clases y pinta esa vista", async () => {
    const cliente = crearCliente([
      { id: FUNCIONAL, actividad: "FUNCIONAL", estado: "PROGRAMADA" },
      { id: PEDIDA, actividad: "BOXEO", estado: "PROGRAMADA" },
    ]);
    const { antesDeClases, props } = await renderizar({ claseId: PEDIDA }, cliente);
    expect(antesDeClases).toEqual([`rpc:vista_ranking:${PEDIDA}`]);
    expect(cliente.rpc).toHaveBeenCalledTimes(1);
    expect(props.vistaInicial?.claseId).toBe(PEDIDA);
    expect(props.vistaInicial?.vista.claseId).toBe(PEDIDA);
  });

  it("GIVEN ?claseId de una clase que no vuelve en la lista THEN descarta esa vista y pide la de la clase por defecto", async () => {
    const cliente = crearCliente([{ id: FUNCIONAL, actividad: "FUNCIONAL", estado: "PROGRAMADA" }]);
    const { props } = await renderizar({ claseId: PEDIDA }, cliente);
    expect(cliente.eventos).toEqual([`rpc:vista_ranking:${PEDIDA}`, "clases:resuelta", `rpc:vista_ranking:${FUNCIONAL}`]);
    expect(props.vistaInicial?.claseId).toBe(FUNCIONAL);
    expect(props.vistaInicial?.vista.claseId).toBe(FUNCIONAL);
  });

  it("GIVEN sin claseId THEN sigue en dos pasos: primero las clases, después la vista de la clase por defecto", async () => {
    const cliente = crearCliente([{ id: FUNCIONAL, actividad: "FUNCIONAL", estado: "PROGRAMADA" }]);
    const { antesDeClases, props } = await renderizar({}, cliente);
    expect(antesDeClases).toEqual([]);
    expect(cliente.eventos).toEqual(["clases:resuelta", `rpc:vista_ranking:${FUNCIONAL}`]);
    expect(props.vistaInicial?.claseId).toBe(FUNCIONAL);
  });
});
