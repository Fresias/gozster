import type { Page } from "@playwright/test";
import {
  STUDIO_COACH_ID,
  construirFixturesStudio,
  type OpcionesFixturesStudio,
  type StudioFixturesBundle,
} from "./studio-fixtures";

export { construirFixturesStudio, STUDIO_COACH_ID, type StudioFixturesBundle };

export const STUB_URL = process.env.E2E_STUB_URL ?? "http://localhost:54321";
export const APP_URL = process.env.E2E_APP_URL ?? "http://localhost:3100";
const COACH_ID = STUDIO_COACH_ID;

export type TemaStudio = "light" | "dark";

/**
 * Rutas de Coach Studio y el lote de la revisión v3 al que pertenece cada una.
 * `listo` pasa a `true` en el PR que migra ese lote: desde ahí el contrato
 * (tests/e2e/studio-v3-contrato.e2e.ts) se exige completo en esa ruta.
 */
export const RUTAS_STUDIO: ReadonlyArray<{ ruta: string; lote: string; listo: boolean }> = [
  { ruta: "/studio", lote: "L02", listo: true },
  { ruta: "/studio/cobros", lote: "L05", listo: true },
  { ruta: "/studio/agenda", lote: "L06", listo: true },
  { ruta: "/studio/rutinas", lote: "L07", listo: true },
  { ruta: "/studio/ranking-funcional", lote: "L09", listo: true },
  { ruta: "/studio/metricas", lote: "L09", listo: true },
  { ruta: "/studio/ingresos", lote: "L09", listo: true },
  { ruta: "/studio/dashboard", lote: "L09", listo: true },
  { ruta: "/studio/documentacion", lote: "L09", listo: true },
  { ruta: "/studio/auditoria", lote: "L09", listo: true },
];

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

const SESSION_COOKIE = {
  access_token: `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({
    sub: COACH_ID,
    exp: 4102444800,
    role: "authenticated",
  })}.sig`,
  refresh_token: "e2e-refresh",
  expires_at: 4102444800,
  expires_in: 3600,
  token_type: "bearer",
  user: {
    id: COACH_ID,
    aud: "authenticated",
    role: "authenticated",
    email: "coach-e2e@gozster.test",
    app_metadata: {},
    user_metadata: {},
  },
};

/**
 * Sesión de coach, datos útiles de todas las pantallas de Studio en el stub (`/__e2e/fixtures`)
 * y tema fijado antes de cargar la app. Si la receta fijó `page.clock.setFixedTime(...)`, toma esa
 * fecha automáticamente para alinear agenda, vencimientos e historial.
 */
export async function prepararStudio(
  page: Page,
  tema: TemaStudio = "light",
  opciones: OpcionesFixturesStudio = {},
): Promise<StudioFixturesBundle> {
  let fechaRef = opciones.fechaRef;
  if (!fechaRef) {
    try {
      const browserNow = await page.evaluate(() => Date.now());
      if (typeof browserNow === "number" && Number.isFinite(browserNow)) {
        fechaRef = new Date(browserNow);
      }
    } catch {
      // Fallback a la fecha del proceso si la página aún no está lista para evaluate
    }
  }

  const bundle = construirFixturesStudio({ ...opciones, fechaRef });

  await page.request.put(`${STUB_URL}/__e2e/fixtures`, {
    data: bundle.fixtures,
  });
  await page.context().addCookies([
    { name: "sb-localhost-auth-token", value: `base64-${b64url(SESSION_COOKIE)}`, url: APP_URL },
  ]);
  await page.addInitScript(
    ({ planes, tema, clases, reservasAgenda }) => {
      // Solo la app: en el marco del video (otro origen) no hay nada que sembrar y puede no haber localStorage.
      if (window.top !== window) return;
      window.localStorage.setItem("gozster-dev-mode", "false");
      window.localStorage.setItem("gozster-theme", tema);
      window.localStorage.setItem(
        "gozster-cobros",
        JSON.stringify({ state: { filtroEstado: "TODOS", planes }, version: 0 }),
      );
      if (!window.localStorage.getItem("gozster-clases")) {
        window.localStorage.setItem(
          "gozster-clases",
          JSON.stringify({
            state: {
              vista: "semana",
              clases,
              agendaReservas: reservasAgenda,
            },
            version: 3,
          }),
        );
      }
    },
    {
      planes: bundle.planesMembresia,
      tema,
      clases: bundle.clases,
      reservasAgenda: bundle.reservasAgenda,
    },
  );

  return bundle;
}

