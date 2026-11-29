import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type CDPSession, type Page } from "@playwright/test";

// GOZS-952 · Long-press en Rutina del Día: abre SOLO la vista previa (video + notas), sin texto
// seleccionado, sin menú contextual nativo, sin abrir EjercicioActivo y sin auto-cerrarse al soltar.
// Táctil real (CDP Input.dispatchTouchEvent) en 390×844 con hasTouch (proyecto `mobile`, Pixel 7).
// Stub local de Supabase y fixture sintético: cero PII.
const STUB_URL = process.env.E2E_STUB_URL ?? "http://localhost:54321";
const APP_URL = process.env.E2E_APP_URL ?? "http://localhost:3100";

const FIXTURE_BASE = JSON.parse(
  readFileSync(join(process.cwd(), "tests", "e2e", "fixtures", "athlete-v7.json"), "utf8"),
);
const USER = FIXTURE_BASE.user;
const EJ_INDIVIDUAL = FIXTURE_BASE.ejercicios_en_rutina[0].id as string; // notas, sin video
const EJ_SS = FIXTURE_BASE.ejercicios_en_rutina[1].id as string; // superserie: video + notas
const STORE_KEY = `gozster-athlete-store:${USER.id}`;
const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

async function prepararEntorno(page: Page) {
  await page.request.put(`${STUB_URL}/__e2e/fixtures`, { data: structuredClone(FIXTURE_BASE) });
  const session = {
    access_token: `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub: USER.id, exp: 4102444800, role: "authenticated" })}.sig`,
    refresh_token: "e2e-refresh",
    expires_at: 4102444800,
    expires_in: 3600,
    token_type: "bearer",
    user: USER,
  };
  await page.context().addCookies([{ name: "sb-localhost-auth-token", value: `base64-${b64url(session)}`, url: APP_URL }]);
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.clock.setFixedTime(new Date("2026-11-17T10:00:00-03:00"));
  const store = JSON.stringify({
    state: {
      onboardingCompletado: true,
      mostrarTimerDescanso: true,
      nivelVistaAlumno: "SIMPLE",
      membershipStatus: "ACTIVE",
      currentSession: {
        id: "aaaaaaaa-1111-4111-8111-111111111101",
        nombre_rutina: "Alumno Sintético: DÍA 1",
        fecha: "2026-11-17",
        ejercicios: [],
        studentId: USER.id,
        studentName: "Alumno Sintético",
      },
    },
    version: 2,
  });
  await page.addInitScript(
    ({ key, json }) => {
      window.localStorage.setItem("gozster-theme", "dark");
      if (!window.localStorage.getItem("__e2e_seeded")) {
        window.localStorage.setItem("__e2e_seeded", "1");
        window.localStorage.setItem(key, json);
      }
      // Cuenta los menús contextuales nativos que nadie bloqueó (llegan a window sin preventDefault).
      (window as unknown as { __menusNativos: number }).__menusNativos = 0;
      window.addEventListener("contextmenu", (e) => {
        if (!e.defaultPrevented) (window as unknown as { __menusNativos: number }).__menusNativos++;
      });
    },
    { key: STORE_KEY, json: store },
  );
  await page.goto("/athlete");
  await expect(page.getByTestId("empezar-dia-btn")).toBeVisible({ timeout: 25_000 });
  await page.getByTestId("empezar-dia-btn").click();
  await expect(page.getByTestId("live-workout-container")).toBeVisible({ timeout: 15_000 });
}

async function centroFila(page: Page, ejId: string) {
  const fila = page.getByTestId(`exercise-select-btn-${ejId}`);
  await fila.scrollIntoViewIfNeeded();
  // Apuntar al nombre del ejercicio (<b>): el texto que el SO intentaría seleccionar.
  const box = (await fila.locator("b").first().boundingBox())!;
  return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
}

const touch = (cdp: CDPSession, type: "touchStart" | "touchMove" | "touchEnd", x = 0, y = 0) =>
  cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });

