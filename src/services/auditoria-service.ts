import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuditoriaCambio, Database, Json } from "@/types/database.types";
import { fechaHora } from "@/lib/fechas-ar";

/**
 * Lectura de `public.auditoria_cambios` (GOZS-723 / PL-11).
 * La tabla la escriben solo triggers/RPC; acá se lee en modo solo lectura y
 * por páginas con `vista_auditoria` (GOZS-1447, keyset por created_at e id).
 * La RPC es SECURITY INVOKER: la política RLS `auditoria_cambios_select_staff`
 * decide qué filas ve cada miembro del staff; este servicio no filtra por rol.
 */

/** Filas por página. El servidor acota cualquier pedido a 1..100. */
export const LIMITE_AUDITORIA = 50;

export type RegistroAuditoria = Pick<
  AuditoriaCambio,
  "id" | "entidad" | "entidad_id" | "accion" | "motivo" | "valores_anteriores" | "valores_nuevos" | "created_at"
> & { autor_nombre: string | null };

export interface FiltroAuditoria {
  entidad?: string;
  accion?: string;
}

/** Posición después de la última fila vista: la devuelve la RPC y se le pasa tal cual. */
export interface CursorAuditoria {
  created_at: string;
  id: string;
}

export interface PaginaAuditoria {
  filas: RegistroAuditoria[];
  siguiente: CursorAuditoria | null;
}

export interface CampoCambiado {
  campo: string;
  antes: string;
  despues: string;
}

const MENSAJE_ERROR = "No pudimos cargar el historial de cambios.";

function esCursor(valor: unknown): valor is CursorAuditoria {
  const c = valor as Partial<CursorAuditoria> | null;
  return Boolean(c) && typeof c?.created_at === "string" && typeof c?.id === "string";
}

/** Pide una página del historial: sin cursor, la más reciente; con cursor, la que sigue a ese punto. */
export async function pedirPaginaAuditoria(
  client: SupabaseClient<Database>,
  filtro: FiltroAuditoria = {},
  cursor: CursorAuditoria | null = null,
  limite: number = LIMITE_AUDITORIA,
): Promise<PaginaAuditoria> {
  const { data, error } = await client.rpc("vista_auditoria", {
    p_cursor: cursor ? { created_at: cursor.created_at, id: cursor.id } : undefined,
    p_limite: limite,
    p_entidad: filtro.entidad,
    p_accion: filtro.accion,
  });
  if (error) throw new Error(MENSAJE_ERROR);
  const pagina = data as { filas?: unknown; siguiente?: unknown } | null;
  if (!pagina || !Array.isArray(pagina.filas)) throw new Error(MENSAJE_ERROR);
  return {
    filas: pagina.filas as RegistroAuditoria[],
    siguiente: esCursor(pagina.siguiente) ? pagina.siguiente : null,
  };
}

export const ENTIDADES_AUDITADAS: Record<string, string> = {
  contrataciones: "Contratación",
  planes_membresia: "Plan",
  conversaciones: "Conversación",
  planes_entrenamiento: "Rutina",
  dias_rutina: "Día de rutina",
  ejercicios_en_rutina: "Ejercicio en rutina",
};

export const ACCIONES_AUDITADAS: Record<string, string> = {
  INSERT: "Alta",
  UPDATE: "Modificación",
  DELETE: "Baja",
  EXTENSION_EXCEPCIONAL: "Extensión excepcional",
  TRANSFERENCIA_RESPONSABLE: "Transferencia de responsable",
};

/** Normaliza query params: solo acepta entidades/acciones conocidas; el resto se ignora. */
export function normalizarFiltroAuditoria(params: { entidad?: string; accion?: string } = {}): FiltroAuditoria {
  return {
    entidad: params.entidad && Object.hasOwn(ENTIDADES_AUDITADAS, params.entidad) ? params.entidad : undefined,
    accion: params.accion && Object.hasOwn(ACCIONES_AUDITADAS, params.accion) ? params.accion : undefined,
  };
}

const MAX_CAMPOS = 6;
const MAX_LARGO_VALOR = 60;

/** Lo que se lee cuando un id no está entre lo ya cargado (por ejemplo, alguien que ya no está en el equipo). */
export const SIN_NOMBRE = "Nombre no disponible";
const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi;

/** Nombre de cada persona, rutina o ejercicio por su id. */
export type NombresPorId = ReadonlyMap<string, string>;

function comoTexto(campo: string, valor: Json | undefined, nombres: NombresPorId): string {
  if (valor === undefined || valor === null) return "—";
  if (typeof valor === "string" && /_(?:id|por)$/i.test(campo)) return nombres.get(valor) ?? SIN_NOMBRE;
  if (typeof valor === "string" && /^\d{4}-\d{2}-\d{2}(?:T[\d:.]+(?:Z|[+-]\d{2}:?\d{2}))?$/.test(valor)) return fechaHora(valor);
  const texto = (typeof valor === "string" ? valor : JSON.stringify(valor)).replace(UUID, (id) => nombres.get(id) ?? SIN_NOMBRE);
  return texto.length > MAX_LARGO_VALOR ? `${texto.slice(0, MAX_LARGO_VALOR - 1)}…` : texto;
}

function comoObjeto(valor: Json | null): Record<string, Json | undefined> {
  return valor && typeof valor === "object" && !Array.isArray(valor) ? valor : {};
}

/**
 * Resumen acotado de los campos que cambiaron entre `valores_anteriores` y `valores_nuevos`. Los ids se escriben
 * con su nombre y ni el `id` de la propia fila ni el del precio aplicado se
 * muestran: no le dicen nada al coach.
 */
export function resumirCambio(anteriores: Json | null, nuevos: Json | null, nombres: NombresPorId = new Map()): CampoCambiado[] {
  const antes = comoObjeto(anteriores);
  const despues = comoObjeto(nuevos);
  const campos = Array.from(new Set([...Object.keys(antes), ...Object.keys(despues)]));
  return campos
    .filter((campo) => campo !== "id" && campo !== "precio_id" && JSON.stringify(antes[campo] ?? null) !== JSON.stringify(despues[campo] ?? null))
    .slice(0, MAX_CAMPOS)
    .map((campo) => ({ campo, antes: comoTexto(campo, antes[campo], nombres), despues: comoTexto(campo, despues[campo], nombres) }));
}

/** Nombre legible de un campo para el coach: sin sufijo `_id`, sin guiones bajos, en mayúscula de oración. */
export function nombreCampoLegible(campo: string): string {
  const base = campo.replace(/_id$/i, "").replace(/_/g, " ").trim();
  if (!base) return campo;
  return base.charAt(0).toUpperCase() + base.slice(1).toLowerCase();
}
