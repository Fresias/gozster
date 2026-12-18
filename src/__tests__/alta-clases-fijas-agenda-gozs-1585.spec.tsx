import * as React from "react";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Specs SSR (React 19): los hooks de Zustand leen `getState()` (AGENTS.md).
vi.mock("@/store/use-cobros-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/store/use-cobros-store")>();
  const real = actual.useCobrosStore;
  const hook = Object.assign(
    (selector?: (s: ReturnType<typeof real.getState>) => unknown) =>
      selector ? selector(real.getState()) : real.getState(),
    real,
  );
  return { ...actual, useCobrosStore: hook };
});

const agenda = vi.hoisted(() => ({ filas: [] as unknown[], falla: false }));
vi.mock("@/services/clases-fijas-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/clases-fijas-service")>();
  return {
    ...actual,
    listarHorariosActivos: vi.fn(async () => {
      if (agenda.falla) throw new Error("No pudimos cargar los horarios.");
      return agenda.filas;
    }),
  };
});

import { InviteStudentModal, horariosDesdeAgenda } from "@/components/coach/invite-student-modal";
import { listarHorariosActivos } from "@/services/clases-fijas-service";
import { useCobrosStore } from "@/store/use-cobros-store";
import { fireEvent, render, type RenderResult } from "@/test-utils/no-demo-literals";

/**
 * GOZS-1585: las clases fijas del alta salen de las clases semanales activas de la agenda
 * (`clases_horario`, cargadas con «Repetición: Semanalmente»), con tope = frecuencia semanal.
 */

// Filas como las devuelve PostgREST: UUID y `time` con segundos.
const FUNC_LUN_18 = { id: "0f9a1585-0000-4000-8000-000000000001", actividad: "FUNCIONAL", dia_semana: 1, hora_inicio: "18:00:00" };
const FUNC_MIE_18 = { id: "0f9a1585-0000-4000-8000-000000000002", actividad: "FUNCIONAL", dia_semana: 3, hora_inicio: "18:00:00" };
const FUNC_VIE_07 = { id: "0f9a1585-0000-4000-8000-000000000003", actividad: "FUNCIONAL", dia_semana: 5, hora_inicio: "07:30:00" };
const BOX_MAR_20 = { id: "0f9a1585-0000-4000-8000-000000000004", actividad: "BOXEO", dia_semana: 2, hora_inicio: "20:00:00" };

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

async function abrirAlta(): Promise<RenderResult> {
  const r = render(<InviteStudentModal isOpen onClose={vi.fn()} onInvited={vi.fn(async () => {})} />);
  await flush();
  return r;
}

const tarjeta = (r: RenderResult, id: string) => r.queryByTestId(`alta-clase-fija-${id}`) as HTMLInputElement | null;
const marcada = (r: RenderResult, id: string) => Boolean(tarjeta(r, id)?.checked);
// El renderer de prueba dispara `onChange` (no `onClick`) en los checkbox; respeta `disabled` solo en click.
const tocar = (r: RenderResult, id: string) => {
  const el = tarjeta(r, id)!;
  if (el.disabled) return;
  fireEvent.change(el, { target: { value: "on", checked: !el.checked } });
};

