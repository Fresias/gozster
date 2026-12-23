import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

/**
 * GOZS-1444 (T-20, ADR-006): con `cacheComponents`, Studio se sirve con un armazón prerenderizado
 * (desde el CDN) y los datos del entrenador llegan por streaming dentro de `<Suspense>`.
 *
 * Escenario trampa (R-01): ese armazón es UN archivo del build que se le entrega a cualquier
 * entrenador. Si se prerenderizara con datos (de quien corrió el build o del primer visitante),
 * todos verían los de esa persona. Este spec inspecciona el resultado real de `next build` en
 * `.next`: el gate corre `npm run build` antes de `npm test`, así que en el gate siempre hay build.
 * El job de tests unitarios de CI no compila: ahí este bloque no corre (pendiente: sumarlo al job de
 * build, que es arnés protegido). El E2E `studio-shell-estatico-gozs-1444.e2e.ts` cubre lo mismo
 * sobre `next start` con dos entrenadores.
 */

const RAIZ = path.resolve(__dirname, "../..");
const NEXT_DIR = path.join(RAIZ, ".next");
const MANIFIESTO = path.join(NEXT_DIR, "prerender-manifest.json");
const hayBuild = fs.existsSync(MANIFIESTO);

/** Rutas de Studio que tienen que salir parcialmente prerenderizadas (armazón + stream). */
const RUTAS_STUDIO = [
  "/studio",
  "/studio/agenda",
  "/studio/auditoria",
  "/studio/cobros",
  "/studio/dashboard",
  "/studio/ingresos",
  "/studio/ranking-funcional",
  "/studio/rutinas",
] as const;

/** Secciones cuyo contenido depende del entrenador: el armazón trae su esqueleto, no sus datos. */
const CON_ESQUELETO: ReadonlyArray<[ruta: string, testId: string]> = [
  ["/studio/agenda", "studio-loading-skeleton"],
  // Con título propio, el armazón ya lleva el encabezado real de la sección (`ArmazonCargando`).
  ["/studio/ranking-funcional", "seccion-armazon-cargando"],
];
/**
 * GOZS-1554 (ADR-007 T06b): secciones local-first. El armazón trae un marcador neutro, no el esqueleto:
 * en una recarga con snapshot el directorio lo reemplaza antes del primer cuadro, y el esqueleto queda
 * para la primera visita sin snapshot (lo monta el navegador al confirmar que no hay copia local).
 */
const CON_CARGA_LOCAL = ["/studio", "/studio/auditoria", "/studio/cobros"];

type RutaPrerender = { renderingMode?: string; experimentalPPR?: boolean };

function leerManifiesto(): Record<string, RutaPrerender> {
  return (JSON.parse(fs.readFileSync(MANIFIESTO, "utf8")) as { routes: Record<string, RutaPrerender> }).routes;
}

function htmlPrerenderizado(ruta: string): string {
  const archivo = path.join(NEXT_DIR, "server", "app", `${ruta.slice(1)}.html`);
  expect(fs.existsSync(archivo), `${ruta}: falta el armazón prerenderizado (${path.relative(RAIZ, archivo)})`).toBe(true);
  return fs.readFileSync(archivo, "utf8");
}

// Lo que identificaría a una persona o a sus alumnos si se colara en el armazón.
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/g;
// Literal fijo del menú de cuenta mientras no hay sesión hidratada (`studio-shell.tsx`: `userEmail ||
// "coach@gozster.ar"`): es el mismo texto para todos, no el email de nadie.
const EMAILS_PERMITIDOS_EN_ARMAZON = new Set(["coach@gozster.ar"]);
const emailsReales = (html: string) => (html.match(EMAIL) ?? []).filter((e) => !EMAILS_PERMITIDOS_EN_ARMAZON.has(e));
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
// Claves del dataset de Studio (`DatosStudio`, perfiles y alumnos) serializadas en el payload RSC.
const CLAVES_DE_DATOS = /\\?"(coachName|userId|nombre_completo|email|telefono|alumnos|cobros|pagos|registros)\\?"\s*:/;

// Lee el resultado de `next build`: sin `.next` (job de tests unitarios de CI, que no compila) no hay
// nada que inspeccionar. En el gate (`typecheck && build && test`) siempre hay build y corre.
describe.runIf(hayBuild)("GOZS-1444: el armazón prerenderizado de Studio no trae datos de nadie", () => { // harness-allow: inspecciona .next; el gate compila antes de testear, el job unitario de CI no compila
  it("GIVEN npm run build WHEN termina THEN cada ruta de Studio figura como parcialmente prerenderizada", () => {
    const rutas = leerManifiesto();
    const noParciales = RUTAS_STUDIO.filter((r) => rutas[r]?.renderingMode !== "PARTIALLY_STATIC");
    expect(noParciales, "rutas de Studio sin armazón prerenderizado (PPR)").toEqual([]);
  });

  it.each(RUTAS_STUDIO)("GIVEN el armazón de %s THEN trae la navegación de Studio y ningún dato personal", (ruta) => {
    const html = htmlPrerenderizado(ruta);
    // El armazón es la app de Studio de verdad, no un documento vacío.
    expect(html).toContain('aria-label="Navegación Coach Studio"');
    // Ni emails, ni identificadores, ni claves del dataset del entrenador o de sus alumnos.
    expect(emailsReales(html)).toEqual([]);
    expect(html.match(UUID)?.[0] ?? null).toBeNull();
    expect(html.match(CLAVES_DE_DATOS)?.[0] ?? null).toBeNull();
  });

  it.each(CON_ESQUELETO)(
    "GIVEN un F5 en %s WHEN llega el primer byte THEN el armazón ya trae el esqueleto de la sección",
    (ruta, testId) => {
      expect(htmlPrerenderizado(ruta)).toContain(`data-testid="${testId}"`);
    },
  );

  it.each(CON_CARGA_LOCAL)(
    "GIVEN un F5 en %s WHEN llega el primer byte THEN el armazón trae el marcador de carga local y no el esqueleto",
    (ruta) => {
      const html = htmlPrerenderizado(ruta);
      expect(html).toContain('data-testid="studio-carga-local"');
      expect(html).not.toContain('data-testid="studio-loading-skeleton"');
    },
  );
});

vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn(() => ({
    auth: {
      getClaims: vi.fn(async () => ({ data: null, error: null })),
      getUser: vi.fn(async () => ({ data: { user: null }, error: null })),
    },
    from: vi.fn(),
  })),
}));

describe("GOZS-1444: sin sesión no se entrega el armazón", () => {
  it("GIVEN un usuario sin sesión WHEN pide /studio o una sección THEN proxy.ts lo manda a /login", async () => {
    const { proxy, config } = await import("@/proxy");
    for (const ruta of ["/studio", "/studio/agenda", "/studio/cobros"]) {
      const res = await proxy(new NextRequest(`https://gozster.com${ruta}`));
      expect(res.status, ruta).toBe(307);
      expect(new URL(res.headers.get("location") ?? "").pathname, ruta).toBe("/login");
    }
    // El proxy corre antes que la caché del armazón: Studio está en su matcher.
    expect(JSON.stringify(config.matcher)).toMatch(/studio/);
  });
});
