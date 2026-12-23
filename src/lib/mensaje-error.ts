import { reportarErrorAppDiferido } from "@/lib/reportar-error-app-diferido";

/** Códigos con los que las RPC levantan errores de negocio: su mensaje ya está escrito para el coach. */
const CODIGO_DE_NEGOCIO = /^(GZ\d+|42501|P0002)$/;

/** Rastros de un error de red, de Postgres, de PostgREST o de JavaScript: no se le muestran a nadie. */
const TECNICO =
  /\b(?:fetch|network\w*|load failed|failed|violates|duplicate|syntax|column|relation|function|schema|permission|denied|jwt|pgrst\w*|null|undefined|rpc|supabase|time(?:d )?out|unexpected|cannot|is not|does not|not found|invalid|connection|refused|aborted|unavailable|server|row-level)\b|[a-z]_[a-z]/i;

/**
 * Texto de un error para mostrar en Studio. Los mensajes de negocio (de la base o de una validación propia)
 * pasan tal cual; lo técnico se cambia por `humano` («No pudimos…») y el detalle va a `errores_app`.
 * Un `Error` con `cause` ya trae su texto para el coach: se muestra ese y se reporta la causa.
 */
export function mensajeDeError(error: unknown, humano: string, contexto: string): string {
  const e = (typeof error === "object" && error !== null ? error : {}) as { code?: string; message?: string; cause?: unknown };
  const texto = typeof error === "string" ? error.trim() : (e.message?.trim() ?? "");
  const deNegocio = texto !== "" && ("code" in e ? CODIGO_DE_NEGOCIO.test(e.code ?? "") : typeof error === "string" || error instanceof Error) && !TECNICO.test(texto);
  const mensaje = deNegocio ? texto : humano;
  if (!deNegocio || e.cause) {
    void reportarErrorAppDiferido({ contexto, mensajeHumano: mensaje, error: e.cause ?? error });
  }
  return mensaje;
}
