import { seedClasesStore } from "@/__tests__/fixtures/store-seeders";
import * as React from "react";
import * as fs from "node:fs";
import * as path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/store/use-clases-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-clases-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function" ? sel(mod.useClasesStore.getState()) : mod.useClasesStore.getState(),
    mod.useClasesStore,
  );
  return { ...mod, useClasesStore: hook };
});

vi.mock("@/store/use-offline-queue", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-offline-queue")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function"
        ? sel(mod.useOfflineQueueStore.getState())
        : mod.useOfflineQueueStore.getState(),
    mod.useOfflineQueueStore,
  );
  return { ...mod, useOfflineQueueStore: hook };
});

vi.mock("@/store/use-coach-studio", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-coach-studio")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function"
        ? sel(mod.useCoachStudioStore.getState())
        : mod.useCoachStudioStore.getState(),
    mod.useCoachStudioStore,
  );
  return { ...mod, useCoachStudioStore: hook };
});

import { ClassAgenda, VidrioAlAbrir } from "@/components/coach/class-agenda";
import { ProveedorVidrio, StudioSelect, precargarVidrio } from "@/components/coach/glass";
import { useClasesStore } from "@/store/use-clases-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

/**
 * Vidrio de Studio (Liquid Glass) · Agenda.
 *
 * Con el vidrio prendido la Agenda cambia de comportamiento (el detalle se abre solo al elegir una
 * clase, la semana no lleva el lápiz flotante, los diálogos usan campos de vidrio desde que se abren). Con el vidrio
 * apagado queda como estaba: estas pruebas fijan las dos mitades.
 */
const FECHA = new Date("2026-11-20T12:00:00-03:00");
const agenda = (activo: boolean, props: React.ComponentProps<typeof ClassAgenda> = {}) =>
  renderToStaticMarkup(
    <ProveedorVidrio activo={activo}>
      <ClassAgenda testAhora={FECHA} {...props} />
    </ProveedorVidrio>,
  );

beforeAll(async () => {
  await precargarVidrio();
});

beforeEach(() => {
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  seedClasesStore(FECHA);
});

describe("Agenda con el vidrio apagado: como estaba", () => {
  it("muestra el detalle de una clase sin que nadie la elija y el lápiz en cada tarjeta de la semana", () => {
    const html = agenda(false);
    expect(html).toContain('data-testid="class-detail"');
    expect(html).toContain('data-testid="edit-class-grid-btn"');
    expect(html).not.toContain('data-testid="class-detail-close-btn"');
    expect(html).not.toContain('data-testid="agenda-leyenda-actividades"');
  });

  it("los diálogos usan el <select> y el <input> de siempre", () => {
    const html = agenda(false);
    expect(html).toMatch(/<select[^>]*id="crear-actividad"/);
    expect(html).toMatch(/<input[^>]*id="crear-fecha"/);
    expect(html).toMatch(/<select[^>]*id="edit-duracion"/);
  });
});

describe("Agenda con el vidrio prendido", () => {
  it("sin clase elegida no hay panel de detalle; la grilla y la referencia de colores sí", () => {
    const html = agenda(true);
    expect(html).toContain('data-testid="class-block-card"');
    expect(html).not.toContain('data-testid="class-detail"');
    expect(html).toContain('data-testid="agenda-leyenda-actividades"');
  });

  it("con una clase elegida aparece el panel, con su botón para cerrarlo", () => {
    const clase = useClasesStore.getState().clases[0]!;
    const html = agenda(true, { initialClaseId: clase.id });
    expect(html).toContain('data-testid="class-detail"');
    expect(html).toContain('data-testid="class-detail-close-btn"');
    expect(html).toContain('aria-label="Cerrar el detalle de la clase"');
  });

  it("la semana no lleva el lápiz flotante: «Editar clase» está en el panel", () => {
    const clase = useClasesStore.getState().clases[0]!;
    const html = agenda(true, { initialClaseId: clase.id });
    expect(html).not.toContain('data-testid="edit-class-grid-btn"');
    expect(html).toContain('data-testid="edit-class-dialog-btn"');
  });

  it("con un diálogo abierto, sus campos son de vidrio y conservan su data-testid", () => {
    const clase = useClasesStore.getState().clases[0]!;
    const html = agenda(true, { initialClaseId: clase.id, initialEditDialogOpen: true });
    expect(html).not.toMatch(/<select[^>]*id="edit-duracion"/);
    for (const id of ["edit-class-activity", "edit-class-date", "edit-class-time", "edit-class-duration"]) {
      expect(html, id).toContain(`data-testid="${id}"`);
    }
  });

  it("un diálogo que nunca se abrió no monta vidrio: dibuja el control de siempre, oculto", () => {
    const html = agenda(true);
    expect(html).toMatch(/<select[^>]*id="crear-actividad"/);
    expect(html).toMatch(/<input[^>]*id="crear-fecha"/);
    expect(html).toMatch(/<select[^>]*id="edit-duracion"/);
  });

  it("VidrioAlAbrir: de vidrio desde que se abre; con el vidrio apagado, nunca", () => {
    const campo = (vidrio: boolean, abierto: boolean) =>
      renderToStaticMarkup(
        <ProveedorVidrio activo={vidrio}>
          <VidrioAlAbrir abierto={abierto}>
            <StudioSelect
              aria-label="Actividad"
              value="FUNCIONAL"
              onValueChange={() => {}}
              options={[{ value: "FUNCIONAL", label: "Funcional" }]}
              data-testid="campo-de-prueba"
            >
              <select id="control-de-siempre" />
            </StudioSelect>
          </VidrioAlAbrir>
        </ProveedorVidrio>,
      );
    expect(campo(true, false)).toContain('id="control-de-siempre"');
    expect(campo(true, true)).not.toContain('id="control-de-siempre"');
    expect(campo(true, true)).toContain('data-testid="campo-de-prueba"');
    expect(campo(false, true)).toContain('id="control-de-siempre"');
  });
});

describe("Hoja 14: los estilos de la Agenda de vidrio no tocan la Agenda de siempre", () => {
  const hoja = fs.readFileSync(
    path.join(process.cwd(), "src/app/(coach)/studio/v3/14-vidrio.css"),
    "utf8",
  );

  it("toda regla sobre .s-agenda-bloque, .s-agenda__* o .s-mes va bajo [data-glass=\"on\"]", () => {
    const selectores = hoja
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .split("}")
      .map((regla) => regla.split("{")[0] ?? "")
      .flatMap((cabeza) => cabeza.split(","))
      .map((s) => s.trim())
      .filter((s) => /\.s-agenda-bloque|\.s-agenda__|\.s-mes\b|\.s-mes__/.test(s));
    expect(selectores.length).toBeGreaterThan(10);
    for (const s of selectores) expect(s, s).toContain('[data-glass="on"]');
  });
});
