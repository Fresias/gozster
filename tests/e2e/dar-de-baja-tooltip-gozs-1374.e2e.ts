import { expect, test, type Page } from "@playwright/test";
import { esperarSeccionRevelada } from "./helpers/studio-v3";
import { STUDIO_COACH_ID, construirFixturesStudio } from "./helpers/studio-fixtures";

/**
 * GOZS-1374 (QA ronda 1, nivel 2): el panel del «?» del diálogo «¿Dar de baja a …?» se ve entero.
 * Antes era `absolute left-0` dentro del contenido con `overflow: hidden`: a 1440 px sobresalía
 * 258 px del diálogo y a 390 px quedaba 300 px fuera de pantalla.
 *
 * GIVEN el diálogo de baja abierto en 390, 768 y 1440 px
 * WHEN el entrenador toca el «?» (o le pasa el mouse)
 * THEN el panel queda dentro del viewport, no lo tapa ni lo recorta nada y se leen las 4 implicancias.
 */

const STUB_URL = process.env.E2E_STUB_URL ?? "http://localhost:54321";
const APP_URL = process.env.E2E_APP_URL ?? "http://localhost:3100";

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const SESSION_COOKIE = {
  access_token: `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({
    sub: STUDIO_COACH_ID,
    exp: 4102444800,
    role: "authenticated",
  })}.sig`,
  refresh_token: "e2e-refresh",
  expires_at: 4102444800,
  expires_in: 3600,
  token_type: "bearer",
  user: {
    id: STUDIO_COACH_ID,
    aud: "authenticated",
    role: "authenticated",
    email: "coach-e2e@gozster.test",
    app_metadata: {},
    user_metadata: {},
  },
};

const IMPLICANCIAS = [
  "Sale de tu lista de alumnos activos.",
  "No puede entrar a la app.",
  "Se guarda todo su historial (rutinas, sesiones, pagos y mensajes).",
  "Lo podés reactivar cuando quieras.",
];

async function abrirDialogoBaja(page: Page) {
  const bundle = construirFixturesStudio();
  await page.request.put(`${STUB_URL}/__e2e/fixtures`, { data: bundle.fixtures });
  await page.context().addCookies([
    { name: "sb-localhost-auth-token", value: `base64-${b64url(SESSION_COOKIE)}`, url: APP_URL },
  ]);
  await page.goto(`/studio?alumno=${bundle.ids.lucasId}`);
  await esperarSeccionRevelada(page);
  await expect(page.getByTestId("student-detail-header")).toBeVisible({ timeout: 45_000 });
  await page.getByTestId("student-header-menu-trigger").click();
  await page.getByTestId("student-menu-dar-de-baja").click();
  await expect(page.getByTestId("dar-baja-dialog")).toBeVisible();
}

/** El panel entra en el viewport y en su centro y esquinas no hay otra cosa encima (no está recortado). */
async function verificarPanelEntero(page: Page) {
  const panel = page.getByTestId("dar-baja-ayuda");
  await expect(panel).toBeVisible();
  for (const t of IMPLICANCIAS) await expect(panel).toContainText(t);
  await expect(panel).toBeInViewport({ ratio: 1 });

  const box = (await panel.boundingBox())!;
  const vp = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(vp.width);
  expect(box.y + box.height).toBeLessThanOrEqual(vp.height);

  // Recorte por `overflow`: el punto visible en cada esquina interior (fuera del radio de 12 px) es el panel.
  const puntos = [
    [box.x + 14, box.y + 14],
    [box.x + box.width - 14, box.y + 14],
    [box.x + 14, box.y + box.height - 14],
    [box.x + box.width - 14, box.y + box.height - 14],
    [box.x + box.width / 2, box.y + box.height / 2],
  ];
  for (const [x, y] of puntos) {
    const enPanel = await page.evaluate(
      ([px, py]) => {
        const el = document.elementFromPoint(px!, py!);
        if (el?.closest('[data-testid="dar-baja-ayuda"]')) return true;
        const panel = document.querySelector('[data-testid="dar-baja-ayuda"]');
        return `${el?.tagName}.${(el as HTMLElement | null)?.className} · padre del panel: ${panel?.parentElement?.tagName} · style: ${panel?.getAttribute("style")}`;
      },
      [x, y],
    );
    expect(enPanel, `punto (${Math.round(x!)}, ${Math.round(y!)}) del panel tapado o recortado`).toBe(true);
  }
}

for (const vp of [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
]) {
  test.describe(`GOZS-1374 · «?» de la baja a ${vp.width} px`, () => {
    test.use({ viewport: vp });

    test("con un toque/clic queda fijado y se ve entero", async ({ page }) => {
      await abrirDialogoBaja(page);
      await page.getByTestId("dar-baja-info").click();
      await verificarPanelEntero(page);
    });

    if (vp.width >= 768) {
      test("con el mouse encima se ve entero", async ({ page }) => {
        await abrirDialogoBaja(page);
        await page.getByTestId("dar-baja-info").hover();
        await verificarPanelEntero(page);
      });
    }
  });
}
