import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import { actualizarSnapshotStudioLocal } from "@/lib/studio-snapshot-cache";
import { useInicioStudioSync } from "@/store/use-inicio-studio-sync";

// Cobros · «Cobros por confirmar» (GOZS-1885). El pedido es la fila de `pagos` que informó el alumno
// (20261231274000): nace PENDIENTE y el head coach lo confirma o lo rechaza con las RPC de esa migración.
// La RLS deja leer un pedido sin confirmar solo al alumno y al head coach; la organización la fija la base.

interface ErrorRemoto {
  code?: string;
  message: string;
}

interface Consulta extends PromiseLike<{ data: unknown; error: ErrorRemoto | null }> {
  eq(columna: string, valor: unknown): Consulta;
  not(columna: string, operador: string, valor: unknown): Consulta;
  order(columna: string, opciones?: { ascending?: boolean }): Consulta;
}

/**
 * Lo que este servicio usa del cliente de Supabase. Las columnas del pedido y las tres RPC (20261231274000)
 * todavía no están en los tipos generados (`types/database.types.ts`).
 */
export interface ClientePagosInformados {
  from(tabla: string): { select(columnas: string): Consulta };
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: ErrorRemoto | null }>;
  storage: {
    from(bucket: string): {
      createSignedUrls(
        rutas: string[],
        segundos: number,
      ): PromiseLike<{ data: Array<{ path: string | null; signedUrl: string | null }> | null; error: ErrorRemoto | null }>;
    };
  };
}

export interface PagoPorConfirmar {
  id: string;
  alumnoId: string;
  alumnoNombre: string;
  cobroId: string;
  /** Lo que informó el alumno. */
  monto: number;
  /** Arancel de la cuota hoy: la RPC lo pide para confirmar que nadie la cambió en el medio. */
  arancel: number | null;
  concepto: string | null;
  vencimiento: string | null;
  informadoAt: string;
  comprobantePath: string;
  /** URL firmada del comprobante (bucket privado). null si no se pudo firmar. */
  comprobanteUrl: string | null;
}

export const BUCKET_COMPROBANTES = "comprobantes-pago";
/** Una hora: alcanza para revisar la lista; al recargar se firman de nuevo. */
const SEGUNDOS_URL_COMPROBANTE = 3600;
export const MAX_MOTIVO_RECHAZO = 120;
export const MAX_NOTA_CONFIRMACION = 200;

const COLUMNAS =
  "id, alumno_id, cobro_id, monto, informado_at, comprobante_path, " +
  "cobro:cobros!pagos_cobro_id_fkey(monto, concepto, fecha_vencimiento), " +
  "alumno:perfiles!pagos_alumno_id_fkey(nombre_completo, nombre_preferido)";

async function cliente(c?: ClientePagosInformados): Promise<ClientePagosInformados> {
  return c ?? ((supabaseSiCargado() ?? (await obtenerSupabase())) as unknown as ClientePagosInformados);
}

function comoError(error: ErrorRemoto): Error {
  return Object.assign(new Error(error.message), { code: error.code });
}

