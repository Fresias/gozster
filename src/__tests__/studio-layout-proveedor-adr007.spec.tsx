/**
 * ADR-007 T06b (GOZS-1554) · Escenario trampa: el proveedor local-first no se remonta al cambiar de pestaña.
 *
 * El armazón (`StudioShell`) envuelve la sección en `<ViewTransition key={pathname}>`: todo lo que quede
 * debajo se remonta en cada cambio de sección. Con `StudioLocalFirstProvider` adentro, cada vuelta a una
 * pestaña perdía los datos (marcador o esqueleto), releía la Cache API y volvía a pedir `sync_studio`
 * (dogfood `t06r2`: "todas, salvo Agenda, muestran esqueleto" al volver). Acá se renderiza el layout real
 * con un armazón mínimo que conserva solo ese `key`; el real necesita `window` y no corre en este entorno.
 */

import { fuentePantalla } from "@/__tests__/helpers/fuente-pantallas";
import * as React from "react";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { render } from "@/test-utils/no-demo-literals";

const mocks = vi.hoisted(() => {
  const rpcs: string[] = [];
  return {
    pathname: "/studio/cobros",
    rpcs,
    client: {
      auth: {
        onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
        getUser: vi.fn(async () => ({ data: { user: { id: "00000000-0000-4000-8000-0000000c1554" } }, error: null })),
        getSession: vi.fn(async () => ({ data: { session: { user: { id: "00000000-0000-4000-8000-0000000c1554" } } }, error: null })),
      },
      rpc: vi.fn(async (nombre: string) => {
        rpcs.push(nombre);
        if (nombre === "sync_studio") return { data: { sin_cambios: true, versiones: {}, bloques: {} }, error: null };
        return { data: null, error: null };
      }),
      from: vi.fn(),
    },
  };
});

vi.mock("next/font/local", () => ({ default: () => ({ variable: "", className: "" }) }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname }));
vi.mock("@/lib/supabase/client", () => ({ supabase: mocks.client }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => mocks.client }));
vi.mock("@/lib/session-scope", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/session-scope")>();
  return { ...actual, leerUsuarioIdDesdeCookieSupabase: vi.fn(() => "00000000-0000-4000-8000-0000000c1554") };
});
// Armazón mínimo: lo único que importa acá del real es el `key={pathname}` alrededor de la sección.
vi.mock("@/components/coach/studio-shell", async () => {
  const { usePathname } = await import("next/navigation");
  return {
    StudioShell: ({ children }: { children: React.ReactNode }) => <main key={usePathname()}>{children}</main>,
  };
});

import CoachStudioLayout from "@/app/(coach)/studio/layout";
import { useDatosStudio } from "@/components/coach/studio-datos";

(globalThis as unknown as { React: typeof React }).React = React;

let montajes = 0;
function Seccion({ nombre }: { nombre: string }) {
  const datos = useDatosStudio();
  React.useState(() => {
    montajes += 1;
    return null;
  });
  return <div data-testid={`seccion-${nombre}`}>{datos?.userId ? "con datos" : "sin datos"}</div>;
}

describe("ADR-007 T06b (GOZS-1554) · Layout de /studio: el proveedor sobrevive al cambio de pestaña", () => {
  it("TRAMPA · GIVEN el armazón remonta la sección por pathname WHEN se cambia de pestaña THEN el proveedor conserva los datos y no vuelve a pedir sync_studio", async () => {
    // El armazón real sigue poniendo `key={pathname}` sobre la sección fuera de las secciones cliente
    // (GOZS-1567: entre ellas la key es fija); si se quita, este escenario no aplica.
    const shell = fuentePantalla("studio-shell.tsx");
    expect(shell).toMatch(/<ViewTransition\s+key=\{esRutaSeccionCliente\(pathname\) \? "secciones-cliente" : pathname\}/);

    const vista = render(<CoachStudioLayout><Seccion nombre="cobros" /></CoachStudioLayout>);
    await vi.waitFor(() => expect(vista.queryByTestId("seccion-cobros")?.textContent).toBe("con datos"));
    expect(mocks.rpcs.filter((r) => r === "sync_studio")).toHaveLength(1);

    // El renderer de prueba reutiliza instancias por ruta de árbol: la sección de destino usa un pathname
    // que todavía no se montó, así lo que esté bajo el `key` se monta de cero (como en React).
    mocks.pathname = "/studio";
    vista.rerender(<CoachStudioLayout><Seccion nombre="inicio" /></CoachStudioLayout>);
    mocks.pathname = "/studio/auditoria";
    montajes = 0;
    vista.rerender(<CoachStudioLayout><Seccion nombre="auditoria" /></CoachStudioLayout>);

    // La sección se montó de cero (key nuevo) y en ese primer render ya tiene los datos del proveedor.
    expect(montajes).toBe(1);
    // Con el proveedor remontado, este primer render saldría "sin datos" y pediría `sync_studio` otra vez.
    expect(vista.queryByTestId("seccion-auditoria")?.textContent).toBe("con datos");
    expect(mocks.rpcs.filter((r) => r === "sync_studio")).toHaveLength(1);
    vista.unmount();
  });
});
