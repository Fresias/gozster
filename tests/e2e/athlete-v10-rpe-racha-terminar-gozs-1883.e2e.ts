import { expect, test, type Page } from "@playwright/test";
import { EJ_SQ, entrarADia1, STUB_URL } from "./helpers/athlete-v7-recetas";
import { mantenerParaTerminar } from "./helpers/mantener";

// GOZS-1883 · flujo 1 (Athlete, móvil): RPE v10, racha y terminar sesión (GOZS-1846, #1292).
// El error de guardado del RPE (`ss-rpe-error`) no es automatizable: `updateSetField` del store local no
// rechaza nunca, así que no hay forma de forzarlo desde el navegador (lo cubre el spec de componente).

const STORE_KEY_PREFIX = "gozster-athlete-store:";

async function sesionIdActual(page: Page): Promise<string> {
  return page.evaluate((prefix) => {
    const k = Object.keys(window.localStorage).find((x) => x.startsWith(prefix))!;
    return (JSON.parse(window.localStorage.getItem(k) ?? "{}") as { state?: { currentSession?: { id?: string } } })
      .state?.currentSession?.id as string;
  }, STORE_KEY_PREFIX);
}

async function seriesEnStub(page: Page, sesionId: string) {
  const res = await page.request.get(`${STUB_URL}/rest/v1/registro_series?sesion_id=eq.${sesionId}`);
  return (await res.json()) as Array<{ rpe_real?: number | null; numero_serie: number }>;
}

async function irAOffline(page: Page, offline: boolean) {
  await page.context().setOffline(offline);
  await page.evaluate((o) => window.dispatchEvent(new Event(o ? "offline" : "online")), offline);
}

test.describe("@mobile GOZS-1883 · Athlete v10: RPE, racha y terminar sesión", () => {
  test.afterEach(async ({ context, request }) => {
    await context.setOffline(false).catch(() => {});
    await request.delete(`${STUB_URL}/__e2e/fixtures`).catch(() => {});
  });

  test("RPE: límites 6–10 en pasos de 0,5, aviso sin conexión y el valor llega al servidor al volver la señal", async ({ page }) => {
    await entrarADia1(page, "light", { athleteStore: { nivelVistaAlumno: "TECNICA", vistaElegidaPorAlumno: "TECNICA" } });
    await page.getByTestId(`exercise-select-btn-${EJ_SQ}`).click();
    const sesionId = await sesionIdActual(page);

    await irAOffline(page, true);
    await page.getByTestId(`rpe-reg-${EJ_SQ}`).click();
    await expect(page.getByTestId("ss-rpe-sheet")).toBeVisible();
    await expect(page.getByTestId("ss-rpe-offline")).toContainText("Sin conexión");

    const valor = page.getByTestId("ss-rpe-sheet-valor");
    const menos = page.getByTestId("ss-rpe-minus");
    const mas = page.getByTestId("ss-rpe-plus");
    // Piso: no baja de 6.
    for (let i = 0; i < 12; i++) if (await menos.isEnabled()) await menos.click();
    await expect(valor).toHaveText("6");
    await expect(menos).toBeDisabled();
    // Techo: no pasa de 10.
    for (let i = 0; i < 12; i++) if (await mas.isEnabled()) await mas.click();
    await expect(valor).toHaveText("10");
    await expect(mas).toBeDisabled();
    // Paso de 0,5 con coma argentina.
    await menos.click();
    await expect(valor).toHaveText("9,5");
    await page.getByRole("group", { name: "Atajos de RPE" }).getByRole("button", { name: "8", exact: true }).click();
    await expect(valor).toHaveText("8");

    await page.getByTestId("ss-rpe-guardar").click();
    await expect(page.getByTestId("ss-rpe-sheet")).toBeHidden();
    await expect(page.getByTestId(`rpe-reg-${EJ_SQ}`)).toContainText("8");

    await page.getByTestId("registrar-serie-btn").click();
    await expect(page.getByTestId(`log-row-${EJ_SQ}-1`)).toBeVisible();
    expect(await seriesEnStub(page, sesionId), "offline: nada en el servidor").toHaveLength(0);

    await irAOffline(page, false);
    await expect
      .poll(async () => (await seriesEnStub(page, sesionId)).map((s) => s.rpe_real), { timeout: 20_000 })
      .toEqual([8]);
  });

  test("terminar sesión: exige mantener presionado, «Seguir» no cierra y la racha semanal se ve en el cierre", async ({ page }) => {
    await entrarADia1(page, "light");
    await page.getByTestId(`exercise-select-btn-${EJ_SQ}`).click();
    await page.getByTestId("registrar-serie-btn").click();
    const omitir = page.getByRole("button", { name: "Omitir" });
    if (await omitir.isVisible().catch(() => false)) await omitir.click();
    await page.getByTestId("volver-a-rutina-btn").click();

    await page.getByTestId("terminar-entrenamiento-btn-entrenar").click();
    await expect(page.getByTestId("confirmar-terminar-card")).toBeVisible();

    // Un toque suelto no termina la sesión.
    await page.getByTestId("terminar-confirmar-btn").click({ force: true });
    await expect(page.getByTestId("cierre-dia-modal")).toHaveCount(0);
    await expect(page.getByTestId("confirmar-terminar-card")).toBeVisible();

    // «Seguir entrenando» cierra la tarjeta y deja la sesión abierta.
    await page.getByTestId("terminar-seguir-btn").click();
    await expect(page.getByTestId("confirmar-terminar-card")).toBeHidden();
    await expect(page.getByTestId("live-workout-container")).toBeVisible();

    await page.getByTestId("terminar-entrenamiento-btn-entrenar").click();
    await mantenerParaTerminar(page);
    await expect(page.getByTestId("cierre-dia-modal")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("racha-dias-valor")).toContainText(/Racha semanal: \d+ de \d+ días?/);
    await expect(page.getByTestId("cierre-dia-estado-chip")).toContainText("Guardada y sincronizada");
  });

  test("terminar sesión sin conexión: avisa, guarda en el teléfono y sincroniza al volver", async ({ page }) => {
    await entrarADia1(page, "light");
    await page.getByTestId(`exercise-select-btn-${EJ_SQ}`).click();
    const sesionId = await sesionIdActual(page);
    await irAOffline(page, true);
    await page.getByTestId("registrar-serie-btn").click();
    const omitir = page.getByRole("button", { name: "Omitir" });
    if (await omitir.isVisible().catch(() => false)) await omitir.click();
    await page.getByTestId("volver-a-rutina-btn").click();

    await page.getByTestId("terminar-entrenamiento-btn-entrenar").click();
    await expect(page.getByTestId("terminar-offline")).toBeVisible();
    await mantenerParaTerminar(page);
    await expect(page.getByTestId("cierre-dia-modal")).toBeVisible({ timeout: 15_000 });
    expect(await seriesEnStub(page, sesionId), "offline: la serie espera en la cola").toHaveLength(0);

    await irAOffline(page, false);
    await expect.poll(async () => (await seriesEnStub(page, sesionId)).length, { timeout: 20_000 }).toBe(1);
    await expect
      .poll(async () => {
        const r = await page.request.get(`${STUB_URL}/rest/v1/registro_sesiones?id=eq.${sesionId}&select=id,estado`);
        return ((await r.json()) as { estado: string }[])[0]?.estado ?? null;
      }, { timeout: 20_000 })
      .toBe("COMPLETADA");
  });
});
