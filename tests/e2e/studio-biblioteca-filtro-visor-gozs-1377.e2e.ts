import { expect, test, type Page } from "@playwright/test";
import { abrirStudio, prepararStudio, STUB_URL } from "./helpers/studio-v3";

/**
 * GOZS-1377 (F3 de GOZS-1298, filas 14 y 15) · Biblioteca de ejercicios: filtro de lista y tarjeta → visor.
 *
 * Se mide en el navegador, cuadro a cuadro mientras dura la transición: el tipo activo con
 * `:active-view-transition-type()` y cada animación de `::view-transition-*` con getAnimations() (duración,
 * retardo y curva real). Los valores esperados son los de las fichas 03 (filtro), 04 (abre el visor) y
 * 05 (cierra el visor) de `anexo/ANIMACIONES.md`, sin escalar (D2).
 */

const RESORTE = "cubic-bezier(0.38, 1.21, 0.22, 1)";
const VIDEO = "https://www.youtube.com/watch?v=rT7DgCr-3pg";

interface Pieza {
  pseudo: string;
  nombre: string;
  duracion: number;
  retardo: number;
  easing: string;
}

interface Medida {
  tipos: string[];
  piezas: Pieza[];
}

const TIPOS = ["filtro", "visor", "adelante", "atras", "revela", "ficha-entra", "ficha-sale"];

/** Muestrea hasta que la transición que arrancó termina (o hasta `ventanaMs` si no arranca ninguna). */
async function empezarMuestreo(page: Page, ventanaMs = 6000): Promise<void> {
  await page.evaluate(
    ({ ventana, tiposPosibles }) => {
      const w = window as unknown as { __vt1377?: { tipos: string[]; piezas: unknown[]; fin: boolean } };
      const medida = { tipos: [] as string[], piezas: [] as unknown[], fin: false };
      w.__vt1377 = medida;
      const tipos = new Set<string>();
      const piezas = new Map<string, unknown>();
      const fin = performance.now() + ventana;
      let vista = false;
      const cuadro = () => {
        let activa = false;
        for (const t of tiposPosibles) {
          try {
            if (document.documentElement.matches(`:active-view-transition-type(${t})`)) {
              tipos.add(t);
              activa = true;
            }
          } catch {
            /* sin soporte del selector: queda vacío y la aserción lo muestra */
          }
        }
        for (const a of document.getAnimations()) {
          const e = a.effect as KeyframeEffect | null;
          const pseudo = e?.pseudoElement ?? "";
          if (!pseudo.startsWith("::view-transition")) continue;
          const nombre = (a as CSSAnimation).animationName ?? "";
          const clave = `${pseudo}|${nombre}`;
          if (piezas.has(clave)) continue;
          const t = e!.getComputedTiming();
          piezas.set(clave, {
            pseudo,
            nombre,
            duracion: Number(t.duration),
            retardo: Number(t.delay),
            easing: String(e!.getKeyframes()[0]?.easing ?? "linear"),
          });
        }
        if (activa) vista = true;
        const terminada = vista && !activa;
        if (!terminada && performance.now() < fin) {
          requestAnimationFrame(cuadro);
        } else {
          medida.tipos = [...tipos];
          medida.piezas = [...piezas.values()];
          medida.fin = true;
        }
      };
      requestAnimationFrame(cuadro);
    },
    { ventana: ventanaMs, tiposPosibles: TIPOS },
  );
}

async function medir(page: Page, accion: () => Promise<void>): Promise<Medida> {
  await empezarMuestreo(page);
  await accion();
  await page.waitForFunction(() => (window as unknown as { __vt1377?: { fin: boolean } }).__vt1377?.fin === true);
  return page.evaluate(() => {
    const m = (window as unknown as { __vt1377: Medida }).__vt1377;
    return { tipos: m.tipos, piezas: m.piezas };
  });
}

/**
 * Espera a que no quede ninguna animación de `::view-transition-*` corriendo ni ningún tipo activo: con reducir
 * movimiento no hay animaciones, pero la transición sigue activa unos cuadros.
 */
async function transicionQuieta(page: Page): Promise<void> {
  await page.waitForFunction((tiposPosibles) => {
    const activa = tiposPosibles.some((t) => {
      try {
        return document.documentElement.matches(`:active-view-transition-type(${t})`);
      } catch {
        return false;
      }
    });
    return (
      !activa &&
      document
        .getAnimations()
        .every((a) => !((a.effect as KeyframeEffect | null)?.pseudoElement ?? "").startsWith("::view-transition") || a.playState !== "running")
    );
  }, TIPOS);
}

function piezas(m: Medida, parte: "group" | "old" | "new", filtro: { nombre?: string; prefijo?: string }): Pieza[] {
  return m.piezas.filter(
    (p) =>
      p.pseudo.startsWith(`::view-transition-${parte}(`) &&
      (filtro.nombre === undefined || p.nombre === filtro.nombre) &&
      (filtro.prefijo === undefined || p.pseudo.startsWith(`::view-transition-${parte}(${filtro.prefijo}`)),
  );
}