describe("GOZS-1585 · Alta: clases fijas desde las clases semanales de la agenda", () => {
  beforeEach(() => {
    useCobrosStore.setState({ planes: [], isLiveMode: true });
    agenda.filas = [FUNC_LUN_18, FUNC_MIE_18, FUNC_VIE_07, BOX_MAR_20];
    agenda.falla = false;
    vi.mocked(listarHorariosActivos).mockClear();
  });

  it("GIVEN clases semanales activas de Funcional WHEN marco Funcional THEN se listan solo esos horarios reales", async () => {
    const r = await abrirAlta();
    expect(listarHorariosActivos).toHaveBeenCalledTimes(1);

    expect(r.getByText("Clases Fijas Semanales")).toBeTruthy();
    for (const h of [FUNC_LUN_18, FUNC_MIE_18, FUNC_VIE_07]) expect(tarjeta(r, h.id)).not.toBeNull();
    // Boxeo no está marcado: su clase semanal no se ofrece.
    expect(tarjeta(r, BOX_MAR_20.id)).toBeNull();
    // Nada de los horarios inventados de antes.
    expect(r.queryByTestId("alta-clase-fija-horario-func-mar-17")).toBeNull();

    const textoSeccion = r.container.textContent ?? "";
    expect(textoSeccion).toContain("Lunes 18:00 hs");
    expect(textoSeccion).toContain("Viernes 07:30 hs");
    expect(textoSeccion).not.toContain("Martes 17:00");
  });

  it("GIVEN una actividad sin clases semanales activas WHEN se marca THEN la sección no aparece", async () => {
    agenda.filas = [BOX_MAR_20];
    const r = await abrirAlta();
    // Funcional (marcada por defecto) no tiene clases semanales: no hay sección ni paso en el índice.
    expect(r.queryByText("Clases Fijas Semanales")).toBeNull();

    // Al marcar Boxeo, que sí tiene, aparece solo su horario.
    fireEvent.change(r.getByTestId("alta-actividad-BOXEO"), { target: { value: "on", checked: true } });
    expect(tarjeta(r, BOX_MAR_20.id)).not.toBeNull();
  });

  it("GIVEN una agenda sin clases semanales (o que falla al leerse) THEN la sección no aparece y el alta sigue", async () => {
    agenda.filas = [];
    let r = await abrirAlta();
    expect(r.queryByText("Clases Fijas Semanales")).toBeNull();
    r.unmount();

    agenda.falla = true;
    r = await abrirAlta();
    expect(r.queryByText("Clases Fijas Semanales")).toBeNull();
    expect(r.getByTestId("invite-student-submit")).toBeTruthy();
  });

  it("GIVEN Funcional 2x WHEN intento marcar una tercera clase fija THEN la UI no lo permite", async () => {
    const r = await abrirAlta();
    fireEvent.click(r.getByTestId("alta-frecuencia-veces-FUNCIONAL-2"));

    tocar(r, FUNC_LUN_18.id);
    tocar(r, FUNC_MIE_18.id);
    expect(marcada(r, FUNC_LUN_18.id)).toBe(true);
    expect(marcada(r, FUNC_MIE_18.id)).toBe(true);

    // La tercera queda deshabilitada y, aunque llegue el cambio, no se marca.
    expect(tarjeta(r, FUNC_VIE_07.id)!.disabled).toBe(true);
    fireEvent.change(tarjeta(r, FUNC_VIE_07.id)!, { target: { value: "on", checked: true } });
    expect(marcada(r, FUNC_VIE_07.id)).toBe(false);
    expect(r.getByTestId("alta-clases-fijas-tope-FUNCIONAL").textContent).toContain("hasta 2");

    // Desmarcar una libera el cupo.
    tocar(r, FUNC_MIE_18.id);
    expect(tarjeta(r, FUNC_VIE_07.id)!.disabled).toBe(false);
    tocar(r, FUNC_VIE_07.id);
    expect(marcada(r, FUNC_VIE_07.id)).toBe(true);
  });

  it("GIVEN 3 clases elegidas en 3x WHEN bajo a 1x THEN quedan solo hasta el nuevo tope", async () => {
    const r = await abrirAlta();
    fireEvent.click(r.getByTestId("alta-frecuencia-veces-FUNCIONAL-3"));
    for (const h of [FUNC_LUN_18, FUNC_MIE_18, FUNC_VIE_07]) tocar(r, h.id);
    expect([FUNC_LUN_18, FUNC_MIE_18, FUNC_VIE_07].every((h) => marcada(r, h.id))).toBe(true);

    fireEvent.click(r.getByTestId("alta-frecuencia-veces-FUNCIONAL-1"));
    expect(marcada(r, FUNC_LUN_18.id)).toBe(true);
    expect(marcada(r, FUNC_MIE_18.id)).toBe(false);
    expect(marcada(r, FUNC_VIE_07.id)).toBe(false);
  });

  it("GIVEN pase libre WHEN marco clases fijas THEN no hay tope", async () => {
    const r = await abrirAlta();
    fireEvent.click(r.getByTestId("alta-frecuencia-veces-FUNCIONAL-1"));
    fireEvent.click(r.getByTestId("alta-frecuencia-paselibre-FUNCIONAL"));
    for (const h of [FUNC_LUN_18, FUNC_MIE_18, FUNC_VIE_07]) tocar(r, h.id);
    expect([FUNC_LUN_18, FUNC_MIE_18, FUNC_VIE_07].every((h) => marcada(r, h.id))).toBe(true);
    expect(r.queryByTestId("alta-clases-fijas-tope-FUNCIONAL")).toBeNull();
  });

  it("horariosDesdeAgenda: día 1..7 = lunes..domingo, hora sin segundos, descarta filas inválidas", () => {
    expect(
      horariosDesdeAgenda([
        { id: "a", actividad: "FUNCIONAL", dia_semana: 7, hora_inicio: "10:15:00" },
        { id: "b", actividad: "YOGA", dia_semana: 1, hora_inicio: "10:00:00" },
        { id: "c", actividad: "BOXEO", dia_semana: 0, hora_inicio: "10:00:00" },
      ]),
    ).toEqual([{ id: "a", actividad: "FUNCIONAL", dia_semana: 7, dia_nombre: "Domingo", hora_inicio: "10:15" }]);
  });

  it("GIVEN el código de producción WHEN se busca HORARIOS_PREDETERMINADOS THEN no se usa como default", () => {
    const src = path.resolve(__dirname, "../..", "src");
    const archivos = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) return e.name === "__tests__" ? [] : archivos(p);
        return /\.(ts|tsx)$/.test(e.name) && !/\.spec\.tsx?$/.test(e.name) ? [p] : [];
      });
    const conConstante = archivos(src).filter((f) => fs.readFileSync(f, "utf-8").includes("HORARIOS_PREDETERMINADOS"));
    expect(conConstante).toEqual([]);
  });
});