/**
 * GOZS-1444 (armazón prerenderizado): la sección llega por streaming en un `<div hidden id="S:n">` y React
 * la revela con un retardo (~130 ms después de pintarla en `main`). Mientras tanto hay una copia oculta con
 * los mismos `data-testid`, que un localizador estricto cuenta dos veces. El usuario no la ve; los tests
 * esperan a que no quede ninguna antes de buscar por `data-testid`.
 */
export async function esperarSeccionRevelada(page: Page): Promise<void> {
  await page.waitForFunction(() => !document.querySelector('div[hidden][id^="S:"]'));
  await esperarHidratado(page);
}

/**
 * El HTML prerenderizado se ve antes de que React lo tome: hasta entonces un clic en un botón se pierde y uno en
 * un enlace recarga la página. Los tests miden la app ya lista (con vidrio tarda un poco más: baja su módulo).
 */
async function esperarHidratado(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const armazon = document.querySelector(".theme-studio .s-app");
    return !armazon || Object.keys(armazon).some((k) => k.startsWith("__reactProps$"));
  });
}

/** Abre una ruta de Studio y espera a que el armazón y las fuentes estén listos. */
export async function abrirStudio(page: Page, ruta: string): Promise<void> {
  await page.goto(`${APP_URL}${ruta}`);
  await page.locator(".theme-studio[data-v3]").first().waitFor({ state: "attached" });
  await page.locator("main").first().waitFor({ state: "visible" });
  // Entre que React toma la página y aparece el esqueleto, `main` tiene solo un marcador vacío: que no haya
  // esqueleto no alcanza. La sección está cuando se ve su título, sin marcador ni esqueleto.
  await esperarHidratado(page);
  await page.waitForFunction(() => {
    const main = document.querySelector("main");
    if (!main || main.querySelector('.s-carga, [data-testid="studio-carga-local"]')) return false;
    return [...main.querySelectorAll("h1")].some((h) => h.offsetParent !== null);
  });
  await esperarSeccionRevelada(page);
  await page.evaluate(() => document.fonts.ready);
}

/** Valor de una propiedad personalizada en la raíz del ámbito de Studio v3. */
export async function tokenStudio(page: Page, nombre: string): Promise<string> {
  return page.evaluate(
    (n) =>
      getComputedStyle(document.querySelector(".theme-studio[data-v3]")!)
        .getPropertyValue(n)
        .trim()
        .toUpperCase(),
    nombre,
  );
}

/** Píxeles que el documento excede a la ventana en horizontal (0 = sin desborde). */
export async function desbordeHorizontal(page: Page): Promise<number> {
  return page.evaluate(() =>
    Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
  );
}

/**
 * Animaciones y transiciones vivas en el documento, con su nombre y el elemento que las lleva.
 * D7 (opción A): se ignoran solo las que están `finished` Y cuelgan de un pseudo-elemento
 * `::view-transition*` (el navegador las deja residuales tras una transición de vista).
 * Una `finished` fuera de `::view-transition*`, o una de `::view-transition*` que sigue
 * corriendo, se cuenta.
 */
export async function animacionesVivas(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) => {
        const pseudo = (a.effect as KeyframeEffect | null)?.pseudoElement ?? "";
        return !(a.playState === "finished" && pseudo.startsWith("::view-transition"));
      })
      .map((a) => {
        const el = (a.effect as KeyframeEffect | null)?.target as Element | null;
        const nombre =
          (a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? "animación";
        return `${nombre} @ ${el?.tagName.toLowerCase() ?? "?"}${el?.id ? `#${el.id}` : ""}`;
      }),
  );
}

/** Una animación `::view-transition*` leída del navegador (getAnimations), no del CSS. */
export interface AnimacionVT {
  pseudo: string;
  nombre: string;
  duracion: number;
  retardo: number;
  easing: string;
}

