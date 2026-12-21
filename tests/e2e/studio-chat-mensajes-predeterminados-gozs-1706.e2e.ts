import { expect, test, type Page } from "@playwright/test";
import { STUB_URL, STUDIO_COACH_ID, abrirStudio, prepararStudio } from "./helpers/studio-v3";

// GOZS-1706 · Mensajes predeterminados en el chat de Studio. QA ronda 1: `.s-chat-redacta` fija
// `align-items: flex-end` y la fila de chips se salía del cajón por la izquierda, así que los
// primeros no se podían tocar. A 390, 768, 1366 y 1440 px cada chip queda dentro del cajón, y
// tocar uno que no es el último lo envía al alumno. Fixtures sintéticos.

const PREDETERMINADOS = [
  "¡Buen entrenamiento!",
  "¿Cómo te sentiste hoy?",
  "Recordá renovar tu cuota",
  "Te espero en la próxima clase",
  "Mañana repasamos la técnica de sentadilla",
];

type Llamada = { method: string; path: string; body: unknown };

async function abrirChatCon(page: Page, alumnoId: string): Promise<void> {
  const ancho = page.viewportSize()?.width ?? 1440;
  if (ancho < 768) {
    await page.getByTestId("studio-mobile-bottom-nav").getByRole("button", { name: "Mensajes" }).click();
  } else {
    await page.getByTestId("topbar-mensajes-btn").click();
  }
  await page.getByTestId(`chat-inbox-item-${alumnoId}`).click();
  await expect(page.getByTestId("chat-predeterminado")).toHaveCount(PREDETERMINADOS.length);
}

test.describe("@multi-viewport GOZS-1706 · mensajes predeterminados del chat de Studio", () => {
  test("cada chip queda dentro del cajón y tocar uno que no es el último lo envía", async ({ page }) => {
    const bundle = await prepararStudio(page, "light");
    await page.request.put(`${STUB_URL}/__e2e/fixtures`, {
      data: {
        ...bundle.fixtures,
        mensajes_predeterminados: PREDETERMINADOS.map((texto, orden) => ({
          id: `00000000-0000-4000-8000-0000001706${String(orden).padStart(2, "0")}`,
          entrenador_id: STUDIO_COACH_ID,
          texto,
          orden,
          created_at: "2026-12-01T10:00:00Z",
          updated_at: "2026-12-01T10:00:00Z",
        })),
      },
    });
    await page.request.delete(`${STUB_URL}/__llamadas`);

    await abrirStudio(page, "/studio");
    await abrirChatCon(page, bundle.ids.lucasId);

    const cajon = await page.getByTestId("coach-chat-drawer").boundingBox();
    expect(cajon).not.toBeNull();
    const fila = page.getByTestId("chat-predeterminados");
    const cajaFila = await fila.boundingBox();
    expect(cajaFila!.x).toBeGreaterThanOrEqual(cajon!.x);
    expect(cajaFila!.x + cajaFila!.width).toBeLessThanOrEqual(cajon!.x + cajon!.width + 0.5);

    const chips = page.getByTestId("chat-predeterminado");
    for (let i = 0; i < PREDETERMINADOS.length; i++) {
      const chip = chips.nth(i);
      // La fila scrollea en horizontal: el chip se lleva a la vista y tiene que quedar dentro del cajón.
      await chip.scrollIntoViewIfNeeded();
      const caja = await chip.boundingBox();
      expect(caja, `chip ${i}`).not.toBeNull();
      expect(caja!.x, `chip ${i} se sale por la izquierda`).toBeGreaterThanOrEqual(cajon!.x);
      expect(caja!.x + caja!.width, `chip ${i} se sale por la derecha`).toBeLessThanOrEqual(cajon!.x + cajon!.width + 0.5);
    }

    // Tocar el 2.º (no el último) lo envía al hilo abierto.
    await chips.nth(1).click();
    const hilo = page.getByTestId("coach-chat-messages-container");
    await expect(hilo.getByText(PREDETERMINADOS[1]!, { exact: true })).toBeVisible();
    await expect
      .poll(async () => {
        const { llamadas } = (await (await page.request.get(`${STUB_URL}/__llamadas`)).json()) as { llamadas: Llamada[] };
        return llamadas.some(
          (l) => l.method === "POST" && l.path === "/rest/v1/mensajes" && JSON.stringify(l.body).includes(PREDETERMINADOS[1]!),
        );
      })
      .toBe(true);
  });
});
