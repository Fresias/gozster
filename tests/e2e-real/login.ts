import type { Page } from "@playwright/test";

export const PASS_LOCAL = "Local-Gozster-2027!";

/** Inicia sesión con un usuario semilla (`@gozster.local`) contra el Supabase local. */
export async function entrar(page: Page, usuario: string, destino: RegExp) {
  await page.goto("/login");
  await page.getByLabel(/email/i).fill(`${usuario}@gozster.local`);
  await page.locator('input[type="password"]').fill(PASS_LOCAL);
  await page.getByRole("button", { name: /ingresar|iniciar|entrar/i }).click();
  await page.waitForURL(destino, { timeout: 60_000 });
}