/** Animaciones de pseudo-elementos `::view-transition*` vivas o terminadas, con su curva real. */
export async function animacionesTransicionVista(page: Page): Promise<AnimacionVT[]> {
  return page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) => ((a.effect as KeyframeEffect | null)?.pseudoElement ?? "").startsWith("::view-transition"))
      .map((a) => {
        const e = a.effect as KeyframeEffect;
        const t = e.getComputedTiming();
        return {
          pseudo: e.pseudoElement ?? "",
          nombre: (a as CSSAnimation).animationName ?? "",
          duracion: Number(t.duration),
          retardo: Number(t.delay),
          easing: String(e.getKeyframes()[0]?.easing ?? "linear"),
        };
      }),
  );
}

/**
 * Controles interactivos visibles cuya área de toque queda por debajo de `minimo` px
 * en alto o en ancho. Solo tiene sentido con puntero táctil (proyectos mobile y tablet).
 */
export async function controlesBajoMinimo(page: Page, minimo = 44): Promise<string[]> {
  return page.evaluate((min) => {
    const sel =
      'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], [role="menuitem"], [role="switch"], [role="checkbox"]';
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>(sel)) {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (r.width === 0 || r.height === 0 || cs.visibility === "hidden" || cs.display === "none") continue;
      if (el.closest('[aria-hidden="true"], [inert]')) continue;
      // Enlaces dentro de un párrafo: la excepción «en línea» de WCAG 2.5.8.
      if (el.tagName === "A" && cs.display === "inline") continue;
      if (r.height < min - 0.5 || r.width < min - 0.5) {
        const id = el.getAttribute("data-testid") ?? el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 24) ?? "";
        out.push(`${el.tagName.toLowerCase()}[${id}] ${Math.round(r.width)}×${Math.round(r.height)}`);
      }
    }
    return out;
  }, minimo);
}

/** Una animación o transición viva, con la curva que de verdad usa el navegador. */
/**
 * Un token de movimiento como lo resuelve el navegador en el perfil de velocidad activo.
 * Los tokens se escriben `calc(N * var(--s-t))`: el valor de la propiedad personalizada no trae
 * milisegundos, así que se lee con un elemento sonda. `ms` es NaN si el token es solo una curva.
 */
export async function tokenMovimiento(page: Page, nombre: string): Promise<{ ms: number; curva: string; declarado: string }> {
  return page.evaluate((n) => {
    const raiz = document.querySelector(".theme-studio[data-v3]")!;
    const declarado = getComputedStyle(raiz).getPropertyValue(n).trim();
    const soloCurva = /^(cubic-bezier\([^)]*\)|linear|ease(-in|-out|-in-out)?)$/.test(declarado);
    const sonda = document.createElement("span");
    sonda.style.transition = soloCurva ? `opacity 1ms var(${n})` : `opacity var(${n})`;
    raiz.appendChild(sonda);
    const cs = getComputedStyle(sonda);
    const d = cs.transitionDuration.trim();
    const curva = cs.transitionTimingFunction.replace(/\s+/g, "").toLowerCase();
    sonda.remove();
    const num = parseFloat(d);
    const ms = soloCurva ? NaN : Math.round((d.endsWith("ms") ? num : num * 1000) * 100) / 100;
    return { ms, curva, declarado };
  }, nombre);
}

/** Perfil de velocidad activo en el ámbito de Studio y su escala. */
export async function perfilMovimiento(page: Page): Promise<{ perfil: string; escala: number }> {
  return page.evaluate(() => {
    const raiz = document.querySelector<HTMLElement>(".theme-studio[data-v3]")!;
    return {
      perfil: raiz.dataset.motion ?? "fast",
      escala: Number(getComputedStyle(raiz).getPropertyValue("--s-mo-escala").trim()),
    };
  });
}

export type MedidaMovimiento = {
  tipo: "animacion" | "transicion";
  nombre: string;
  sobre: string;
  duracionMs: number;
  retrasoMs: number;
  relleno: string;
  iteraciones: number | "infinito";
  curva: string;
  curvaToken: string;
  propiedades: string[];
};

