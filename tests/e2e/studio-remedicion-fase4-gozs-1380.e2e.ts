import { expect, test, type Locator, type Page } from "@playwright/test";
import { abrirStudio, APP_URL, cambiarDeSeccion, prepararStudio, type TemaStudio } from "./helpers/studio-v3";
import { menuCuenta, VIDRIO } from "./helpers/vidrio";

/**
 * GOZS-1380 · Lo que seguía fallando en la re-medición de la fase 4 (GOZS-1291).
 *
 * Mide en el navegador, no en el CSS:
 *  - contraste (≥ 3:1) del borde de los días y del hueco de la agenda, de «Mar 15» en la vista Día, de
 *    `today-btn`, `next-week-btn` y «Más acciones» de la ficha, y del ícono de orden inactivo, de día y de noche;
 *  - alto real (getBoundingClientRect) del hueco «+ N h» con puntero grueso a 390 y 768 px;
 *  - `document.getAnimations()` = 0 con «reducir movimiento» en /studio (y con un menú abierto),
 *    /studio/ranking-funcional y /studio/dashboard, sin filtrar las de `::view-transition-*`.
 */

type Rgba = [number, number, number, number];

/** Contraste entre un color de primer plano y el fondo efectivo del elemento (compone alfa y opacidad). */
async function contraste(loc: Locator, lado: "left" | "top" | "icono" | "texto"): Promise<{ fg: string; bg: string; ratio: number }> {
  return loc.evaluate((el, ladoEval) => {
    const parse = (c: string): [number, number, number, number] => {
      const m = c.match(/rgba?\(([^)]+)\)/);
      if (!m) return [0, 0, 0, 0];
      const p = (m[1] ?? "").split(/[\s,/]+/).filter(Boolean).map(Number);
      return [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0, p[3] ?? 1];
    };
    const sobre = (a: Rgba, b: Rgba): Rgba => {
      const al = a[3] + b[3] * (1 - a[3]);
      if (al === 0) return [0, 0, 0, 0];
      const mix = (i: number) => ((a[i] ?? 0) * a[3] + (b[i] ?? 0) * b[3] * (1 - a[3])) / al;
      return [mix(0), mix(1), mix(2), al];
    };
    // Fondo efectivo: se apilan los fondos de los ancestros hasta llegar a uno opaco.
    const capas: Rgba[] = [];
    for (let n: Element | null = ladoEval === "icono" ? el.parentElement : el; n; n = n.parentElement) {
      const c = parse(getComputedStyle(n).backgroundColor);
      if (c[3] > 0) capas.push(c);
      if (c[3] >= 1) break;
    }
    let bg: Rgba = [255, 255, 255, 1];
    for (const capa of [...capas].reverse()) bg = sobre(capa, bg);

    const cs = getComputedStyle(el);
    let fg: Rgba;
    if (ladoEval === "icono" || ladoEval === "texto") {
      fg = parse(cs.color);
      let opacidad = 1;
      for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) {
        opacidad *= Number(getComputedStyle(n).opacity);
      }
      fg = [fg[0], fg[1], fg[2], fg[3] * opacidad];
    } else {
      const ancho = parseFloat(ladoEval === "left" ? cs.borderLeftWidth : cs.borderTopWidth);
      fg = ancho > 0 ? parse(ladoEval === "left" ? cs.borderLeftColor : cs.borderTopColor) : [0, 0, 0, 0];
    }
    const visto = sobre(fg, bg);
    const lum = (c: Rgba) => {
      const ch = c.slice(0, 3).map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * (ch[0] ?? 0) + 0.7152 * (ch[1] ?? 0) + 0.0722 * (ch[2] ?? 0);
    };
    const a = Math.max(lum(visto), lum(bg));
    const b = Math.min(lum(visto), lum(bg));
    const hex = (c: Rgba) => `#${c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
    return { fg: hex(visto), bg: hex(bg), ratio: Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100 };
  }, lado);
}

/** Lleva la semana visible hasta una que tenga un hueco «+ N h» (como en la re-medición: «Semana anterior»). */
async function semanaConHueco(page: Page): Promise<Locator> {
  const hueco = page.locator("button.s-agenda__hueco").first();
  // GOZS-1740: bajo 768 px la Semana es una lista por día (sin grilla): el hueco se mide en la vista Día.
  const celular = (page.viewportSize()?.width ?? 1024) < 768;
  if (celular) await page.getByTestId("view-day-btn").click();
  for (let i = 0; i < (celular ? 14 : 4) && (await hueco.count()) === 0; i++) {
    await page.getByTestId("prev-week-btn").click();
  }
  await expect(hueco).toBeVisible();
  return hueco;
}

for (const tema of ["light", "dark"] as TemaStudio[]) {
  test.describe(`Studio · contraste de bordes y orden (GOZS-1380, ${tema})`, () => {
    test("agenda: días, hueco, today-btn, next-week-btn y «Mar 15» de la vista Día llegan a 3:1", async ({ page }) => {
      await prepararStudio(page, tema);
      await abrirStudio(page, "/studio/agenda");
      await expect(page.getByTestId("class-agenda")).toBeVisible({ timeout: 45_000 });

      const medidas: Record<string, { fg: string; bg: string; ratio: number }> = {
        // Con vidrio la raya entre días es suave a propósito: al día lo identifica su texto, que es lo que se mide.
        dia: await contraste(page.locator("button.s-agenda__dia").first(), VIDRIO ? "texto" : "left"),
        "today-btn": await contraste(page.getByTestId("today-btn"), "left"),
        "next-week-btn": await contraste(page.getByTestId("next-week-btn"), "left"),
      };
      medidas.hueco = await contraste(await semanaConHueco(page), "top");

      await page.getByTestId("view-day-btn").click();
      const tira = page.getByTestId("days-strip");
      await expect(tira).toBeVisible();
      // «Mar 15»: una pestaña de la tira que no es la elegida (la elegida va rellena con el color primario).
      medidas["dia de la tira (vista Día)"] = await contraste(
        tira.getByRole("tab", { selected: false }).first(),
        "top",
      );

      for (const [nombre, m] of Object.entries(medidas)) {
        expect.soft(m.ratio, `${nombre}: ${m.fg} sobre ${m.bg}`).toBeGreaterThanOrEqual(nombre === "dia" && VIDRIO ? 4.5 : 3);
      }
    });

    test("ficha: el borde de «Más acciones» llega a 3:1", async ({ page }) => {
      const bundle = await prepararStudio(page, tema);
      await abrirStudio(page, `/studio?alumno=${bundle.ids.ceciliaId}`);
      const trigger = page.getByTestId("student-header-menu-trigger");
      await expect(trigger).toBeVisible({ timeout: 45_000 });
      // Con vidrio el botón no lleva borde: lo identifica su ícono.
      const m = VIDRIO ? await contraste(trigger.locator("svg").first(), "icono") : await contraste(trigger, "left");
      expect(m.ratio, `${m.fg} sobre ${m.bg}`).toBeGreaterThanOrEqual(3);
    });

    test("tabla: el ícono de orden inactivo llega a 3:1 en /studio/cobros", async ({ page }) => {
      await prepararStudio(page, tema);
      // El directorio de Inicio no se ordena por columna: manda el orden de la base.
      await abrirStudio(page, "/studio");
      await expect(page.locator("#alumnos-directory tbody tr").first()).toBeVisible({ timeout: 45_000 });
      await expect(page.locator("#alumnos-directory .s-tabla__orden")).toHaveCount(0);
      for (const ruta of ["/studio/cobros"]) {
        await abrirStudio(page, ruta);
        const th = page.locator('th:not([aria-sort="ascending"]):not([aria-sort="descending"])').filter({
          has: page.locator(".s-tabla__orden svg"),
        });
        await expect(th.first()).toBeVisible({ timeout: 45_000 });
        const m = await contraste(th.first().locator(".s-tabla__orden svg").first(), "icono");
        expect.soft(m.ratio, `${ruta}: ${m.fg} sobre ${m.bg}`).toBeGreaterThanOrEqual(3);
      }
    });
  });
}

for (const ancho of [390, 768]) {
  test.describe(`Studio · hueco táctil a ${ancho} px (GOZS-1380)`, () => {
    test.use({ viewport: { width: ancho, height: 900 }, hasTouch: true, isMobile: true });

    test("con puntero grueso el hueco «+ N h» mide 44 px de alto (getBoundingClientRect)", async ({ page }) => {
      await prepararStudio(page, "light");
      await abrirStudio(page, "/studio/agenda");
      expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
      // Trampa: la regla `.theme-studio[data-v3] .s-agenda__hueco { height: var(--s-ag-hueco) }` pisa la clase
      // de Tailwind; se mide la caja real, no la clase.
      const hueco = await semanaConHueco(page);
      const alto = await hueco.evaluate((el) => el.getBoundingClientRect().height);
      expect(alto).toBeGreaterThanOrEqual(44);
    });
  });
}

test.describe("Studio · reducir movimiento sin animaciones residuales (GOZS-1380)", () => {
  test("getAnimations() = 0 en /studio (también con un menú abierto), ranking funcional y dashboard", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await prepararStudio(page, "light");
    const vivas = () =>
      page.evaluate(() =>
        document.getAnimations().map((a) => {
          const e = a.effect as KeyframeEffect | null;
          const el = e?.target as Element | null;
          return `${(a as CSSAnimation).animationName ?? "?"} @ ${el?.tagName.toLowerCase() ?? "?"}${e?.pseudoElement ?? ""} ${a.playState}`;
        }),
      );

    // El residual solo aparece después de una transición de vista: se cuentan las que arranca la página y se
    // fuerza una antes de medir, para que la regresión se vea siempre. GOZS-1596: el cambio de sección no
    // anima (es síncrono, para pintar en < 30 ms); lo que anima es esqueleto → contenido (`s-vt-revela`). Se
    // retiene `sync_studio` para que el Inicio muestre su esqueleto, sin depender de quién gana la carrera.
    let soltarSync: () => void = () => {};
    const syncRetenido = new Promise<void>((r) => (soltarSync = r));
    await page.route("**/rest/v1/rpc/sync_studio*", async (route) => {
      await syncRetenido;
      await route.fallback();
    });
    await page.addInitScript(() => {
      const proto = Document.prototype as unknown as { startViewTransition?: (...a: unknown[]) => unknown };
      const original = proto.startViewTransition;
      const w = window as unknown as { __vt1380: number; __vtRevela: number };
      w.__vt1380 = 0;
      w.__vtRevela = 0;
      if (typeof original !== "function") return;
      proto.startViewTransition = function (this: Document, ...args: unknown[]) {
        w.__vt1380++;
        // React ya le puso su clase a lo que sale (el esqueleto) cuando llama a `startViewTransition`.
        if (document.querySelector('main [style*="s-vt-revela"]')) w.__vtRevela++;
        return original.apply(this, args);
      };
    });
    const esqueleto = page.locator("main .s-carga").locator("visible=true");
    // `abrirStudio` espera a que no haya esqueleto; acá tiene que haberlo (y prueba que la página ya hidrató).
    await page.goto(`${APP_URL}/studio/rutinas`);
    await expect(esqueleto).toBeVisible({ timeout: 45_000 });
    // Desde acá: no cuentan las transiciones de la carga inicial.
    await page.evaluate(() => Object.assign(window, { __vt1380: 0, __vtRevela: 0 }));
    await cambiarDeSeccion(page, "/studio");
    await expect(page).toHaveURL(`${APP_URL}/studio`);
    await expect(esqueleto).toBeVisible();
    soltarSync();
    await expect(page.getByTestId("alumnos-directory")).toBeVisible({ timeout: 45_000 });
    const transiciones = await page.evaluate(() => {
      const w = window as unknown as { __vt1380: number; __vtRevela: number };
      return { todas: w.__vt1380, revela: w.__vtRevela };
    });
    expect(transiciones.todas, "el paso esqueleto → Inicio arrancó una transición de vista").toBeGreaterThan(0);
    expect(transiciones.revela, "la transición es `s-vt-revela`").toBeGreaterThan(0);
    // La limpieza corre cuando la transición termina; sin el arreglo el residual no se va nunca.
    await expect.poll(vivas, { message: "/studio en reposo, después de un cambio de sección" }).toEqual([]);

    await page.getByRole("button", { name: "Menú de cuenta" }).first().click();
    await expect(menuCuenta(page)).toBeVisible();
    expect.soft(await vivas(), "/studio con el menú de cuenta abierto").toEqual([]);
    await page.keyboard.press("Escape");

    for (const ruta of ["/studio/ranking-funcional", "/studio/dashboard"]) {
      await abrirStudio(page, ruta);
      // GOZS-1596: al cargar también hay una transición (esqueleto → contenido). Hasta que cierra, Chrome lista su
      // grupo raíz ya terminado y de 0 ms; el residual que busca esta prueba no se va nunca.
      await expect.configure({ soft: true }).poll(vivas, { message: ruta }).toEqual([]);
    }
  });
});
