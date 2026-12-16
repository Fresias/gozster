import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

// GOZS-806 · Red de seguridad pre-lanzamiento (Go/No-go 4/12). Fixtures sintéticos, cero PII.
// No duplica athlete-v7-funcional (F-10b molestia offline, F-00 serie online) ni fidelidad (banner superserie).
const STUB_URL = process.env.E2E_STUB_URL ?? "http://localhost:54321";
const APP_URL = process.env.E2E_APP_URL ?? "http://localhost:3100";

const FIXTURE_BASE = JSON.parse(
  readFileSync(join(process.cwd(), "tests", "e2e", "fixtures", "athlete-v7.json"), "utf8"),
);
const USER = FIXTURE_BASE.user;
const EJ_SQ = FIXTURE_BASE.ejercicios_en_rutina[0].id as string;
const EJ_SQ_CATALOG_ID = FIXTURE_BASE.ejercicios_en_rutina[0].ejercicio_id as string;
const EJ_BP = FIXTURE_BASE.ejercicios_en_rutina[1].id as string;
const EJ_BP_CATALOG_ID = FIXTURE_BASE.ejercicios_en_rutina[1].ejercicio_id as string;
const EJ_RM = FIXTURE_BASE.ejercicios_en_rutina[2].id as string;
const EJ_RM_CATALOG_ID = FIXTURE_BASE.ejercicios_en_rutina[2].ejercicio_id as string;
const DIA_1_ID = FIXTURE_BASE.dias_rutina[0].id as string;
const SERIES_DIA_1 = (FIXTURE_BASE.ejercicios_en_rutina as Array<{ dia_id: string; series: number }>)
  .filter((e) => e.dia_id === DIA_1_ID)
  .reduce((acc, e) => acc + e.series, 0);
const SESION_FIJA_ID = "aaaaaaaa-1111-4111-8111-111111111101";
const STORE_KEY = `gozster-athlete-store:${USER.id}`;

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