/**
 * Corre `accion` (código que se evalúa dentro de la página) y devuelve las animaciones y transiciones
 * vivas dentro de `raiz` dos cuadros después. La curva es la del fotograma clave en una animación y la
 * del efecto en una transición: `getTiming().easing` de una animación CSS siempre dice `linear`.
 */
export async function medirAnimaciones(page: Page, accion: string, raiz: string): Promise<MedidaMovimiento[]> {
  return page.evaluate(
    async ({ accion, raiz }) => {
      const cuadro = () => new Promise((r) => requestAnimationFrame(() => r(null)));
      const ambito = document.querySelector(".theme-studio[data-v3]")!;
      const estilo = getComputedStyle(ambito);
      const norm = (s: string) => s.replace(/\s+/g, "").toLowerCase();
      const curvas: Record<string, string> = {};
      for (const t of ["--s-ease-entra", "--s-ease-sale", "--s-ease-std"]) curvas[norm(estilo.getPropertyValue(t))] = t;
      for (const t of ["--s-mo-espacial-rapido", "--s-mo-espacial", "--s-mo-espacial-lento", "--s-mo-efecto-rapido", "--s-mo-efecto", "--s-mo-efecto-lento"]) {
        const m = estilo.getPropertyValue(t).match(/cubic-bezier\([^)]*\)/);
        if (m) curvas[norm(m[0])] = `${t} (curva)`;
      }
      curvas["linear"] = "linear";
      // eslint-disable-next-line no-new-func
      await new Function(`return (async () => { ${accion} })()`)();
      let nodo: Element | null = null;
      for (let i = 0; i < 30 && !nodo; i += 1) {
        await cuadro();
        nodo = document.querySelector(raiz);
      }
      await cuadro();
      if (!nodo) return [];
      const nombreDe = (el: Element, pseudo: string | null) => {
        const id = el.getAttribute("data-testid");
        const clases = [...el.classList].filter((c) => c.startsWith("s-")).slice(0, 3).join(".");
        return `${el.tagName.toLowerCase()}${id ? `[${id}]` : ""}${clases ? `.${clases}` : ""}${pseudo ?? ""}`;
      };
      const salida = [];
      for (const a of document.getAnimations()) {
        const efecto = a.effect as KeyframeEffect | null;
        const blanco = efecto?.target;
        if (!efecto || !blanco || !(nodo.contains(blanco) || blanco === nodo)) continue;
        const t = efecto.getComputedTiming();
        const cuadros = efecto.getKeyframes();
        const esTransicion = a instanceof CSSTransition;
        const curva = esTransicion ? String(efecto.getTiming().easing) : String(cuadros[0]?.easing ?? "linear");
        salida.push({
          tipo: esTransicion ? "transicion" : "animacion",
          nombre: esTransicion ? (a as CSSTransition).transitionProperty : (a as CSSAnimation).animationName,
          sobre: nombreDe(blanco, efecto.pseudoElement),
          duracionMs: Math.round(Number(t.duration)),
          retrasoMs: Math.round(Number(t.delay)),
          relleno: String(t.fill),
          iteraciones: t.iterations === Infinity ? "infinito" : Number(t.iterations),
          curva,
          curvaToken: curvas[norm(curva)] ?? "(sin token)",
          propiedades: [...new Set(cuadros.flatMap((k) => Object.keys(k)))].filter(
            (k) => !["offset", "easing", "composite", "computedOffset"].includes(k),
          ),
        });
      }
      return salida.sort((x, y) => (x.sobre + x.nombre).localeCompare(y.sobre + y.nombre));
    },
    { accion, raiz },
  ) as Promise<MedidaMovimiento[]>;
}

