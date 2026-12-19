/**
 * OPT-12 (GOZS-1657) — Al entrar a Cobros con más pagos que una página de `vista_pagos`, el navegador hace
 * 1 pedido a `rpc/vista_pagos` y 1 a `rpc/kpi_ingresos_mensuales`, y ninguno más a `vista_pagos` sin acción
 * del usuario. Antes recorría en serie todas las páginas (1 viaje cada 100 pagos del período). Ninguna
 * lectura de tablas de Cobros usa `select=*`.
 */

import { expect, test, type Request } from "@playwright/test";
import { abrirStudio, prepararStudio } from "./helpers/studio-v3";

const STUB_URL = process.env.E2E_STUB_URL ?? "http://localhost:54321";

test("OPT-12 · Cobros con 350 pagos: 1 vista_pagos y 1 agregado, sin recorrer páginas ni select=*", async ({ page }) => {
  const bundle = await prepararStudio(page);
  const fixtures = bundle.fixtures as Record<string, unknown> & {
    contrataciones?: Array<{ id: string; alumno_id: string }>;
    pagos?: unknown[];
  };
  const contratos = fixtures.contrataciones ?? [];
  expect(contratos.length).toBeGreaterThan(0);
  const anio = new Date().getUTCFullYear();
  const pagos = Array.from({ length: 350 }, (_, i) => {
    const c = contratos[i % contratos.length]!;
    const fecha = new Date(Date.UTC(anio, 0, 1 + (i % 300), 15)).toISOString();
    return {
      id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      contratacion_id: c.id,
      alumno_id: c.alumno_id,
      monto: 1000,
      monto_cobrado: 1000,
      monto_lista: 1000,
      medio_pago: "EFECTIVO",
      estado: "CONFIRMADO",
      nota: null,
      confirmado_at: fecha,
      created_at: fecha,
    };
  });
  await page.request.put(`${STUB_URL}/__e2e/fixtures`, { data: { ...fixtures, pagos } });

  const pedidos: string[] = [];
  page.on("request", (req: Request) => {
    if (req.url().includes("/rest/v1/")) pedidos.push(req.url());
  });

  await abrirStudio(page, "/studio/cobros");
  await expect(page.locator("main h1").filter({ hasText: /^Cobros$/ }).first()).toBeVisible();
  // Damos tiempo a que un recorrido de páginas (si existiera) dispare sus pedidos.
  await page.waitForLoadState("networkidle");

  const a = (ruta: string) => pedidos.filter((u) => new URL(u).pathname === ruta);
  expect(a("/rest/v1/rpc/vista_pagos")).toHaveLength(1);
  expect(a("/rest/v1/rpc/kpi_ingresos_mensuales")).toHaveLength(1);
  for (const tabla of ["cobros", "contrataciones", "alumno_actividades", "perfiles", "planes_membresia", "pagos"]) {
    for (const u of a(`/rest/v1/${tabla}`)) {
      expect(new URL(u).searchParams.get("select"), `${tabla} con select=*`).not.toBe("*");
    }
  }
});
