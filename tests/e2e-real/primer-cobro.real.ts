import { expect, test, type Page } from "@playwright/test";
import { entrar } from "./login";
import { ELENA, sql } from "./db";

// Local Norte: 2 alumnos activos. Local Sur: 3 alumnos con Elena en BAJA (2 activos). Ver seed_local.sql.
async function verEquipo(page: Page) {
  await page.goto("/studio/equipo");
  // Esperar a que la pantalla termine de cargar: sin esto "no hay tarjeta" pasaría en vacío.
  await expect(page.getByTestId("equipo-invitar")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("primer-cobro-cargando")).toHaveCount(0);
}

test.describe("Primer cobro con datos reales", () => {
  test("con 2 alumnos activos (Norte) no aparece", async ({ page }) => {
    await entrar(page, "laura.norte", /\/studio/);
    await verEquipo(page);
    await expect(page.getByTestId("primer-cobro")).toHaveCount(0);
  });

  test("Sur: 3 alumnos con 1 en BAJA no cuenta la baja y no aparece", async ({ page }) => {
    await entrar(page, "martin.sur", /\/studio/);
    await verEquipo(page);
    await expect(page.getByTestId("primer-cobro")).toHaveCount(0);
  });

  test("al reactivar a Elena (3 activos) aparece para los dos head coach de Sur", async ({ browser }) => {
    sql(`update organizacion_miembros set estado='ACTIVO', fecha_baja=null where perfil_id='${ELENA}'`);
    sql(`update perfiles set estado_cuenta='ACTIVO' where id='${ELENA}'`);
    try {
      for (const usuario of ["martin.sur", "laura.sur"]) {
        const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        const page = await ctx.newPage();
        await entrar(page, usuario, /\/studio/);
        await verEquipo(page);
        await expect(page.getByTestId("primer-cobro"), usuario).toBeVisible();
        await ctx.close();
      }
    } finally {
      sql(`update perfiles set estado_cuenta='BAJA_ADMINISTRATIVA' where id='${ELENA}'`);
      sql(`update organizacion_miembros set estado='BAJA', fecha_baja=now() where perfil_id='${ELENA}'`);
    }
  });
});