function esObjeto(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function uno(v: unknown): Record<string, unknown> | null {
  if (Array.isArray(v)) return esObjeto(v[0]) ? v[0] : null;
  return esObjeto(v) ? v : null;
}

function texto(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v : null;
}

function numero(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

/** Filas de la consulta a pedidos; descarta las que no traen lo mínimo para resolverlas. */
export function leerPagosPorConfirmar(filas: unknown): PagoPorConfirmar[] {
  if (!Array.isArray(filas)) return [];
  const pagos: PagoPorConfirmar[] = [];
  for (const f of filas) {
    if (!esObjeto(f)) continue;
    const id = texto(f.id);
    const alumnoId = texto(f.alumno_id);
    const cobroId = texto(f.cobro_id);
    const monto = numero(f.monto);
    const informadoAt = texto(f.informado_at);
    const comprobantePath = texto(f.comprobante_path);
    if (!id || !alumnoId || !cobroId || monto === null || !informadoAt || !comprobantePath) continue;
    const cobro = uno(f.cobro);
    const alumno = uno(f.alumno);
    pagos.push({
      id,
      alumnoId,
      alumnoNombre: texto(alumno?.nombre_preferido) ?? texto(alumno?.nombre_completo) ?? "Alumno",
      cobroId,
      monto,
      arancel: numero(cobro?.monto),
      concepto: texto(cobro?.concepto),
      vencimiento: texto(cobro?.fecha_vencimiento),
      informadoAt,
      comprobantePath,
      comprobanteUrl: null,
    });
  }
  return pagos;
}

/** Pedidos informados sin resolver que la RLS deja leer a quien llama, del más viejo al más nuevo. */
export async function listarPagosPorConfirmar(c?: ClientePagosInformados): Promise<PagoPorConfirmar[]> {
  const cli = await cliente(c);
  const { data, error } = await cli
    .from("pagos")
    .select(COLUMNAS)
    .eq("estado", "PENDIENTE")
    .not("informado_at", "is", null)
    .order("informado_at", { ascending: true });
  if (error) throw comoError(error);
  const pagos = leerPagosPorConfirmar(data);
  if (pagos.length === 0) return pagos;
  // Sin la foto igual se puede resolver: si la firma falla, el pedido queda sin enlace.
  try {
    const { data: urls } = await cli.storage
      .from(BUCKET_COMPROBANTES)
      .createSignedUrls(
        pagos.map((p) => p.comprobantePath),
        SEGUNDOS_URL_COMPROBANTE,
      );
    const porRuta = new Map((urls ?? []).map((u) => [u.path, u.signedUrl]));
    return pagos.map((p) => ({ ...p, comprobanteUrl: porRuta.get(p.comprobantePath) ?? null }));
  } catch {
    return pagos;
  }
}

/** `confirmar_pago_informado`: cobra el monto informado y deja la cuota pagada. */
export async function confirmarPagoInformado(
  pago: Pick<PagoPorConfirmar, "id" | "arancel">,
  nota: string | null,
  c?: ClientePagosInformados,
): Promise<void> {
  const { error } = await (await cliente(c)).rpc("confirmar_pago_informado", {
    p_pago_id: pago.id,
    p_arancel_visto: pago.arancel,
    p_nota: nota && nota.trim() !== "" ? nota.trim() : null,
  });
  if (error) throw comoError(error);
}

/** `rechazar_pago_informado`: el pedido queda rechazado con un motivo que ve el alumno; la cuota no cambia. */
export async function rechazarPagoInformado(pagoId: string, motivo: string, c?: ClientePagosInformados): Promise<void> {
  const { error } = await (await cliente(c)).rpc("rechazar_pago_informado", {
    p_pago_id: pagoId,
    p_motivo: motivo.trim(),
  });
  if (error) throw comoError(error);
}

/**
 * Un pedido resuelto deja de esperar confirmación: saca su aviso de Inicio › Actividad (en memoria y en la
 * copia local de la cuenta) hasta que el próximo `sync_studio` traiga el bloque de nuevo.
 */
export function quitarAvisoDePagoDeInicio(userId: string | null | undefined, pagoId: string): Promise<boolean> {
  const avisoId = `pago:${pagoId}`;
  const sinAviso = (avisos: unknown[]) =>
    avisos.filter((a) => !(typeof a === "object" && a !== null && (a as { id?: unknown }).id === avisoId));
  const estado = useInicioStudioSync.getState();
  if (userId && estado.userId === userId && estado.actividad) {
    const quedan = sinAviso(estado.actividad.avisos);
    if (quedan.length !== estado.actividad.avisos.length) {
      useInicioStudioSync.setState({ actividad: { avisos: quedan } });
    }
  }
  return actualizarSnapshotStudioLocal(userId, (actual) => {
    const avisos = actual.inicio?.actividad?.avisos;
    if (!avisos) return actual;
    const quedan = sinAviso(avisos);
    if (quedan.length === avisos.length) return actual;
    return { ...actual, inicio: { ...actual.inicio, actividad: { avisos: quedan } } };
  });
}
