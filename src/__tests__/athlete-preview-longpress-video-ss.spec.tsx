/**
 * GOZS-938 / GOZS-941: preview por pulsación larga, video junto a "Serie X de Y" y por
 * ejercicio en superserie, limpieza de anillos en la rutina del día y alineación SS.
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
import { ExercisePreviewCard } from "@/components/athlete/exercise-preview-card";
import { RutinaDelDia } from "@/components/athlete/rutina-del-dia";
import {
  LONG_PRESS_MS,
  LONG_PRESS_TOLERANCIA_PX,
  crearControladorLongPress,
  superaTolerancia,
} from "@/lib/athlete/long-press";
import {
  useAthleteStore,
  type LiveWorkoutExercise,
  type LiveWorkoutSession,
  type LiveWorkoutSet,
} from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

const SRC = path.resolve(__dirname, "..");
const leer = (rel: string) => fs.readFileSync(path.join(SRC, rel), "utf-8");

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

function render(ejercicios: LiveWorkoutExercise[], abiertoId: string | null) {
  useAthleteStore.setState({
    onboardingCompletado: true,
    diaActivoId: "33333333-3333-4333-8333-333333333333",
    ejercicioAbiertoId: abiertoId,
    sessionStartedAt: Date.now() - 60_000,
    nivelVistaAlumno: "SIMPLE",
    vistaRecomendadaCoach: "SIMPLE",
    vistaElegidaPorAlumno: null,
    toastSesion: null,
    currentSession: sesion(ejercicios),
  });
  return renderToStaticMarkup(abiertoId ? <EjercicioActivo /> : <RutinaDelDia />);
}

const SS = (id: string, nombre: string, url_video: string | null) =>
  ejercicio({ id, nombre, url_video, es_superserie: true, grupo_superserie: 1 });

describe("GOZS-938 · Athlete: long-press preview, video, anillos y alineación SS", () => {
  beforeEach(() => {
    useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
    useAthleteStore.setState({ ultimaVez: {} });
  });

  describe("1. Long-press: lógica pura del gesto", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("usa umbral de ~400 ms y tolerancia de ~10 px", () => {
      expect(LONG_PRESS_MS).toBe(400);
      expect(LONG_PRESS_TOLERANCIA_PX).toBe(10);
      expect(superaTolerancia({ x: 0, y: 0 }, { x: 0, y: 10 })).toBe(false);
      expect(superaTolerancia({ x: 0, y: 0 }, { x: 0, y: 11 })).toBe(true);
    });

    it("GIVEN tap corto WHEN suelta antes de 400 ms THEN no abre preview y el click abre el ejercicio", () => {
      const lp = crearControladorLongPress();
      const onLongPress = vi.fn();
      lp.down(0, 0, onLongPress);
      vi.advanceTimersByTime(LONG_PRESS_MS - 1);
      lp.cancel();
      vi.advanceTimersByTime(1000);
      expect(onLongPress).not.toHaveBeenCalled();
      expect(lp.debeSuprimirClick()).toBe(false);
    });

    it("GIVEN mantiene 400 ms sin moverse THEN abre el preview y suprime el click posterior (una sola vez)", () => {
      const lp = crearControladorLongPress();
      const onLongPress = vi.fn();
      lp.down(5, 5, onLongPress);
      lp.move(8, 9);
      expect(lp.activo()).toBe(true);
      vi.advanceTimersByTime(LONG_PRESS_MS);
      expect(onLongPress).toHaveBeenCalledTimes(1);
      lp.cancel();
      expect(lp.debeSuprimirClick()).toBe(true);
      expect(lp.debeSuprimirClick()).toBe(false);
    });

    it("GIVEN se desplaza más de 10 px (scroll) THEN cancela: ni preview ni ejercicio", () => {
      const lp = crearControladorLongPress();
      const onLongPress = vi.fn();
      lp.down(0, 0, onLongPress);
      lp.move(0, 25);
      expect(lp.activo()).toBe(false);
      vi.advanceTimersByTime(1000);
      expect(onLongPress).not.toHaveBeenCalled();
      expect(lp.debeSuprimirClick()).toBe(true);
    });

    it("un nuevo pointerdown reinicia las marcas del gesto anterior", () => {
      const lp = crearControladorLongPress();
      lp.down(0, 0, vi.fn());
      vi.advanceTimersByTime(LONG_PRESS_MS);
      lp.down(0, 0, vi.fn());
      lp.cancel();
      expect(lp.debeSuprimirClick()).toBe(false);
    });
  });

  describe("1. Long-press: cableado en RutinaDelDia", () => {
    const src = leer("components/athlete/rutina-del-dia.tsx");

    it("la fila conserva tap corto -> openExercise salvo que el gesto pida suprimir el click", () => {
      expect(src).toMatch(
        /onClick=\{\(\) => \{\s*if \(longPress\.debeSuprimirClick\(\)\) return;\s*openExercise\(ej\.id\);/,
      );
    });

    it("escucha pointerdown/move/up/cancel/leave y abre el preview al disparar", () => {
      for (const ev of ["onPointerDown", "onPointerMove", "onPointerUp", "onPointerCancel", "onPointerLeave", "onContextMenu"]) {
        expect(src).toContain(`${ev}=`);
      }
      expect(src).toContain("setPreviewExercise(ej)");
      expect(src).toContain("<ExercisePreviewCard exercise={previewExercise} onClose={() => setPreviewExercise(null)} />");
      expect(src).toContain("React.useEffect(() => () => longPress.cancel(), [longPress]);");
    });

    it("las filas (sueltas y en SS) marcan data-longpress y el CSS evita menú/selección nativa sin romper pan-y", () => {
      const html = render(
        [ejercicio({ id: "ej-a", nombre: "Remo" }), SS("ej-b", "Press", null), SS("ej-c", "Curl", null)],
        null,
      );
      for (const id of ["ej-a", "ej-b", "ej-c"]) {
        expect(html).toMatch(new RegExp(`<button[^>]*data-longpress=""[^>]*data-testid="exercise-select-btn-${id}"`));
      }
      const css = leer("app/(athlete)/athlete/athlete-v7.css");
      expect(css).toMatch(
        /\.a-row\[data-longpress\]\s*\{[^}]*user-select: none;[^}]*-webkit-touch-callout: none;[^}]*touch-action: pan-y;/,
      );
    });
  });

  describe("1. Card flotante de preview", () => {
    const base = ejercicio({ id: "ej-p", nombre: "Curl de muñeca inverso", musculos_principales: ["Antebrazo"] });
    const html = (over: Partial<LiveWorkoutExercise>) =>
      renderToStaticMarkup(<ExercisePreviewCard exercise={{ ...base, ...over }} onClose={() => {}} />);

    it("video + notas: iframe embebido y bloque de indicaciones", () => {
      const out = html({ url_video: "bEv6CCg2BC8", notas: "Codos pegados al cuerpo" });
      expect(out).toContain('data-testid="exercise-preview-modal"');
      expect(out).toContain('data-testid="exercise-preview-backdrop"');
      expect(out).toContain('data-testid="close-preview-modal-btn"');
      expect(out).toContain('role="dialog"');
      expect(out).toContain("Curl de muñeca inverso");
      expect(out).toContain("Antebrazo");
      expect(out).toMatch(/<iframe[^>]*tabindex="-1"[^>]*loading="lazy"|<iframe[^>]*loading="lazy"[^>]*tabindex="-1"/i);
      expect(out).toContain('data-testid="preview-youtube-iframe"');
      expect(out).toContain('data-testid="exercise-preview-notes"');
      expect(out).toContain("Codos pegados al cuerpo");
      expect(out).not.toContain('data-testid="exercise-preview-empty"');
    });

    it("solo video", () => {
      const out = html({ url_video: "bEv6CCg2BC8", notas: null, comentario: null });
      expect(out).toContain('data-testid="preview-youtube-iframe"');
      expect(out).not.toContain('data-testid="exercise-preview-notes"');
      expect(out).not.toContain('data-testid="exercise-preview-empty"');
    });

    it("solo notas (usa comentario de biblioteca si no hay notas del coach)", () => {
      const out = html({ url_video: null, notas: null, comentario: "Bajar lento" });
      expect(out).not.toContain('data-testid="preview-youtube-iframe"');
      expect(out).toContain('data-testid="exercise-preview-notes"');
      expect(out).toContain("Bajar lento");
    });

    it("sin video ni indicaciones: mensaje sobrio", () => {
      const out = html({ url_video: "  ", notas: "", comentario: null });
      expect(out).toContain('data-testid="exercise-preview-empty"');
      expect(out).toContain("Tu coach todavía no cargó video ni indicaciones para este ejercicio.");
    });

    it("sin ejercicio no renderiza nada", () => {
      expect(renderToStaticMarkup(<ExercisePreviewCard exercise={null} onClose={() => {}} />)).toBe("");
    });

    it("reutiliza IndicacionesBloque exportado (sin duplicar) y AthleteSheet centrado", () => {
      expect(leer("components/athlete/exercise-notes-modal.tsx")).toContain("export function IndicacionesBloque(");
      const src = leer("components/athlete/exercise-preview-card.tsx");
      expect(src).toContain('import { IndicacionesBloque } from "@/components/athlete/exercise-notes-modal"');
      expect(src).toMatch(/<AthleteSheet[^>]*\bcenter\b/);
    });
  });

  describe("2. Video en el registro (EjercicioActivo)", () => {
    it("ejercicio individual con url_video: botón junto a 'Serie X de Y' y fuera de .a-tools", () => {
      const out = render([ejercicio({ id: "ej-v", nombre: "Remo", url_video: "bEv6CCg2BC8" })], "ej-v");
      const tools = out.match(/<div class="a-tools">[\s\S]*?<\/div>/)?.[0] ?? "";
      expect(tools).not.toContain("demo-technique-btn");
      expect(out).toMatch(
        /class="a-sc-top"><span class="a-sc-pills"><span class="a-pill a-t-label">Serie 1 de 2<\/span><button[^>]*aria-label="Video del ejercicio"[^>]*data-testid="demo-technique-btn-ej-v"/,
      );
    });

    it("ejercicio individual sin url_video: no hay botón de video", () => {
      const out = render([ejercicio({ id: "ej-n", nombre: "Remo", url_video: null })], "ej-n");
      expect(out).not.toContain("demo-technique-btn");
    });

    it("superserie de 3: cada .a-ss-ex-block tiene su propio botón de video con su ejercicio", () => {
      const out = render(
        [SS("ss-a", "Press", "aaaaaaaaaaa"), SS("ss-b", "Remo", "bbbbbbbbbbb"), SS("ss-c", "Curl", "ccccccccccc")],
        "ss-a",
      );
      const tools = out.match(/<div class="a-tools">[\s\S]*?<\/div>/)?.[0] ?? "";
      expect(tools).not.toContain("demo-technique-btn");
      for (const [id, nombre] of [["ss-a", "Press"], ["ss-b", "Remo"], ["ss-c", "Curl"]]) {
        const bloque = out.match(new RegExp(`data-testid="ss-cycle-item-${id}"[\\s\\S]*?class="a-ss-ex-head"[\\s\\S]*?</button>`))?.[0] ?? "";
        expect(bloque).toContain(`<b class="a-t-bs">${nombre}</b>`);
        expect(bloque).toContain(`aria-label="Video de ${nombre}"`);
        expect(bloque).toContain(`data-testid="demo-technique-btn-${id}"`);
      }
    });

    it("superserie: sin url_video en un ejercicio, solo ese queda sin botón", () => {
      const out = render([SS("ss-a", "Press", "aaaaaaaaaaa"), SS("ss-b", "Remo", null)], "ss-a");
      expect(out).toContain('data-testid="demo-technique-btn-ss-a"');
      expect(out).not.toContain('data-testid="demo-technique-btn-ss-b"');
    });

    it("cada botón de SS abre el video de su propio ejercicio", () => {
      const src = leer("components/athlete/ejercicio-activo.tsx");
      expect(src).toContain("onClick={() => setVideoExercise(item)}");
      expect(src).toContain("Boolean(item.url_video?.trim())");
    });
  });

  describe("3. Anillos en RutinaDelDia", () => {
    it("solo queda el anillo general rutina-progress-card; filas y encabezado SS sin anillo; Molestia se conserva", () => {
      useAthleteStore.setState({ molestias: [] } as never);
      const ejercicios = [
        ejercicio({ id: "ej-a", nombre: "Remo", series: [set(1, true), set(2)] }),
        SS("ej-b", "Press", null),
        SS("ej-c", "Curl", null),
      ];
      const out = render(ejercicios, null);
      expect(out.match(/role="progressbar"/g)?.length).toBe(1);
      expect(out).toContain('data-testid="rutina-progress-card"');
      expect(out).not.toMatch(/Superserie \d+ de \d+ vueltas/);
      expect(out).not.toMatch(/aria-label="\d+ de \d+ series"/);
      const src = leer("components/athlete/rutina-del-dia.tsx");
      expect(src).toContain("molestia-chip-${ej.id}");
      expect(src.match(/<AnilloProgreso/g)?.length).toBe(1);
    });

    it("EjercicioActivo conserva su <AnilloProgreso>", () => {
      const out = render([ejercicio({ id: "ej-a", nombre: "Remo" })], "ej-a");
      expect(out).toContain('role="progressbar"');
      expect(leer("components/athlete/ejercicio-activo.tsx")).toContain("<AnilloProgreso");
    });
  });

  describe("4. CSS de alineación en superserie", () => {
    const css = leer("app/(athlete)/athlete/athlete-v7.css");

    it(".a-ss .a-row alinea arriba (flex-start) con padding-top 10px; .a-row suelta sigue centrada", () => {
      expect(css).toMatch(/\.a-ss \.a-row \{[^}]*align-items: flex-start;[^}]*padding: 10px 8px 10px 6px;/);
      expect(css).toMatch(/\.theme-athlete\[data-v7\] \.a-row \{\s*display: flex;\s*align-items: center;/);
    });

    it("la línea conectora llega al centro real de .a-num (10px + 15px = 25px)", () => {
      expect(css).toMatch(/\.a-num \{\s*width: 30px;\s*height: 30px;/);
      expect(css).toMatch(/\.a-ss-timeline > \.a-row::before \{\s*top: 0;\s*height: 25px;\s*\}/);
      expect(css).toMatch(/\.a-ss-timeline > \.a-row::after \{\s*top: 25px;\s*bottom: -2px;\s*\}/);
      expect(css).toMatch(
        /\.a-ss-timeline > \.a-row:first-child::before,\s*\.theme-athlete\[data-v7\] \.a-ss-timeline > \.a-row:last-child::after\s*\{\s*content: none;/,
      );
    });
  });
});