/** Caja, transformación y radio de un control en reposo y mientras se lo presiona. No lo acciona. */
export async function medirPresionado(page: Page, selector: string) {
  const control = page.locator(selector).first();
  await control.scrollIntoViewIfNeeded();
  const leer = () =>
    control.evaluate(async (el) => {
      await Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => null)));
      const e = getComputedStyle(el);
      const c = el.getBoundingClientRect();
      return { transform: e.transform, radio: e.borderTopLeftRadius, ancho: Math.round(c.width * 100) / 100, alto: Math.round(c.height * 100) / 100 };
    });
  const reposo = await leer();
  const caja = (await control.boundingBox())!;
  await page.mouse.move(caja.x + caja.width / 2, caja.y + caja.height / 2);
  await page.mouse.down();
  const transicion = await control.evaluate((el) => {
    const e = getComputedStyle(el);
    return { duracion: e.transitionDuration.split(",")[0]!.trim(), curva: e.transitionTimingFunction.split(/,(?![^(]*\))/)[0]!.trim() };
  });
  const presionado = await leer();
  // Se suelta encima, pero el clic no llega a nadie: medir no tiene que accionar el control.
  await page.evaluate(() =>
    window.addEventListener("click", (e) => { e.stopPropagation(); e.preventDefault(); }, { capture: true, once: true }),
  );
  await page.mouse.up();
  await page.mouse.move(2, 2);
  return { sobre: selector, reposo, presionado, transicion, cambia: JSON.stringify(reposo) !== JSON.stringify(presionado) };
}

/** Caja (x, y, ancho, alto, opacidad) de un elemento en un instante. */
export interface CajaMedida {
  x: number;
  y: number;
  w: number;
  h: number;
  opacidad: string;
  transform: string;
}

export interface CambioDeSeccion {
  animaciones: AnimacionVT[];
  /** Muestras de la barra lateral y del encabezado `.s-cab` visible, tomadas cuadro a cuadro mientras dura. */
  lado: CajaMedida[];
  cab: CajaMedida[];
}

/**
 * Hace clic en el enlace de la barra (o de la hoja «Más», si la barra no lo trae) y, dentro de la misma evaluación (sin viajes de ida y vuelta
 * que se pierdan la transición), muestrea la barra y el encabezado cuadro a cuadro durante `ventanaMs`
 * y lee con getAnimations() las animaciones de `::view-transition*`.
 */
export async function cambiarDeSeccion(page: Page, href: string, ventanaMs = 1200): Promise<CambioDeSeccion> {
  // En el celular la barra inferior trae solo las secciones de todos los días: el resto está en la hoja «Más».
  const enBarra = await page.locator(`.s-lado a[href="${href}"]:visible, .s-abajo a[href="${href}"]:visible`).count();
  if (enBarra === 0) {
    await page.getByRole("button", { name: "Más", exact: true }).click();
    await page.locator(`dialog[open] a[href="${href}"]`).waitFor();
    // La hoja termina de subir antes del clic: solo se miden las animaciones del cambio.
    // Se mira `playState` y no la promesa `finished`: en el Chromium del repo, las `s-sube` de las tarjetas
    // quedan en "finished" con la promesa pendiente para siempre. Las infinitas (spinners) no se esperan.
    await page.waitForFunction(() =>
      document
        .getAnimations()
        .every((a) => a.playState !== "running" || a.effect?.getComputedTiming().iterations === Infinity),
    );
  }
  return page.evaluate(
    async ({ href: destino, ventana }) => {
      const caja = (el: Element | null): CajaMedida => {
        const r = el?.getBoundingClientRect();
        const cs = el ? getComputedStyle(el) : null;
        return {
          x: r?.x ?? NaN,
          y: r?.y ?? NaN,
          w: r?.width ?? NaN,
          h: r?.height ?? NaN,
          opacidad: cs?.opacity ?? "",
          transform: cs?.transform ?? "",
        };
      };
      const cabVisible = () =>
        Array.from(document.querySelectorAll(".s-cab")).find((e) => (e as HTMLElement).offsetParent !== null) ?? null;
      const lado: CajaMedida[] = [];
      const cab: CajaMedida[] = [];
      const vistas = new Map<string, AnimacionVT>();
      const leer = () => {
        for (const a of document.getAnimations()) {
          const e = a.effect as KeyframeEffect | null;
          const pseudo = e?.pseudoElement ?? "";
          if (!e || !pseudo.startsWith("::view-transition")) continue;
          const t = e.getComputedTiming();
          const nombre = (a as CSSAnimation).animationName ?? "";
          vistas.set(`${pseudo}|${nombre}`, {
            pseudo,
            nombre,
            duracion: Number(t.duration),
            retardo: Number(t.delay),
            easing: String(e.getKeyframes()[0]?.easing ?? "linear"),
          });
        }
      };
      // Barra lateral desde 768 px; por debajo, la barra inferior. Se mide la que esté visible.
      const barra = Array.from(document.querySelectorAll(".s-lado, .s-abajo")).find(
        (e) => getComputedStyle(e).display !== "none",
      )!;
      const enlace = barra.querySelector(`a[href="${destino}"]`) ?? document.querySelector(`dialog[open] a[href="${destino}"]`);
      (enlace as HTMLElement).click();
      const fin = performance.now() + ventana;
      while (performance.now() < fin) {
        await new Promise<void>((r) => requestAnimationFrame(() => r()));
        lado.push(caja(barra));
        cab.push(caja(cabVisible()));
        leer();
      }
      return { animaciones: Array.from(vistas.values()), lado, cab };
    },
    { href, ventana: ventanaMs },
  );
}