async function prepararEntorno(page: Page) {
  await page.request.put(`${STUB_URL}/__e2e/fixtures`, { data: structuredClone(FIXTURE_BASE) });
  const session = {
    access_token: `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({
      sub: USER.id,
      exp: 4102444800,
      role: "authenticated",
    })}.sig`,
    refresh_token: "e2e-refresh",
    expires_at: 4102444800,
    expires_in: 3600,
    token_type: "bearer",
    user: USER,
  };
  await page.context().addCookies([
    { name: "sb-localhost-auth-token", value: `base64-${b64url(session)}`, url: APP_URL },
  ]);
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.clock.setFixedTime(new Date("2026-11-17T10:00:00-03:00"));

  const store = JSON.stringify({
    state: {
      onboardingCompletado: true,
      mostrarTimerDescanso: true,
      nivelVistaAlumno: "TECNICA",
      vistaElegidaPorAlumno: "TECNICA",
      membershipStatus: "ACTIVE",
      currentSession: {
        id: SESION_FIJA_ID,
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
      // Solo en la primera carga: page.reload() debe probar persistencia real.
      if (!window.localStorage.getItem("__e2e_seeded")) {
        window.localStorage.setItem("__e2e_seeded", "1");
        window.localStorage.setItem(key, json);
      }
    },
    { key: STORE_KEY, json: store },
  );
}

async function entrarARutina(page: Page) {
  await page.goto("/athlete");
  await expect(page.getByTestId("empezar-dia-btn")).toBeVisible({ timeout: 25_000 });
  await page.getByTestId("empezar-dia-btn").click();
  await expect(page.getByTestId("live-workout-container")).toBeVisible({ timeout: 15_000 });
}

async function abrirEjercicio(page: Page, ejId: string) {
  await page.getByTestId(`exercise-select-btn-${ejId}`).click();
  await expect(page.getByTestId("registrar-serie-btn")).toBeVisible({ timeout: 15_000 });
}

async function seriesEnStub(page: Page, sesionId: string) {
  const res = await page.request.get(`${STUB_URL}/rest/v1/registro_series?sesion_id=eq.${sesionId}`);
  return (await res.json()) as Array<{
    ejercicio_id: string;
    numero_serie: number;
    rpe_real?: number | null;
  }>;
}

async function sesionIdActual(page: Page): Promise<string> {
  return page.evaluate((key) => {
    const raw = window.localStorage.getItem(key);
    return (JSON.parse(raw ?? "{}") as { state?: { currentSession?: { id?: string } } }).state?.currentSession
      ?.id as string;
  }, STORE_KEY);
}

test.describe("@mobile QA pre-lanzamiento · flujos críticos (GOZS-806)", () => {
  test.afterEach(async ({ context, request }) => {
    await context.setOffline(false).catch(() => {});
    await request.delete(`${STUB_URL}/__e2e/fixtures`).catch(() => {});
  });

  test("P-01: sin señal registra peso/reps/RPE, persiste y al volver sincroniza sin duplicar", async ({ page }) => {
    await prepararEntorno(page);
    await entrarARutina(page);
    await abrirEjercicio(page, EJ_SQ);
    const sesionId = await sesionIdActual(page);

    await page.context().setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));

    await page.getByTestId("peso-increment-btn").click();
    await page.getByTestId("reps-increment-btn").click();
    // GOZS-1579: el RPE se registra desde la celda "RPE reg" (hoja de RPE), por la misma vía del store.
    await page.getByTestId(`rpe-reg-${EJ_SQ}`).click();
    const grupoRpe = page.getByRole("group", { name: "Atajos de RPE" });
    await expect(grupoRpe).toBeVisible();
    const rpe8 = grupoRpe.getByRole("button", { name: "8", exact: true });
    await rpe8.click();
    await expect(rpe8).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("ss-rpe-guardar").click();
    await expect(page.getByTestId(`rpe-reg-${EJ_SQ}`)).toContainText("8");
    await page.getByTestId("registrar-serie-btn").click();
    await expect(page.getByTestId(`log-row-${EJ_SQ}-1`)).toBeVisible();

    // Cola local: la serie quedó guardada en el teléfono y nada llegó al servidor.
    const almacenado = await page.evaluate((key) => window.localStorage.getItem(key) ?? "", STORE_KEY);
    expect(almacenado).toContain('"completada":true');
    expect(await seriesEnStub(page, sesionId)).toHaveLength(0);

    await page.context().setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect.poll(async () => (await seriesEnStub(page, sesionId)).length, { timeout: 20_000 }).toBe(1);

    // Recarga ya online: la serie sigue y no se re-envía.
    await page.reload();
    await expect(page.getByTestId("empezar-dia-btn")).toBeVisible({ timeout: 25_000 });
    await page.getByTestId("empezar-dia-btn").click();
    await abrirEjercicio(page, EJ_SQ);
    await expect(page.getByTestId(`log-row-${EJ_SQ}-1`)).toBeVisible();
    await page.waitForTimeout(1500);
    const finales = await seriesEnStub(page, sesionId);
    expect(finales).toHaveLength(1);
    expect(finales[0]!.ejercicio_id).toBe(EJ_SQ_CATALOG_ID);
    expect(finales[0]!.numero_serie).toBe(1);
    expect(finales[0]!.rpe_real).toBe(8);
  });

  test("P-02: cronómetro de descanso corre, ajusta y se cierra sin bloquear la serie siguiente", async ({ page }) => {
    await prepararEntorno(page);
    await entrarARutina(page);
    await abrirEjercicio(page, EJ_SQ);

    await page.getByTestId("registrar-serie-btn").click();
    const banner = page.getByTestId("rest-timer-banner");
    await expect(banner).toBeVisible();
    await expect(banner).toHaveAttribute("role", "timer");
    await expect(banner).toContainText("Serie 1");
    await expect(banner).toContainText("Descanso");

    // GOZS-1105 (PR #848): el cronómetro pasó a cuenta regresiva; la línea secundaria usa
    // data-testid="rest-timer-secondary" con formato "Total M:SS · Transc. M:SS".
    const total = banner.getByTestId("rest-timer-secondary");
    await expect(total).toContainText(/^Total /);
    const antes = (await total.textContent()) ?? "";
    const restanteAntes = (await banner.getByTestId("rest-timer-elapsed").textContent()) ?? "";
    await page.getByRole("button", { name: "Sumar 30 segundos" }).click();
    await expect.poll(async () => (await total.textContent()) ?? "").not.toBe(antes);
    await expect.poll(async () => (await banner.getByTestId("rest-timer-elapsed").textContent()) ?? "").not.toBe(restanteAntes);

    await page.getByRole("button", { name: "Pausar descanso" }).click();
    await expect(banner).toContainText("Pausado");
    await page.getByRole("button", { name: "Reanudar descanso" }).click();
    await expect(banner).toContainText("Descanso");

    // Con el descanso activo se puede registrar la serie 2.
    // GOZS-1096 (PR #833, B3) + GOZS-1105 (PR #848): avanzar Date.now > 600 ms y esperar fin de data-just-logged.
    await page.clock.setFixedTime(new Date("2026-11-17T10:00:01-03:00"));
    const registrarBtn = page.getByTestId("registrar-serie-btn");
    await expect(registrarBtn).not.toHaveAttribute("data-just-logged", "true");
    await registrarBtn.click();
    await expect(page.getByTestId(`log-row-${EJ_SQ}-2`)).toBeVisible();

    await page.getByRole("button", { name: "Omitir" }).click();
    await expect(banner).toBeHidden();
    await expect(page.getByTestId("registrar-serie-btn")).toBeEnabled();
  });

  test("P-03: superserie se muestra agrupada y registra series de cada ejercicio por separado", async ({ page }) => {
    await prepararEntorno(page);
    await entrarARutina(page);
    const sesionId = await sesionIdActual(page);

    const grupo = page.getByTestId("superserie-grupo-1");
    await expect(grupo).toBeVisible();
    const pill = page.getByTestId("ss-pill-1");
    await expect(pill).toBeVisible();
    await expect(pill).toHaveText("SS");
    await expect(grupo).toContainText("2 ejercicios");
    await pill.click();
    const tooltip = grupo.getByRole("tooltip");
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText("seguidos sin pausa");
    await pill.click();
    await expect(pill).toHaveAttribute("aria-expanded", "false");
    await expect(grupo.getByTestId(`exercise-select-btn-${EJ_BP}`)).toBeVisible();
    await expect(grupo.getByTestId(`exercise-select-btn-${EJ_RM}`)).toBeVisible();
    await expect(grupo.getByTestId(`exercise-select-btn-${EJ_SQ}`)).toHaveCount(0);
    await expect(page.getByTestId(`exercise-select-btn-${EJ_SQ}`)).toBeVisible();
    await expect(page.getByTestId("rutina-progress-card")).toHaveAttribute("aria-valuenow", "0");

    await abrirEjercicio(page, EJ_BP);
    await expect(page.getByTestId("ss-cycle-card-1-1")).toBeVisible();
    await expect(page.getByTestId(`ss-cycle-item-${EJ_BP}`)).toBeVisible();
    await expect(page.getByTestId(`ss-cycle-item-${EJ_RM}`)).toBeVisible();
    const registrarBtn = page.getByTestId("registrar-serie-btn");
    await expect(registrarBtn).toContainText("Registrar vuelta 1");

    // Registrar vuelta 1: avanza a vuelta 2 y dispara un único cronómetro de descanso.
    await registrarBtn.click();
    await expect(page.getByTestId("ss-cycle-card-1-2")).toBeVisible();
    await expect(registrarBtn).toContainText("Registrar vuelta 2");
    await expect(page.getByTestId("rest-timer-banner")).toHaveCount(1);
    await expect(page.getByTestId("rest-timer-banner")).toBeVisible();
    await expect(page.getByTestId(`log-row-${EJ_BP}-1`)).toBeVisible();

    await page.getByRole("button", { name: "Omitir" }).click();
    await expect(page.getByTestId("rest-timer-banner")).toHaveCount(0);

    // Persistencia en servidor: disparar flush silencioso de la cola y verificar serie 1 de ambos ejercicios por separado.
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect.poll(async () => (await seriesEnStub(page, sesionId)).length, { timeout: 15_000 }).toBe(2);
    const registradas = await seriesEnStub(page, sesionId);
    expect(registradas).toHaveLength(2);
    expect(registradas).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ ejercicio_id: EJ_BP_CATALOG_ID, numero_serie: 1 }),
        expect.objectContaining({ ejercicio_id: EJ_RM_CATALOG_ID, numero_serie: 1 }),
      ]),
    );

    // Vuelta completa: el progreso general avanza en 2 series y cada ejercicio conserva su propia serie 1.
    await page.getByTestId("volver-a-rutina-btn").click();
    const esperadoPct = String(Math.round((2 / SERIES_DIA_1) * 100));
    await expect(page.getByTestId("rutina-progress-card")).toHaveAttribute("aria-valuenow", esperadoPct);
    await abrirEjercicio(page, EJ_RM);
    await expect(page.getByTestId("ss-cycle-card-1-2")).toBeVisible();
    await expect(page.getByTestId(`log-row-${EJ_RM}-1`)).toBeVisible();
  });

  test("P-04: molestia intensa genera alerta al coach vinculada al reporte y sin datos demo", async ({ page }) => {
    await prepararEntorno(page);
    await entrarARutina(page);
    await abrirEjercicio(page, EJ_BP);
    const sesionId = await sesionIdActual(page);

    await page.getByTestId(`exercise-pain-report-btn-${EJ_BP}`).click();
    await expect(page.getByTestId("pain-report-modal")).toBeVisible();
    await page.getByTestId("zona-btn-hombro").click();
    await page.getByTestId("intensity-chip-8").click();
    await page.getByTestId("submit-pain-report-btn").click();
    await expect(page.getByTestId("pain-report-modal")).toBeHidden();

    let reporteId = "";
    await expect
      .poll(async () => {
        const res = await page.request.get(`${STUB_URL}/rest/v1/alumno_historial_dolor?sesion_id=eq.${sesionId}`);
        const rows = (await res.json()) as Array<{ id: string }>;
        reporteId = rows[0]?.id ?? "";
        return rows.length;
      })
      .toBe(1);

    const alertasRes = await page.request.get(
      `${STUB_URL}/rest/v1/alertas_entrenador?reporte_dolor_id=eq.${reporteId}`,
    );
    const alertas = (await alertasRes.json()) as Array<{ alumno_id: string; estado: string }>;
    expect(alertas).toHaveLength(1);
    expect(alertas[0]!.alumno_id).toBe(USER.id);
    expect(alertas[0]!.estado).toBe("PENDIENTE");

    // Persiste tras recargar y la UI no se contamina con literales demo.
    await page.reload();
    await expect(page.getByTestId("empezar-dia-btn")).toBeVisible({ timeout: 25_000 });
    await page.getByTestId("empezar-dia-btn").click();
    await expect(page.getByTestId(`molestia-chip-${EJ_BP}`)).toBeVisible();
    const texto = (await page.locator("body").innerText()).toLowerCase();
    expect(texto).not.toContain("mynter");
  });
});
