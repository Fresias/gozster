/**
 * GOZS-939 · Athlete App: preview por long-press (video + notas), video junto a "Serie X de Y"
 * y por ejercicio en SS, limpieza de anillos en la rutina y alineación de números en SS.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "u-1" } } }) },
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
  }),
  SUPABASE_URL: "http://localhost",
  SUPABASE_ANON_KEY: "x",
}));

vi.mock("@/store/use-athlete-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-athlete-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) => (sel ? sel(mod.useAthleteStore.getState()) : mod.useAthleteStore.getState()),
    mod.useAthleteStore,
  );
  return { ...mod, useAthleteStore: hook };
});

vi.mock("@/store/use-offline-queue", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-offline-queue")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) => (sel ? sel(mod.useOfflineQueueStore.getState()) : mod.useOfflineQueueStore.getState()),
    mod.useOfflineQueueStore,
  );
  return { ...mod, useOfflineQueueStore: hook };
});

vi.mock("@/store/use-chat-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-chat-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) => (sel ? sel(mod.useChatStore.getState()) : mod.useChatStore.getState()),
    mod.useChatStore,
  );
  return { ...mod, useChatStore: hook };
});

import { EjercicioActivo } from "@/components/athlete/ejercicio-activo";
import { RutinaDelDia } from "@/components/athlete/rutina-del-dia";
import {
  ExercisePreviewCard,
  LONG_PRESS_MS,
  crearControlLongPress,
} from "@/components/athlete/exercise-preview-card";
import {
  useAthleteStore,
  type LiveWorkoutExercise,
  type LiveWorkoutSession,
  type LiveWorkoutSet,
} from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

const set = (n: number, completada = false): LiveWorkoutSet => ({
  numero_serie: n,
  peso_kg: 20,
  reps_hechas: 10,
  rpe_real: null,
  completada,
  estimated1RM: 0,
});

const ejercicio = (over: Partial<LiveWorkoutExercise>): LiveWorkoutExercise => ({
  id: "ej-x",
  ejercicio_id: "cat-x",
  nombre: "Ejercicio",
  musculos_principales: ["Espalda"],
  descanso_segundos: 90,
  rpe_objetivo: 8,
  repeticiones_objetivo: "10-12",
  series: [set(1), set(2)],
  ...over,
});

const ss = (id: string, video: string | null) =>
  ejercicio({
    id,
    ejercicio_id: `cat-${id}`,
    nombre: `Ejercicio ${id}`,
    es_superserie: true,
    grupo_superserie: 1,
    url_video: video,
    series: [set(1), set(2), set(3)],
  });

const sesion = (ejercicios: LiveWorkoutExercise[]): LiveWorkoutSession => ({
  id: "11111111-1111-4111-8111-111111111111",
  nombre_rutina: "DÍA 1",
  fecha: "2026-11-28",
  studentId: "22222222-2222-4222-8222-222222222222",
  studentName: "Alumno",
  dia_id: "33333333-3333-4333-8333-333333333333",
  molestias: [],
  ejercicios,
});

function render(el: React.ReactElement, ejercicios: LiveWorkoutExercise[], abiertoId: string | null) {
  useAthleteStore.setState({
    onboardingCompletado: true,
    diaActivoId: "33333333-3333-4333-8333-333333333333",
    ejercicioAbiertoId: abiertoId,
    sessionStartedAt: Date.now() - 60_000,
    nivelVistaAlumno: "SIMPLE",
    vistaRecomendadaCoach: "SIMPLE",
    vistaElegidaPorAlumno: null,
    toastSesion: null,
    ultimaVez: {},
    currentSession: sesion(ejercicios),
  });
  return renderToStaticMarkup(el);
}

const rutinaSrc = fs.readFileSync(path.resolve(__dirname, "../components/athlete/rutina-del-dia.tsx"), "utf-8");
const css = fs.readFileSync(path.resolve(__dirname, "../app/(athlete)/athlete/athlete-v7.css"), "utf-8");

beforeEach(() => {
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
});

describe("GOZS-939 · 1) long-press en la fila de la rutina", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("GIVEN tap corto THEN no dispara la preview y el click abre el ejercicio", () => {
    const onLong = vi.fn();
    const lp = crearControlLongPress(onLong);
    lp.down(100, 100);
    vi.advanceTimersByTime(150);
    lp.up();
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(onLong).not.toHaveBeenCalled();
    expect(lp.consumirClick()).toBe(false);
  });

  it("GIVEN mantener ~400 ms sin moverse THEN abre la preview y suprime el click del soltar", () => {
    const onLong = vi.fn();
    const lp = crearControlLongPress(onLong);
    lp.down(100, 100);
    lp.move(104, 103); // temblor del dedo, < 10 px
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(onLong).toHaveBeenCalledTimes(1);
    expect(lp.bloquearMenu()).toBe(true);
    lp.up();
    expect(lp.consumirClick()).toBe(true);
    expect(lp.consumirClick()).toBe(false);
  });

  it("GIVEN desplazamiento > 10 px (scroll) THEN cancela y no abre la preview", () => {
    const onLong = vi.fn();
    const lp = crearControlLongPress(onLong);
    lp.down(100, 100);
    lp.move(100, 115);
    vi.advanceTimersByTime(LONG_PRESS_MS * 2);
    expect(onLong).not.toHaveBeenCalled();
    expect(lp.consumirClick()).toBe(false);
  });

  it("GIVEN el dedo se suelta fuera de la fila tras el long-press THEN la supresión se libera sola", () => {
    const lp = crearControlLongPress(() => {});
    lp.down(0, 0);
    vi.advanceTimersByTime(LONG_PRESS_MS);
    lp.up();
    vi.advanceTimersByTime(400);
    expect(lp.consumirClick()).toBe(false);
  });

  it("la fila cablea pointer events, guarda el click y bloquea el menú contextual", () => {
    expect(rutinaSrc).toContain("if (longPress.consumirClick()) return;");
    expect(rutinaSrc).toContain("openExercise(ej.id);");
    for (const h of ["onPointerDown", "onPointerMove", "onPointerUp", "onPointerCancel", "onContextMenu"]) {
      expect(rutinaSrc).toContain(h);
    }
    expect(rutinaSrc).toContain("React.useEffect(() => () => longPress.cancel(), [longPress]);");
    expect(rutinaSrc).toContain("<ExercisePreviewCard");
  });
});

describe("GOZS-939 · 1) card de preview", () => {
  it("con video y notas: dialog modal accesible con iframe YouTube e indicaciones", () => {
    const html = renderToStaticMarkup(
      <ExercisePreviewCard
        exercise={ejercicio({
          nombre: "Curl de muñeca inverso",
          musculos_principales: ["Antebrazo"],
          url_video: "https://youtu.be/dQw4w9WgXcQ",
          notas: "Codos apoyados.\nPuntos clave:\n- Subí lento.",
        })}
        onClose={() => {}}
      />,
    );
    expect(html).toContain('data-testid="exercise-preview-card"');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('data-testid="exercise-preview-backdrop"');
    expect(html).toContain('data-testid="close-exercise-preview-btn"');
    expect(html).toContain("Curl de muñeca inverso");
    expect(html).toContain("Antebrazo");
    expect(html).toContain('data-testid="exercise-preview-video"');
    expect(html).toContain("youtube-nocookie.com/embed/dQw4w9WgXcQ");
    expect(html).toContain("Codos apoyados.");
    expect(html).toContain("Puntos clave");
  });

  it("sin video ni notas: avisos discretos, sin iframe", () => {
    const html = renderToStaticMarkup(
      <ExercisePreviewCard exercise={ejercicio({ url_video: "  ", notas: null, comentario: null })} onClose={() => {}} />,
    );
    expect(html).toContain('data-testid="exercise-preview-no-video"');
    expect(html).toContain('data-testid="exercise-preview-no-notes"');
    expect(html).not.toContain("<iframe");
  });

  it("solo comentario de biblioteca: lo muestra como indicación", () => {
    const html = renderToStaticMarkup(
      <ExercisePreviewCard exercise={ejercicio({ notas: null, comentario: "Espalda neutra." })} onClose={() => {}} />,
    );
    expect(html).toContain('data-testid="exercise-preview-notes"');
    expect(html).toContain("Espalda neutra.");
  });

  it("exercise null no renderiza nada (cerrada)", () => {
    expect(renderToStaticMarkup(<ExercisePreviewCard exercise={null} onClose={() => {}} />)).toBe("");
  });
});

// GOZS-949: el video del ejercicio individual vive en .a-tools justo antes de "reportar molestia".
const VIDEO_ANTES_DE_MOLESTIA =
  /<div class="a-tools">(?:(?!<\/div>)[\s\S])*<button[^>]*aria-label="Video del ejercicio"[^>]*data-testid="demo-technique-btn-ej-a"[^>]*>(?:(?!<\/button>)[\s\S])*<\/button><button[^>]*data-testid="exercise-pain-report-btn-ej-a"/;

function sinAyudaDescanso(html: string) {
  expect(html).not.toContain("descanso-chip");
  expect(html).not.toContain("descanso-popover-content");
  expect(html).not.toContain("Es lo que tu coach recomienda");
}

describe("GOZS-949 · 2) video junto a 'reportar molestia' y por ejercicio en SS", () => {
  it("ejercicio individual con video y serie abierta: un único botón en .a-tools antes de molestia, nada junto a 'Serie 1 de 2'", () => {
    const html = render(<EjercicioActivo />, [ejercicio({ id: "ej-a", url_video: "https://youtu.be/dQw4w9WgXcQ" })], "ej-a");
    expect(html.match(/data-testid="demo-technique-btn-ej-a"/g)?.length).toBe(1);
    expect(html).toMatch(VIDEO_ANTES_DE_MOLESTIA);
    expect(html).toContain("Serie 1 de 2");
    expect(html).not.toMatch(/Serie 1 de 2<\/span><button/);
    expect(html).not.toContain("a-sc-top-l");
    sinAyudaDescanso(html);
  });

  it("ejercicio individual sin video (null, undefined o espacios): no renderiza el botón", () => {
    for (const url_video of [null, undefined, "   "]) {
      const html = render(<EjercicioActivo />, [ejercicio({ id: "ej-a", url_video })], "ej-a");
      expect(html).not.toContain('data-testid="demo-technique-btn-ej-a"');
      expect(html).toContain('data-testid="exercise-pain-report-btn-ej-a"');
      sinAyudaDescanso(html);
    }
  });

  it("ejercicio completo (sin serie abierta): el video sigue en .a-tools antes de molestia", () => {
    const html = render(
      <EjercicioActivo />,
      [ejercicio({ id: "ej-a", url_video: "https://youtu.be/dQw4w9WgXcQ", series: [set(1, true), set(2, true)] })],
      "ej-a",
    );
    expect(html.match(/data-testid="demo-technique-btn-ej-a"/g)?.length).toBe(1);
    expect(html).toMatch(VIDEO_ANTES_DE_MOLESTIA);
    expect(html).not.toContain("a-sc-top-l");
    sinAyudaDescanso(html);
  });

  it("superserie de 3 con videos: cada ejercicio tiene su botón propio y no hay uno compartido arriba", () => {
    const html = render(
      <EjercicioActivo />,
      [ss("a", "https://youtu.be/aaaaaaaaaaa"), ss("b", "https://youtu.be/bbbbbbbbbbb"), ss("c", "https://youtu.be/ccccccccccc")],
      "a",
    );
    for (const id of ["a", "b", "c"]) {
      expect(html.match(new RegExp(`data-testid="demo-technique-btn-${id}"`, "g"))?.length).toBe(1);
      expect(html).toMatch(
        new RegExp(`data-testid="ss-cycle-item-${id}"[\\s\\S]*?class="a-ss-ex-head"[\\s\\S]*?aria-label="Video de Ejercicio ${id}"`),
      );
    }
    expect(html).not.toContain('aria-label="Video del ejercicio"');
    sinAyudaDescanso(html);
  });

  it("superserie: solo los ejercicios con video muestran botón", () => {
    const html = render(<EjercicioActivo />, [ss("a", "https://youtu.be/aaaaaaaaaaa"), ss("b", null)], "a");
    expect(html).toContain('data-testid="demo-technique-btn-a"');
    expect(html).not.toContain('data-testid="demo-technique-btn-b"');
  });

  it("cada botón de SS abre ExerciseVideoModal con su propio ejercicio", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../components/athlete/ejercicio-activo.tsx"), "utf-8");
    expect(src).toContain("onClick={() => setVideoExercise(item)}");
    expect(src).toContain("<ExerciseVideoModal exercise={videoExercise}");
  });
});

describe("GOZS-939 · 3) sin anillos por fila ni en el encabezado SS", () => {
  it("solo queda el anillo general del día (rutina-progress-card)", () => {
    const html = render(
      <RutinaDelDia />,
      [ejercicio({ id: "ej-1", series: [set(1, true), set(2)] }), ss("a", null), ss("b", null)],
      null,
    );
    expect(html.match(/role="progressbar"/g)?.length).toBe(1);
    expect(html).toContain('data-testid="rutina-progress-card"');
    expect(html).not.toContain("1 de 2 series");
    expect(html).not.toMatch(/Superserie \d+ de \d+ vueltas/);
  });

  it("el chip de Molestia se mantiene cuando hasMolestia", () => {
    expect(rutinaSrc).toMatch(/\{hasMolestia && \(\s*<span className="a-chip a-bad a-t-label" data-testid=\{`molestia-chip-\$\{ej\.id\}`\}>/);
    expect(rutinaSrc).not.toMatch(/<AnilloProgreso\s+completadas=\{completedCount\}/);
  });

  it("EjercicioActivo conserva su AnilloProgreso", () => {
    const html = render(<EjercicioActivo />, [ejercicio({ id: "ej-a" })], "ej-a");
    expect(html).toContain('role="progressbar"');
  });
});

describe("GOZS-939 · 4) números de la superserie alineados al título", () => {
  it(".a-ss .a-row alinea arriba y el (N) se centra con la 1ª línea del título", () => {
    expect(css).toMatch(/\.a-ss \.a-row \{\s*--a-ss-num-c: 21px;\s*align-items: flex-start;/);
    expect(css).toMatch(/\.a-ss \.a-row \.a-num \{[^}]*margin-top: -4px;/);
  });

  it("el conector usa el centro real del número, no el 50% de la fila", () => {
    expect(css).toMatch(/\.a-ss-timeline > \.a-row::before\s*\{\s*top: 0;\s*height: var\(--a-ss-num-c\);/);
    expect(css).toMatch(/\.a-ss-timeline > \.a-row::after\s*\{\s*top: var\(--a-ss-num-c\);\s*bottom: -2px;/);
    expect(css).not.toMatch(/\.a-ss-timeline > \.a-row::(before|after)\s*\{[^}]*50%/);
  });

  it("los ejercicios sueltos (.a-row base) siguen centrados", () => {
    expect(css).toMatch(/\.theme-athlete\[data-v7\] \.a-row \{\s*display: flex;\s*align-items: center;/);
  });
});
