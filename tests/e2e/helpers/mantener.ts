import { expect, type Page } from "@playwright/test";

/**
 * GOZS-1846: «Mantené para terminar» se confirma con un hold real de 1,2 s.
 * Baja el puntero sobre el botón y lo suelta recién cuando la tarjeta de confirmación se cerró.
 */
export async function mantenerParaTerminar(page: Page): Promise<void> {
  const boton = page.getByTestId("terminar-confirmar-btn");
  await boton.scrollIntoViewIfNeeded();
  await boton.hover();
  await page.mouse.down();
  await expect(page.getByTestId("confirmar-terminar-card")).toBeHidden({ timeout: 15_000 });
  await page.mouse.up();
}
