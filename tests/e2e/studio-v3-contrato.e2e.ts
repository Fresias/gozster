import { expect, test } from "@playwright/test";
import { LOTE_DE, LOTES_LISTOS } from "@/__tests__/helpers/studio-v3-deuda";
import {
  RUTAS_STUDIO,
  abrirStudio,
  animacionesVivas,
  controlesBajoMinimo,
  desbordeHorizontal,
  prepararStudio,
} from "./helpers/studio-v3";

/**
 * Studio v3 · Contrato por ruta (fase 3, un lote por PR).
 *
 * Una ruta entra al contrato cuando su lote la marca `listo: true` en
 * tests/e2e/helpers/studio-v3.ts. Desde ahí se le exige, en los tres tamaños
 * (proyectos desktop, tablet y mobile) y en los dos temas:
 *   R1  sin desborde horizontal del documento;
 *   R3  con dedo, ningún control por debajo de 44 × 44 px (K0 f);
 *   M0  con «reducir movimiento», ninguna animación viva;
 *   K0e un solo `h1` visible.
 * Las rutas que todavía no están listas no generan pruebas: no hay nada salteado.
 */
const LOTES = new Set(Object.values(LOTE_DE));

test.describe("@multi-viewport Studio v3 · contrato", () => {
  test("la tabla de rutas es coherente con los lotes", async () => {
    expect(RUTAS_STUDIO.length).toBeGreaterThanOrEqual(10);
    for (const { ruta, lote, listo } of RUTAS_STUDIO) {
      expect(ruta.startsWith("/studio"), ruta).toBe(true);
      expect(LOTES.has(lote), `${ruta}: el lote ${lote} no tiene archivos en LOTE_DE`).toBe(true);
      // Una ruta no puede darse por lista si su lote todavía arrastra deuda visual, y al revés.
      expect(LOTES_LISTOS.has(lote), `${ruta}: «listo» y LOTES_LISTOS (${lote}) tienen que coincidir`).toBe(listo);
    }
    expect(new Set(RUTAS_STUDIO.map((r) => r.ruta)).size).toBe(RUTAS_STUDIO.length);
  });

  for (const { ruta, lote } of RUTAS_STUDIO.filter((r) => r.listo)) {
    for (const tema of ["light", "dark"] as const) {
      test(`${ruta} (${lote}, ${tema}): sin desborde horizontal`, async ({ page }) => {
        await prepararStudio(page, tema);
        await abrirStudio(page, ruta);
        expect(await desbordeHorizontal(page)).toBe(0);
      });
    }

    test(`${ruta} (${lote}): con dedo, ningún control por debajo de 44 px`, async ({ page, hasTouch }) => {
      await prepararStudio(page, "light");
      await abrirStudio(page, ruta);
      // Con mouse el tamaño visible manda (36 px); el mínimo de 44 es para puntero táctil.
      const chicos = hasTouch ? await controlesBajoMinimo(page, 44) : [];
      expect(chicos).toEqual([]);
    });

    test(`${ruta} (${lote}): nada se mueve con «reducir movimiento»`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await prepararStudio(page, "light");
      await abrirStudio(page, ruta);
      expect(await animacionesVivas(page)).toEqual([]);
    });

    test(`${ruta} (${lote}): un solo h1 visible`, async ({ page }) => {
      await prepararStudio(page, "light");
      await abrirStudio(page, ruta);
      const visibles = await page.locator("h1").evaluateAll(
        (hs) => hs.filter((h) => (h as HTMLElement).offsetParent !== null).length,
      );
      expect(visibles).toBe(1);
    });
  }
});
