import * as React from "react";
import { describe, expect, it } from "vitest";
import { act } from "react";
import * as servicio from "@/services/organizacion-service";
import type { ClienteOrg } from "@/services/organizacion-service";
import { NuevaOrgPlataformaDialog } from "@/components/coach/plataforma/organizaciones-plataforma";
import { fireEvent, render } from "@/test-utils/no-demo-literals";

// GOZS-1905: el candado de segunda organización (trigger con 42501) no es «No tenés permiso».

const CANDADO = { code: "42501", message: "Todavía no se puede crear una segunda organización (ADR-008 §2.4.4)" };
const SIN_PERMISO = { code: "42501", message: "Solo el superadmin crea organizaciones" };

const cliente = (error: { code: string; message: string }): ClienteOrg => ({
  rpc: () => Promise.resolve({ data: null, error }),
  from: () => ({}),
});

async function crearCon(error: { code: string; message: string }) {
  const v = render(
    <NuevaOrgPlataformaDialog
      open
      onOpenChange={() => {}}
      onCrear={(nombre, slug) => servicio.crearOrganizacionConSlug(nombre, slug, cliente(error))}
    />,
  );
  fireEvent.change(v.getByTestId("plataforma-nueva-nombre"), { target: { value: "Ajedrez test" } });
  await act(async () => {
    fireEvent.click(v.getByTestId("plataforma-nueva-crear"));
  });
  return v;
}

describe("GOZS-1905 · mensaje claro ante el candado de segunda organización (Gherkin 4)", () => {
  it("con permitir_varias_organizaciones en false la UI dice que no está habilitado, no «No tenés permiso»", async () => {
    const v = await crearCon(CANDADO);
    const dialogo = v.getByTestId("plataforma-nueva-dialog");
    expect(dialogo.textContent).toContain("La creación de más organizaciones todavía no está habilitada en la plataforma.");
    expect(dialogo.textContent).not.toContain("No tenés permiso");
  });

  it("un 42501 que sí es falta de permiso sigue diciendo «No tenés permiso»", async () => {
    const v = await crearCon(SIN_PERMISO);
    expect(v.getByTestId("plataforma-nueva-dialog").textContent).toContain("No tenés permiso para esta acción.");
  });

  it("el servicio distingue los dos casos por código", async () => {
    const r1 = await servicio.crearOrganizacion("Ajedrez test", cliente(CANDADO));
    const r2 = await servicio.crearOrganizacion("Ajedrez test", cliente(SIN_PERMISO));
    expect(r1.ok ? null : r1.error.codigo).toBe("no_habilitado");
    expect(r2.ok ? null : r2.error.codigo).toBe("sin_permiso");
  });
});
