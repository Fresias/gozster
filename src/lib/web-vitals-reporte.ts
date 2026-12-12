// GOZS-1436 (T-03): Web Vitals de usuarios reales a `public.web_vitals` (DEC-4: registro propio).
// Sin user_id ni ningún dato personal: solo superficie, ruta normalizada (sin query ni ids),
// métrica, valor, rating, tipo de navegación y SHA del build.
// Best-effort: si el destino falla, se descarta. Nunca reintenta ni pasa por la cola offline de Athlete.

export type SuperficieVitals = "studio" | "athlete";

const METRICAS = new Set(["LCP", "INP", "TTFB", "CLS"]);
const MAX_LOTE = 20;
const MAX_RUTA = 200;

/** Lo que se lee de un `Metric` de `next/web-vitals` (el tipo no viene publicado). */
export interface MetricaVitals {
  name: string;
  value: number;
  rating?: string;
  navigationType?: string;
  /** Con `reportSoftNavs`, la URL de la navegación a la que pertenece la métrica. */
  navigationURL?: string;
}

export interface FilaWebVitals {
  superficie: SuperficieVitals;
  ruta: string;
  metrica: string;
  valor: number;
  rating: string | null;
  tipo_navegacion: string | null;
  build_sha: string | null;
}

export interface DepsReporteVitals {
  fetch: typeof fetch;
  supabaseUrl: string;
  anonKey: string;
  buildSha: string;
  /** Access token de la sesión actual (o null sin sesión). */
  obtenerToken: () => Promise<string | null>;
  estaOnline: () => boolean;
}

// Segmentos que identifican a alguien o algo: uuid, números y tokens largos con dígitos.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function esId(segmento: string): boolean {
  return UUID_RE.test(segmento) || /^\d+$/.test(segmento) || (segmento.length >= 16 && /\d/.test(segmento));
}

/** Superficie y ruta sin query, hash ni ids; null fuera de Studio y Athlete. */
export function normalizarRutaVitals(url: string): { superficie: SuperficieVitals; ruta: string } | null {
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    return null;
  }
  const segmentos = pathname.split("/").filter(Boolean);
  const superficie = segmentos[0];
  if (superficie !== "studio" && superficie !== "athlete") return null;
  const ruta = `/${segmentos.map((s) => (esId(s) ? ":id" : s)).join("/")}`.slice(0, MAX_RUTA);
  return { superficie, ruta };
}

function aFila(m: MetricaVitals, urlActual: string, buildSha: string): FilaWebVitals | null {
  if (!METRICAS.has(m.name) || typeof m.value !== "number" || !Number.isFinite(m.value) || m.value < 0) {
    return null;
  }
  const destino = normalizarRutaVitals(m.navigationURL || urlActual);
  if (!destino) return null;
  return {
    superficie: destino.superficie,
    ruta: destino.ruta,
    metrica: m.name,
    valor: Math.round(m.value * 1000) / 1000,
    rating: typeof m.rating === "string" ? m.rating : null,
    tipo_navegacion: typeof m.navigationType === "string" ? m.navigationType.slice(0, 32) : null,
    build_sha: buildSha ? buildSha.slice(0, 64) : null,
  };
}

export function crearReporteWebVitals(deps: DepsReporteVitals) {
  let lote: FilaWebVitals[] = [];
  let token: string | null = null;

  /**
   * Envía el lote en un solo POST con `keepalive` (sobrevive al cierre de la pestaña).
   * Síncrono a propósito: se llama desde `pagehide`/`visibilitychange`. El lote se vacía antes de
   * enviar, así que un fallo no deja nada para reintentar.
   */
  function enviar(): void {
    if (lote.length === 0) return;
    const filas = lote;
    lote = [];
    if (!token || !deps.estaOnline()) return;
    try {
      void deps
        .fetch(`${deps.supabaseUrl}/rest/v1/web_vitals`, {
          method: "POST",
          keepalive: true,
          headers: {
            apikey: deps.anonKey,
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            Prefer: "return=minimal",
          },
          body: JSON.stringify(filas),
        })
        .catch(() => {});
    } catch {
      // Best-effort: un fallo del reporte nunca llega a la UI.
    }
  }

  async function registrar(m: MetricaVitals, urlActual: string): Promise<void> {
    const fila = aFila(m, urlActual, deps.buildSha);
    if (!fila) return;
    try {
      token = await deps.obtenerToken();
    } catch {
      token = null;
    }
    lote.push(fila);
    if (lote.length >= MAX_LOTE) enviar();
  }

  return { registrar, enviar };
}