const seleccion = (page: Page) => page.evaluate(() => window.getSelection()?.toString() ?? "");

for (const caso of [
  { nombre: "fila individual", ejId: EJ_INDIVIDUAL, video: false },
  { nombre: "fila de superserie", ejId: EJ_SS, video: true },
] as const) {
  test(`@mobile GOZS-952 · long-press táctil en ${caso.nombre}: solo preview, 0 selección, no se cierra al soltar`, async ({ page }) => {
    await prepararEntorno(page);
    const cdp = await page.context().newCDPSession(page);
    const { x, y } = await centroFila(page, caso.ejId);

    await touch(cdp, "touchStart", x, y);
    await page.waitForTimeout(1_000); // hold prolongado: pasa el long-press nativo del SO (~500 ms)
    await expect(page.getByTestId("exercise-preview-card")).toBeVisible();
    expect(await seleccion(page)).toBe("");
    await touch(cdp, "touchEnd");
    await page.waitForTimeout(600);

    await expect(page.getByTestId("exercise-preview-card")).toBeVisible(); // no se auto-cierra
    await expect(page.getByTestId("exercise-preview-notes")).toBeVisible();
    await expect(page.getByTestId(caso.video ? "exercise-preview-video" : "exercise-preview-no-video")).toBeAttached();
    expect(await seleccion(page)).toBe("");
    expect(await page.evaluate(() => (window as unknown as { __menusNativos: number }).__menusNativos)).toBe(0);
    await expect(page.getByTestId("registrar-serie-btn")).toHaveCount(0); // no abrió EjercicioActivo
    await page.screenshot({ path: `test-results/gozs-952-preview-${caso.video ? "ss" : "individual"}.png`, scale: "css" });

    // Cierre explícito por backdrop (tap en una esquina fuera de la card).
    await page.getByTestId("exercise-preview-backdrop").tap({ position: { x: 8, y: 8 } });
    await expect(page.getByTestId("exercise-preview-card")).toHaveCount(0);
    await expect(page.getByTestId("registrar-serie-btn")).toHaveCount(0);
    expect(await seleccion(page)).toBe("");
  });
}

test("@mobile GOZS-952 · preview cierra con X y Escape; tap corto abre el ejercicio; arrastre vertical no abre preview", async ({ page }) => {
  await prepararEntorno(page);
  const cdp = await page.context().newCDPSession(page);

  const abrirPreview = async () => {
    const { x, y } = await centroFila(page, EJ_SS);
    await touch(cdp, "touchStart", x, y);
    await page.waitForTimeout(700);
    await touch(cdp, "touchEnd");
    await expect(page.getByTestId("exercise-preview-card")).toBeVisible();
    await page.waitForTimeout(500);
  };

  await abrirPreview();
  await page.getByTestId("close-exercise-preview-btn").tap();
  await expect(page.getByTestId("exercise-preview-card")).toHaveCount(0);
  expect(await seleccion(page)).toBe("");

  await abrirPreview();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("exercise-preview-card")).toHaveCount(0);
  await expect(page.getByTestId("registrar-serie-btn")).toHaveCount(0);

  // Arrastre vertical (> 10 px) durante el hold: scroll, sin preview.
  const { x, y } = await centroFila(page, EJ_INDIVIDUAL);
  await touch(cdp, "touchStart", x, y);
  for (let i = 1; i <= 6; i++) {
    await touch(cdp, "touchMove", x, y - i * 8);
    await page.waitForTimeout(30);
  }
  await page.waitForTimeout(700);
  await touch(cdp, "touchEnd");
  await page.waitForTimeout(300);
  await expect(page.getByTestId("exercise-preview-card")).toHaveCount(0);

  // Tap corto: abre el ejercicio normalmente.
  await page.getByTestId(`exercise-select-btn-${EJ_INDIVIDUAL}`).tap();
  await expect(page.getByTestId("registrar-serie-btn")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("exercise-preview-card")).toHaveCount(0);
});