/** Un cuadro de la transición: opacidad de cada `::view-transition-old/new(...)` en ese instante. */
export interface CuadroVT {
  ms: number;
  viejo: Record<string, number>;
  nuevo: Record<string, number>;
}

export interface GrabacionVT {
  /** Transiciones de vista que arrancaron (las que el navegador aceptó). */
  transiciones: number;
  cuadros: CuadroVT[];
}

/**
 * GOZS-1384 · Deja registradas las transiciones de vista que arranca la página (React llama a
 * `document.startViewTransition`). Va antes de `page.goto`. Si Studio la desactiva por falta de soporte
 * (lib/transicion-soporte.ts), la propia del documento tapa a esta y no se registra nada.
 */
export async function registrarTransiciones(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __vtLista?: ViewTransition[]; __vtActivas?: number };
    w.__vtLista = [];
    w.__vtActivas = 0;
    const original = Document.prototype.startViewTransition;
    if (typeof original !== "function") return;
    Document.prototype.startViewTransition = function (this: Document, ...args: Parameters<typeof original>) {
      const t = original.apply(this, args);
      w.__vtLista!.push(t);
      w.__vtActivas! += 1;
      void t.finished.catch(() => null).finally(() => (w.__vtActivas! -= 1));
      return t;
    } as typeof original;
  });
}

/**
 * GOZS-1384 · Graba cuadro a cuadro la próxima transición de vista que dispare `accion` (código que corre en
 * la página). La transición se pausa al estar lista y se avanza de a `pasoMs` hasta `hastaMs`: los cuadros no
 * dependen de lo rápida que sea la máquina. Requiere `registrarTransiciones` antes de abrir la página.
 * `excluir` deja afuera grupos por nombre (por ejemplo el encabezado `s-vt-cab`, que no cambia).
 */