function una(m: Medida, parte: "group" | "old" | "new", filtro: { nombre?: string; prefijo?: string }): Pieza {
  const encontradas = piezas(m, parte, filtro);
  expect(encontradas.length, `falta ${parte} ${JSON.stringify(filtro)} en ${JSON.stringify(m.piezas.map((p) => `${p.pseudo}|${p.nombre}`))}`).toBeGreaterThan(0);
  return encontradas[0]!;
}

const tiempo = (p: Pieza) => [p.duracion, p.retardo, p.easing];

/** Piezas que duran o esperan algo (el navegador deja las de `root` y `::view-transition` en 0 ms aunque no animen). */
function conTiempo(m: Medida): Pieza[] {
  return m.piezas.filter((p) => p.duracion > 0 || p.retardo > 0);
}

/** Abre la sección Ejercicios con un ejercicio con video (para el visor) y devuelve su id. */
async function abrirBiblioteca(page: Page): Promise<string> {
  const bundle = await prepararStudio(page, "light");
  const ejercicios = bundle.fixtures.ejercicios as Array<{ id: string; url_video: string | null }>;
  const conVideo = ejercicios[0]!;
  conVideo.url_video = VIDEO;
  await page.request.put(`${STUB_URL}/__e2e/fixtures`, { data: bundle.fixtures });
  // GOZS-1591: el catálogo vive en la sección Ejercicios (Rutinas ya no tiene la pestaña).
  await abrirStudio(page, "/studio/ejercicios");
  // GOZS-1444: con el armazón prerenderizado, la sección llega por streaming en un `<div hidden id="S:n">`
  // hasta que React la revela: por un momento hay dos copias (una oculta). Se mira la visible y, una vez
  // revelada, tiene que quedar una sola.
  await expect(page.getByTestId("studio-ejercicios").filter({ visible: true })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("studio-ejercicios")).toHaveCount(1);
  await expect(page.getByTestId("ejercicios-list")).toBeVisible({ timeout: 30_000 });
  await transicionQuieta(page);
  return conVideo.id;
}


test.describe("GOZS-1377 · Biblioteca: filtro y tarjeta → visor de técnica", () => {
  // GOZS-1591: la animación `filtro` de las fichas de grupo muscular era de la pestaña "Biblioteca de Ejercicios"
  // de Rutinas, que se eliminó. La sección Ejercicios filtra en el servidor (GOZS-1501) y no tiene esas fichas.

  test("tarjeta → visor (fichas 04 y 05): la caja y el nombre viajan 500 ms con resorte, ida y vuelta", async ({ page }) => {
    const id = await abrirBiblioteca(page);

    const ida = await medir(page, () => page.getByTestId(`btn-preview-video-${id}`).click());
    await expect(page.getByTestId("modal-video-preview")).toBeVisible();
    await expect(page.getByTestId("visor-tecnica-titulo")).toHaveText(await page.getByTestId(`ejercicio-nombre-${id}`).innerText());
    expect(ida.tipos).toEqual(["visor"]);
    expect(tiempo(una(ida, "group", { prefijo: "s-vt-visor" }))).toEqual([500, 0, RESORTE]);
    expect(tiempo(una(ida, "old", { prefijo: "s-vt-visor" }))).toEqual([150, 0, RESORTE]);
    expect(tiempo(una(ida, "new", { prefijo: "s-vt-visor" }))).toEqual([300, 100, RESORTE]);
    expect(tiempo(una(ida, "group", { prefijo: "ej-nombre-" }))).toEqual([500, 0, RESORTE]);
    expect(una(ida, "old", { prefijo: "ej-nombre-" }).duracion).toBe(500);
    expect(una(ida, "new", { prefijo: "ej-nombre-" }).duracion).toBe(500);
    // Ninguna tarjeta ni la página se mueven con el visor.
    expect(piezas(ida, "old", { nombre: "s-vt-sale-s" })).toEqual([]);
    expect(piezas(ida, "new", { nombre: "s-vt-funde-entra" })).toEqual([]);
    await transicionQuieta(page);

    const vuelta = await medir(page, () =>
      page.getByTestId("modal-video-preview").getByRole("button", { name: "Cerrar" }).last().click(),
    );
    await expect(page.getByTestId("modal-video-preview")).toHaveCount(0);
    expect(vuelta.tipos).toEqual(["visor"]);
    expect(tiempo(una(vuelta, "group", { prefijo: "s-vt-visor" }))).toEqual([500, 0, RESORTE]);
    expect(tiempo(una(vuelta, "new", { prefijo: "s-vt-visor" }))).toEqual([300, 100, RESORTE]);
    expect(tiempo(una(vuelta, "group", { prefijo: "ej-nombre-" }))).toEqual([500, 0, RESORTE]);
    await expect(page.getByTestId(`ejercicio-nombre-${id}`)).toBeVisible();
  });

  test("con reducir movimiento no hay ninguna animación de `::view-transition-*` (visor)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const id = await abrirBiblioteca(page);

    const visor = await medir(page, () => page.getByTestId(`btn-preview-video-${id}`).click());
    await expect(page.getByTestId("modal-video-preview")).toBeVisible();
    expect(visor.tipos).toEqual(["visor"]);
    expect(conTiempo(visor)).toEqual([]);
  });
});
