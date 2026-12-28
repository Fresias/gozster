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

import { ClassAgenda } from "@/components/coach/class-agenda";
import { ProveedorVidrio, StudioButton, VidrioAlAbrir, precargarVidrio } from "@/components/coach/glass";
import { useClasesStore } from "@/store/use-clases-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

/**
 * Vidrio de Studio (Liquid Glass) · Agenda.
 *
 * Con el vidrio prendido la Agenda cambia de comportamiento (el detalle se abre solo al elegir una
 * clase, la semana no lleva el lápiz flotante, los botones de los diálogos son de vidrio desde que se abren). Con el vidrio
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

  /** El tramo de un diálogo, desde su `data-testid` hasta el botón que lo envía. */
  const dialogo = (html: string, id: string, envio: string) => {
    const desde = html.indexOf(`data-testid="${id}"`);
    const hasta = html.indexOf(`data-testid="${envio}"`, desde);
    expect(desde).toBeGreaterThan(-1);
    expect(hasta).toBeGreaterThan(desde);
    return html.slice(desde, html.indexOf("</button>", hasta));
  };

  it("con un diálogo abierto, el formulario es plano y sus botones son de vidrio", () => {
    const clase = useClasesStore.getState().clases[0]!;
    const editar = dialogo(
      agenda(true, { initialClaseId: clase.id, initialEditDialogOpen: true }),
      "edit-class-dialog",
      "edit-class-submit",
    );
    expect(editar).toMatch(/<select[^>]*data-testid="edit-class-activity"/);
    expect(editar).toMatch(/<select[^>]*data-testid="edit-class-duration"/);
    expect(editar).toMatch(/<input[^>]*data-testid="edit-class-date"/);
    expect(editar).toMatch(/<input[^>]*data-testid="edit-class-time"/);
    expect(editar).not.toContain("s-vidrio-campo");
    expect(editar).not.toContain("s-vidrio-selector");
    expect(editar.match(/s-vidrio-boton/g)).toHaveLength(2);
  });

  it("un diálogo que nunca se abrió no monta vidrio: ni sus botones", () => {
    const crear = dialogo(agenda(true), "create-class-dialog", "create-class-submit");
    expect(crear).toMatch(/<select[^>]*id="crear-actividad"/);
    expect(crear).toMatch(/<input[^>]*id="crear-fecha"/);
    expect(crear).not.toContain("data-glass-host");
    expect(crear).not.toContain("s-vidrio");
  });

  it("VidrioAlAbrir: de vidrio desde que se abre; con el vidrio apagado, nunca", () => {
    const boton = (vidrio: boolean, abierto: boolean) =>
      renderToStaticMarkup(
        <ProveedorVidrio activo={vidrio}>
          <VidrioAlAbrir abierto={abierto}>
            <StudioButton data-testid="boton-de-prueba">Guardar</StudioButton>
          </VidrioAlAbrir>
        </ProveedorVidrio>,
      );
    expect(boton(true, false)).not.toContain("s-vidrio");
    expect(boton(true, true)).toContain("s-vidrio-boton");
    expect(boton(true, true)).toContain('data-testid="boton-de-prueba"');
    expect(boton(false, true)).not.toContain("s-vidrio");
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