export async function grabarTransicion(
  page: Page,
  accion: string,
  { pasoMs = 8, hastaMs = 800, excluir = ["s-vt-cab"] }: { pasoMs?: number; hastaMs?: number; excluir?: string[] } = {},
): Promise<GrabacionVT> {
  return page.evaluate(
    async ({ accion: codigo, paso, hasta, fuera }) => {
      const w = window as unknown as { __vtLista: ViewTransition[] };
      const antes = w.__vtLista.length;
      new Function(codigo)();
      const limite = performance.now() + 3000;
      while (w.__vtLista.length === antes && performance.now() < limite) {
        await new Promise<void>((r) => requestAnimationFrame(() => r()));
      }
      if (w.__vtLista.length === antes) return { transiciones: 0, cuadros: [] };
      const t = w.__vtLista[w.__vtLista.length - 1]!;
      try {
        await t.ready;
      } catch {
        return { transiciones: w.__vtLista.length - antes, cuadros: [] };
      }
      const nombre = (pseudo: string) => pseudo.slice(pseudo.indexOf("(") + 1, -1);
      const imagenes = document
        .getAnimations()
        .filter((a) => /^::view-transition-(old|new)\(/.test((a.effect as KeyframeEffect).pseudoElement ?? ""))
        .filter((a) => !fuera.includes(nombre((a.effect as KeyframeEffect).pseudoElement!)));
      const todas = document.getAnimations().filter((a) => ((a.effect as KeyframeEffect).pseudoElement ?? "").startsWith("::view-transition"));
      todas.forEach((a) => a.pause());
      const cuadros: CuadroVT[] = [];
      for (let ms = 0; ms <= hasta; ms += paso) {
        todas.forEach((a) => (a.currentTime = ms));
        const cuadro: CuadroVT = { ms, viejo: {}, nuevo: {} };
        for (const a of imagenes) {
          const pseudo = (a.effect as KeyframeEffect).pseudoElement!;
          const op = Number(getComputedStyle(document.documentElement, pseudo).opacity);
          (pseudo.startsWith("::view-transition-old(") ? cuadro.viejo : cuadro.nuevo)[nombre(pseudo)] = op;
        }
        cuadros.push(cuadro);
      }
      todas.forEach((a) => a.finish());
      await t.finished.catch(() => null);
      return { transiciones: w.__vtLista.length - antes, cuadros };
    },
    { accion, paso: pasoMs, hasta: hastaMs, fuera: excluir },
  );
}

/** Cuadros donde lo viejo y lo nuevo se ven a la vez por encima de `umbral` (máximo de cada lado). */
export function cuadrosMezclados(g: GrabacionVT, umbral = 0.1): CuadroVT[] {
  const max = (o: Record<string, number>) => Math.max(0, ...Object.values(o));
  return g.cuadros.filter((c) => max(c.viejo) > umbral && max(c.nuevo) > umbral);
}

/** Cuánto se ve el título de la página vieja y el de la nueva en una captura (0 = nada, 1 = como en reposo). */
export interface TitulosVisibles {
  /** Momento de la captura (ms desde que la transición está lista; salida 0–2 s, entrada 2–4 s). */
  ms: number;
  viejo: number;
  nuevo: number;
}

/**
 * GOZS-1384 · Mide en PÍXELES lo que ve el usuario al cambiar de sección, con la transición corriendo en vivo
 * (sin pausar). Los tokens se alargan (salida 2 s; la entrada arranca a los 2 s y dura 2 s) y los keyframes de la
 * página quedan solo con opacidad, para que el título no se desplace y las máscaras coincidan.
 * Máscaras: píxeles donde solo el título viejo tiene tinta («solo viejo») y donde solo el nuevo («solo nuevo»),
 * tomados de una captura de cada página en reposo. En cada cuadro, la tinta sobre cada máscara relativa a la de
 * reposo es cuánto se ve cada título. No usa getComputedStyle de los pseudo: WebKit lista animaciones de
 * `::view-transition-old/new(...)` para nombres que no tienen imagen, y la opacidad calculada no dice qué se pinta.
 */
export async function titulosDuranteElCambio(page: Page, href: string, momentos: number[]): Promise<TitulosVisibles[]> {
  const caja = await page.locator("main h1").first().boundingBox();
  if (!caja) throw new Error("sin título");
  const vw = page.viewportSize()!.width;
  // Solo la banda del título: la barra (su ítem activo cambia en vivo) y los botones de cada página quedan afuera.
  const x = Math.max(0, caja.x - 4);
  const clip = { x, y: Math.max(0, caja.y - 6), width: Math.min(vw - x, 420), height: caja.height + 12 };
  // En reposo: ninguna transición de vista en curso (al abrir puede quedar la de loading.tsx → página) y sin
  // animaciones en los elementos de la página. Sin document.getAnimations() mientras corre una transición: en WebKit
  // esa llamada durante una transición con elementos que salen tira abajo la pestaña (lo mismo que react#35336).
  const enReposo = async () => {
    await page
      .waitForFunction(() => {
        const w = window as unknown as { __vtActivas?: number };
        const main = document.querySelector("main");
        return w.__vtActivas === 0 && !!main && !main.getAnimations({ subtree: true }).some((a) => a.playState === "running");
      }, undefined, { timeout: 15_000 })
      .catch((e) => {
        throw new Error("titulosDuranteElCambio: la página no queda en reposo (¿falta registrarTransiciones?). " + e);
      });
    return page.screenshot({ clip, scale: "css", animations: "allow" });
  };
  const refViejo = await enReposo();

  await page.addStyleTag({
    content: `:root:has(.theme-studio[data-v3]) { --s-vt-sale: 2000ms !important; --s-vt-entra: 2000ms !important; }
      @keyframes s-vt-sale-y { to { opacity: 0; } } @keyframes s-vt-entra-y { from { opacity: 0; } }`,
  });
  // Reloj: desde que la transición está lista (ready), con performance.now().
  await page.evaluate(async (destino) => {
    const w = window as unknown as { __vtLista: ViewTransition[]; __vtCero?: number };
    const antes = w.__vtLista.length;
    const barra = Array.from(document.querySelectorAll(".s-lado, .s-abajo")).find((e) => getComputedStyle(e).display !== "none")!;
    (barra.querySelector(`a[href="${destino}"]`) as HTMLElement).click();
    while (w.__vtLista.length === antes) await new Promise((r) => requestAnimationFrame(r));
    await w.__vtLista.at(-1)!.ready;
    w.__vtCero = performance.now();
  }, href);

  const reloj = () => page.evaluate(() => performance.now() - (window as unknown as { __vtCero: number }).__vtCero);
  const cuadros: { ms: number; png: Buffer }[] = [];
  for (const m of momentos) {
    await page.waitForFunction((objetivo) => performance.now() - (window as unknown as { __vtCero: number }).__vtCero >= objetivo, m);
    const antes = await reloj();
    const png = await page.screenshot({ clip, scale: "css", animations: "allow" });
    const despues = await reloj();
    cuadros.push({ ms: Math.round((antes + despues) / 2), png });
  }
  const refNuevo = await enReposo();

  const lienzo = await page.context().newPage();
  try {
    return await lienzo.evaluate(
      async ({ viejo, nuevo, frames }) => {
        const luz = async (b64: string) => {
          const img = new Image();
          img.src = `data:image/png;base64,${b64}`;
          await img.decode();
          const c = document.createElement("canvas");
          c.width = img.width;
          c.height = img.height;
          const ctx = c.getContext("2d")!;
          ctx.drawImage(img, 0, 0);
          const d = ctx.getImageData(0, 0, c.width, c.height).data;
          const l = new Float32Array(d.length / 4);
          for (let i = 0; i < l.length; i++) l[i] = 0.2126 * d[i * 4]! + 0.7152 * d[i * 4 + 1]! + 0.0722 * d[i * 4 + 2]!;
          return l;
        };
        const lv = await luz(viejo);
        const ln = await luz(nuevo);
        const fondo = Array.from(lv).sort((a, b) => a - b)[Math.floor(lv.length / 2)]!;
        const tinta = (l: Float32Array, i: number) => Math.abs(l[i]! - fondo);
        const soloViejo: number[] = [];
        const soloNuevo: number[] = [];
        for (let i = 0; i < lv.length; i++) {
          if (tinta(lv, i) > 60 && tinta(ln, i) < 12) soloViejo.push(i);
          if (tinta(ln, i) > 60 && tinta(lv, i) < 12) soloNuevo.push(i);
        }
        const cuanto = (l: Float32Array, ref: Float32Array, mascara: number[]) => {
          let f = 0;
          let r = 0;
          for (const i of mascara) {
            f += tinta(l, i);
            r += tinta(ref, i);
          }
          return r ? f / r : 0;
        };
        const out = [];
        for (const fr of frames) {
          const l = await luz(fr.png);
          out.push({ ms: fr.ms, viejo: cuanto(l, lv, soloViejo), nuevo: cuanto(l, ln, soloNuevo) });
        }
        return out;
      },
      {
        viejo: refViejo.toString("base64"),
        nuevo: refNuevo.toString("base64"),
        frames: cuadros.map((c) => ({ ms: c.ms, png: c.png.toString("base64") })),
      },
    );
  } finally {
    await lienzo.close();
  }
}
