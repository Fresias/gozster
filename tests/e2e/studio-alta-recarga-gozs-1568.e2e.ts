/**
 * GOZS-1568 — /studio no pierde al alumno recién dado de alta al recargar.
 *
 * Antes: el `sync_studio` forzado tras el alta actualizaba solo la memoria; el snapshot local
 * (`gozs-studio-snapshot-v1`) quedaba con la lista anterior. Al recargar, esa lista se sembraba en el
 * directorio como «fresca» y la respuesta nueva de `sync_studio` no la reemplazaba: «Todos N» y sin la
 * fila durante ~45 s, mientras el menú y los KPIs ya decían N+1.
 *
 * Escenario trampa: alta → «Listo» → recarga inmediata. A los 3 s como máximo, la fila nueva está y
 * «Todos» cuenta N+1.
 */

import { expect, test, type Route } from "@playwright/test";
import { abrirStudio, prepararStudio, STUB_URL } from "./helpers/studio-v3";

const EMAIL_ALTA = "alta.recarga@example.test";
// Inicio muestra las primeras 8 filas por nombre: este va primero.
const NOMBRE_NUEVO = "Abigail Recarga Alta";
const NUEVO_ID = "10000001-0000-4000-8000-000000001568";
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "*",
};

const conteoTodos = (texto: string | null): number => Number((texto ?? "").replace(/\D+/g, ""));

test.describe("GOZS-1568 · alta → recarga de /studio", () => {
  test("TRAMPA: tras el alta y una recarga inmediata, la fila nueva está y «Todos» muestra N+1 en ≤ 3 s", async ({ page }) => {
    const bundle = await prepararStudio(page, "light");
    const base = bundle.alumnos[0] as Record<string, unknown>;

    // La Edge Function del alta, interceptada: antes de responder, el alumno nuevo pasa a existir en el stub.
    await page.route("**/functions/v1/alta-alumno-directa", async (route: Route) => {
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
      const nuevo = {
        ...base,
        id: NUEVO_ID,
        email: EMAIL_ALTA,
        nombre_completo: NOMBRE_NUEVO,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      await page.request.put(`${STUB_URL}/__e2e/fixtures`, {
        data: { ...bundle.fixtures, alumnos: [...bundle.alumnos, nuevo] },
      });
      return route.fulfill({
        status: 201,
        headers: { ...CORS, "content-type": "application/json" },
        body: JSON.stringify({
          alumno_id: NUEVO_ID,
          email: EMAIL_ALTA,
          password_temporal: "Temporal-1568",
          email_enviado: false,
          mensaje: "Alumno creado.",
        }),
      });
    });

    await abrirStudio(page, "/studio");
    const directorio = page.getByTestId("alumnos-directory");
    await expect(directorio).toBeVisible({ timeout: 45_000 });
    // El snapshot local ya existe (así la recarga pinta desde él, que es donde estaba el defecto).
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const cache = await caches.open("gozs-studio-snapshot-v1");
          return (await cache.keys()).length;
        }),
      )
      .toBe(1);
    const chipTodos = page.getByTestId("chip-filtro-todos");
    const n = conteoTodos(await chipTodos.textContent());
    expect(n).toBe(bundle.alumnos.length);
    await expect(directorio).not.toContainText(NOMBRE_NUEVO);

    await page.getByTestId("open-invite-student-btn").click();
    await expect(page.getByTestId("alta-alumno-dialog")).toBeVisible();
    await page.getByTestId("alta-email").fill(EMAIL_ALTA);
    await page.getByTestId("alta-monto-suscripcion").fill("15000");
    await page.getByTestId("invite-student-submit").click();
    await expect(page.getByTestId("alta-alumno-success")).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "Listo", exact: true }).click();
    await expect(page.getByTestId("alta-alumno-dialog")).toBeHidden();

    const syncArranque = page.waitForResponse((r) => r.url().includes("/rpc/sync_studio"));
    await page.reload();
    const t0 = Date.now();
    await expect(page.getByTestId("alumnos-directory")).toContainText(NOMBRE_NUEVO, { timeout: 3_000 });
    await expect(page.getByTestId("chip-filtro-todos")).toContainText(String(n + 1), { timeout: Math.max(1, 3_000 - (Date.now() - t0)) });
    // Y no vuelve a la lista vieja cuando llega el `sync_studio` del arranque.
    await syncArranque;
    await expect(page.getByTestId("alumnos-directory")).toContainText(NOMBRE_NUEVO);
    expect(conteoTodos(await page.getByTestId("chip-filtro-todos").textContent())).toBe(n + 1);
  });
});
