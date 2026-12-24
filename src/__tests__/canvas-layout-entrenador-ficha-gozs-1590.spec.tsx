import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1590: la disposición del canvas de la ficha persiste por entrenador en la DB.
// La DB se simula en memoria con una fila por entrenador (el aislamiento real por RLS lo prueba
// canvas-layout-entrenador-rls-gozs-1590.spec.ts contra Postgres).

const db = vi.hoisted(() => ({
  filas: new Map<string, unknown>(),
  uid: null as string | null,
  caida: false,
  upserts: 0,
  lecturas: 0,
}));

vi.mock("@/lib/session-scope", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/session-scope")>()),
  resolverUsuarioSesionLocal: vi.fn(async () => db.uid),
}));

vi.mock("@/lib/supabase/perezoso", async (importOriginal) => {
  const tabla = {
    select: () => ({
      eq: (_col: string, uid: string) => ({
        maybeSingle: async () =>
          ++db.lecturas && db.caida
            ? { data: null, error: { message: "Failed to fetch" } }
            : { data: db.filas.has(uid) ? { layout: db.filas.get(uid) } : null, error: null },
      }),
    }),
    upsert: async (fila: { entrenador_id: string; layout: unknown }) => {
      if (db.caida) return { error: { message: "Failed to fetch" } };
      db.upserts += 1;
      db.filas.set(fila.entrenador_id, JSON.parse(JSON.stringify(fila.layout)));
      return { error: null };
    },
  };
  return {
    ...(await importOriginal<typeof import("@/lib/supabase/perezoso")>()),
    obtenerSupabase: vi.fn(async () => ({ from: (t: string) => (t === "canvas_layout_entrenador" ? tabla : null) })),
  };
});

import { fireEvent, render, within, type RenderResult } from "@/test-utils/no-demo-literals";
import { StudentDetail, type StudentDetailProps } from "@/components/coach/student-detail";
import type { Perfil } from "@/types/database.types";

const COACH_A = "coach-a-1590";
const COACH_B = "coach-b-1590";
// Caché local previa de la ficha (`gozster_canvas_layout_v2_<id de quien mira | "default" sin sesión>`).
const CLAVE_CACHE = "gozster_canvas_layout_v2_default";

const alumno: Perfil = {
  id: "alumno-1590",
  nombre_completo: "Alumno Canvas",
  email: "alumno.canvas@gozster.local",
  telefono: null,
  estado_membresia: "ACTIVA",
  created_at: "2026-07-01T10:00:00Z",
  updated_at: "2026-07-01T10:00:00Z",
  profesor_asignado_id: COACH_A,
  rol: "ALUMNO",
  fecha_baja: null,
};

const props: StudentDetailProps = {
  alumno,
  activeTab: "rutina_actual",
  onTabChange: vi.fn(),
  onBack: vi.fn(),
  rutinaActiva: null,
  historialPlanes: [],
  dias: [],
  ejerciciosEnRutina: [],
  ejerciciosCatalogo: [],
  onOpenHistoricalLoads: vi.fn(),
  onClonarUltimaRutina: vi.fn().mockResolvedValue(null),
  isOffline: false,
  onOpenChat: vi.fn(),
};

const layout = (left: string[], right: string[]) => ({
  version: 2,
  leftColumn: left,
  rightColumn: right,
  collapsed: {},
  visible: {},
  feedRail: false,
});

let storage: Record<string, string>;
const localStorageFalso = {
  getItem: (k: string) => (k in storage ? storage[k]! : null),
  setItem: (k: string, v: string) => {
    storage[k] = String(v);
  },
  removeItem: (k: string) => {
    delete storage[k];
  },
};

/** Orden de las islas en una columna, tal como se ven. */
function ordenColumna(r: RenderResult, columna: "left" | "right"): string[] {
  const html = r.getByTestId(`canvas-column-${columna}`).outerHTML;
  const ids = ["isla-routine-workbench", "isla-metricas-1rm", "isla-salud-anamnesis", "isla-activity-feed", "isla-administrativa"];
  return ids
    .map((id) => ({ id, pos: html.indexOf(`data-testid="${id}"`) }))
    .filter((x) => x.pos >= 0)
    .sort((a, b) => a.pos - b.pos)
    .map((x) => x.id);
}

const abrirFicha = () => render(<StudentDetail {...props} />);

