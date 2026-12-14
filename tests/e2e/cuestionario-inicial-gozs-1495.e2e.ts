import { expect, test } from "@playwright/test";
import { FIXTURE_BASE, LUCIA_ID, prepararEntorno, STUB_URL } from "./helpers/athlete-v7-recetas";

// GOZS-1495: cuestionario inicial obligatorio cuando el coach lo pide en el alta.

type Llamada = { method: string; path: string; body: unknown };

function fixtureConPedido(requerido: boolean) {
  const fixture = structuredClone(FIXTURE_BASE);
  fixture.perfil = { ...fixture.perfil, cuestionario_requerido: requerido };
  fixture.alumnos = fixture.alumnos.map((a: { id: string }) =>
    a.id === LUCIA_ID ? { ...a, cuestionario_requerido: requerido } : a,
  );
  fixture.alumno_cuestionario_inicial = [];
  return fixture;
}

async function escriturasCuestionario(request: import("@playwright/test").APIRequestContext) {
  const res = await request.get(`${STUB_URL}/__llamadas`);
  const { llamadas } = (await res.json()) as { llamadas: Llamada[] };
  return llamadas.filter((l) => l.method === "POST" && l.path.endsWith("/rest/v1/alumno_cuestionario_inicial"));
}

test.describe("GOZS-1495 · cuestionario inicial obligatorio", () => {
  test("pedido en el alta: bloquea la app, valida la zona, se envía offline y se sincroniza al volver la señal", async ({
    page,
  }) => {
    await prepararEntorno(page, { tema: "light", fixture: fixtureConPedido(true) });
    await page.goto("/athlete");

    // GIVEN el coach lo pidió WHEN entra THEN ve el cuestionario y no puede navegar.
    const gate = page.getByTestId("cuestionario-gate");
    await expect(gate).toBeVisible({ timeout: 25_000 });
    await expect(page.getByTestId("cuestionario-obligatorio-badge")).toBeVisible();
    await expect(page.getByTestId("nav-inferior")).toHaveCount(0);
    await expect(page.locator("main.a-route")).toHaveAttribute("inert", "");
    // Lo que queda debajo (logo/enlace al inicio, chat) no recibe el toque: el gate lo tapa.
    await expect(
      page.getByRole("link", { name: "GOZS Athlete, ir al inicio" }).click({ trial: true, timeout: 2_000 }),
    ).rejects.toThrow();

    // GIVEN "Lesiones: sí" WHEN envía sin zona THEN se le pide la zona.
    await page.getByTestId("opt-objetivo-Fuerza").click();
    await page.getByTestId("opt-experiencia-MENOS_6_MESES").click();
    await page.getByTestId("opt-dias-3").click();
    await page.getByTestId("opt-minutos-60").click();
    await page.getByTestId("opt-lesiones-si").click();
    await page.getByTestId("opt-lugar-GYM").click();
    await page.getByTestId("submit-cuestionario-btn").click();
    await expect(page.getByTestId("cuestionario-error-zonas")).toBeVisible();
    await expect(gate).toBeVisible();

    // Trampa offline: lo completa sin señal y el bloqueo se levanta en el acto.
    await page.context().setOffline(true);
    await page.getByTestId("opt-zona-RODILLA").click();
    await page.getByTestId("input-molestias").fill("Menisco operado");
    await page.getByTestId("submit-cuestionario-btn").click();
    await expect(gate).toHaveCount(0);
    await expect(page.getByTestId("nav-inferior")).toBeVisible();
    expect(await escriturasCuestionario(page.request)).toHaveLength(0);

    // Al volver la conexión la cola lo sincroniza una sola vez, sin pisar (ON CONFLICT DO NOTHING).
    await page.context().setOffline(false);
    await expect.poll(async () => (await escriturasCuestionario(page.request)).length, { timeout: 15_000 }).toBe(1);
    const [envio] = await escriturasCuestionario(page.request);
    expect(envio?.body).toMatchObject({
      alumno_id: LUCIA_ID,
      objetivo_principal: "Fuerza",
      tiene_lesiones: true,
      zonas_lesion: ["RODILLA"],
      lugar_entrenamiento: "GYM",
    });

    // Al recargar no se lo vuelve a pedir.
    await page.reload();
    await expect(page.getByTestId("nav-inferior")).toBeVisible({ timeout: 25_000 });
    await expect(gate).toHaveCount(0);
  });

  test("sin pedido del coach: el alumno usa la app normalmente", async ({ page }) => {
    await prepararEntorno(page, { tema: "light", fixture: fixtureConPedido(false) });
    await page.goto("/athlete");
    await expect(page.getByTestId("inicio-mis-dias-container")).toBeVisible({ timeout: 25_000 });
    await expect(page.getByTestId("cuestionario-gate")).toHaveCount(0);
    await expect(page.getByTestId("nav-inferior")).toBeVisible();
  });
});
