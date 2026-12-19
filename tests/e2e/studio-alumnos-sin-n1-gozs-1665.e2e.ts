/**
 * GOZS-1665 — Listado de Alumnos en `/studio` sin N+1. Recorrido fijo contra `tests/e2e/supabase-stub.mjs`:
 * abrir Inicio, señalar las 4 primeras filas del directorio dos veces (como el mouse al recorrer la
 * tabla) y abrir la ficha de la primera. Antes, cada fila pedía contrataciones, cobros,
 * alumno_actividades y v_estado_alumno, y cada lectura invalidaba el directorio (vista_alumnos y
 * contar_alumnos otra vez). Ahora: cada tabla ≤ 1 vez (por lote) y vista_alumnos / contar_alumnos ≤ 1.
 * El total de pedidos a Supabase se imprime para el antes/después del PR.
 */

import { expect, test } from "@playwright/test";
import { abrirStudio, prepararStudio } from "./helpers/studio-v3";

const TABLAS_FICHA = ["contrataciones", "cobros", "alumno_actividades", "v_estado_alumno"] as const;
const RPC_DIRECTORIO = ["vista_alumnos", "contar_alumnos"] as const;

test("GOZS-1665: recorrer 4 filas y abrir una ficha pide cada tabla por lote, no por alumno", async ({ page }) => {
  await prepararStudio(page);
  const pedidos: string[] = [];
  page.on("request", (req) => {
    const url = new URL(req.url());
    if (url.pathname.startsWith("/rest/v1/")) pedidos.push(url.pathname.replace("/rest/v1/", ""));
  });

  await abrirStudio(page, "/studio");
  const filas = page.getByTestId("alumnos-directory").getByRole("button", { name: /^Ver ficha de / });
  await expect(filas.nth(3)).toBeVisible();

  for (let pasada = 0; pasada < 2; pasada++) {
    for (let i = 0; i < 4; i++) {
      await filas.nth(i).hover();
      // Deja salir el pedido de esa fila antes de pasar a la siguiente (como un recorrido real).
      await page.waitForLoadState("networkidle");
    }
  }
  await filas.first().click();
  await expect(page).toHaveURL(/alumno=|\/studio\/alumnos\//);
  await page.waitForLoadState("networkidle");

  const contar = (nombre: string) => pedidos.filter((p) => p === nombre || p === `rpc/${nombre}`).length;
  const resumen = Object.fromEntries([...TABLAS_FICHA, ...RPC_DIRECTORIO].map((t) => [t, contar(t)]));
  console.log(`[GOZS-1665] pedidos a Supabase: total=${pedidos.length} ${JSON.stringify(resumen)}`);

  for (const tabla of TABLAS_FICHA) expect(contar(tabla), tabla).toBeLessThanOrEqual(1);
  for (const rpc of RPC_DIRECTORIO) expect(contar(rpc), rpc).toBeLessThanOrEqual(1);
});