describe("GOZS-1590 · Ficha del alumno: el canvas persiste por entrenador en la DB", () => {
  beforeEach(() => {
    db.filas.clear();
    db.uid = COACH_A;
    db.caida = false;
    db.upserts = 0;
    db.lecturas = 0;
    storage = {};
    vi.stubGlobal("localStorage", localStorageFalso);
    vi.stubGlobal("window", { localStorage: localStorageFalso });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("GIVEN un entrenador que reordena el canvas WHEN recarga desde otra PC (sin caché local) THEN ve la misma disposición", async () => {
    vi.useFakeTimers();
    const ficha = abrirFicha();
    await vi.advanceTimersByTimeAsync(0);
    expect(ordenColumna(ficha, "left")).toEqual(["isla-routine-workbench", "isla-metricas-1rm"]);

    fireEvent.click(ficha.getByRole("button", { name: "Personalizar el orden de los paneles" }));
    const isla1rm = within(ficha.getByTestId("isla-metricas-1rm"));
    fireEvent.keyDown(isla1rm.getByRole("button", { name: /^Arrastrar panel/ }), { key: "ArrowUp" });
    expect(ordenColumna(ficha, "left")).toEqual(["isla-metricas-1rm", "isla-routine-workbench"]);

    // Debounce: se guarda una vez, después de la pausa.
    expect(db.filas.has(COACH_A)).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(db.upserts).toBe(1);
    ficha.unmount();
    vi.useRealTimers();

    storage = {}; // otra PC: sin caché local
    const otraPc = abrirFicha();
    await vi.waitFor(() =>
      expect(ordenColumna(otraPc, "left")).toEqual(["isla-metricas-1rm", "isla-routine-workbench"])
    );
  });

  it("GIVEN dos entrenadores con su propio canvas WHEN cada uno abre la ficha del mismo alumno THEN ve el suyo, sin pisarse", async () => {
    db.filas.set(COACH_A, layout(["metricas_1rm", "routine_workbench"], ["salud_anamnesis", "activity_feed", "administracion"]));
    db.filas.set(COACH_B, layout(["routine_workbench"], ["metricas_1rm", "salud_anamnesis", "activity_feed", "administracion"]));

    db.uid = COACH_B;
    const fichaB = abrirFicha();
    await vi.waitFor(() => expect(ordenColumna(fichaB, "left")).toEqual(["isla-routine-workbench"]));
    expect(ordenColumna(fichaB, "right")[0]).toBe("isla-metricas-1rm");
    fichaB.unmount();

    // Misma PC (misma caché local de la ficha): igual gana la fila de A en la DB.
    db.uid = COACH_A;
    const fichaA = abrirFicha();
    await vi.waitFor(() =>
      expect(ordenColumna(fichaA, "left")).toEqual(["isla-metricas-1rm", "isla-routine-workbench"])
    );
    expect(db.upserts).toBe(0);
  });

  it("GIVEN un canvas guardado solo en localStorage WHEN la DB no tiene fila THEN se sube esa disposición para no perderla", async () => {
    const cache = layout(["metricas_1rm"], ["routine_workbench", "salud_anamnesis", "activity_feed", "administracion"]);
    storage[CLAVE_CACHE] = JSON.stringify(cache);

    const ficha = abrirFicha();
    await vi.waitFor(() => expect(db.filas.get(COACH_A)).toMatchObject({ leftColumn: ["metricas_1rm"] }));
    expect(ordenColumna(ficha, "left")).toEqual(["isla-metricas-1rm"]);
  });

  it("GIVEN la DB inaccesible (sin red) WHEN se abre la ficha THEN queda la caché local y no se escribe nada", async () => {
    db.caida = true;
    storage[CLAVE_CACHE] = JSON.stringify(
      layout(["metricas_1rm", "routine_workbench"], ["salud_anamnesis", "activity_feed", "administracion"])
    );
    const ficha = abrirFicha();
    await vi.waitFor(() => expect(db.lecturas).toBe(1));
    await Promise.resolve();
    expect(ordenColumna(ficha, "left")).toEqual(["isla-metricas-1rm", "isla-routine-workbench"]);
    expect(db.filas.size).toBe(0);
  });

  it("GIVEN la caché de otra persona en el mismo navegador WHEN abro la ficha THEN no veo su orden ni se guarda en mi cuenta", async () => {
    const ajeno = JSON.stringify(layout(["metricas_1rm", "routine_workbench"], ["salud_anamnesis", "activity_feed", "administracion"]));
    storage = { [CLAVE_CACHE]: ajeno, [`gozster_canvas_layout_v2_${COACH_A}`]: ajeno };
    db.uid = COACH_B;
    const ficha = render(<StudentDetail {...props} currentUserId={COACH_B} currentUserRole="ADMIN" />);
    await vi.waitFor(() => expect(db.lecturas).toBe(1));
    await new Promise((listo) => setTimeout(listo, 0));
    expect(ordenColumna(ficha, "left")).toEqual(["isla-routine-workbench", "isla-metricas-1rm"]);
    expect(db.upserts).toBe(0);
  });
});
