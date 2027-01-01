import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuditoriaCambio, Database, Json } from "@/types/database.types";
import { fechaCorta, fechaHora } from "@/lib/fechas-ar";
import { formatearDinero } from "@/lib/formato";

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
  // Equipo · acceso por persona: cambios de rol y de finanzas de alguien del equipo (con su fecha de fin).
  organizacion_miembros: "Equipo",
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

/** Metadatos de la fila: el registro ya dice cuándo pasó; ni el id de la fila ni el del precio aplicado le dicen nada al coach. */
const CAMPOS_OCULTOS = new Set(["id", "precio_id", "created_at", "updated_at"]);
/** Campos con plata (GOZS-1724): «$32.000», no «32000». */
const CAMPO_DINERO = /(?:^|_)(?:precio|monto|arancel|importe|descuento)(?:_|$)/i;

function comoTexto(campo: string, valor: Json | undefined, nombres: NombresPorId): string {
  if (valor === undefined || valor === null || (Array.isArray(valor) && valor.length === 0)) return "—";
  if (typeof valor === "string" && /_(?:id|por)$/i.test(campo)) return nombres.get(valor) ?? SIN_NOMBRE;
  if (CAMPO_DINERO.test(campo) && !/_(?:id|por)$/i.test(campo) && valor !== "" && Number.isFinite(Number(valor)) && typeof valor !== "boolean") {
    return formatearDinero(Number(valor));
  }
  if (typeof valor === "string" && /^\d{4}-\d{2}-\d{2}$/.test(valor)) return fechaCorta(valor);
  if (typeof valor === "string" && /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?$/.test(valor)) return fechaHora(valor);
  if (typeof valor === "boolean") return valor ? "Sí" : "No";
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
    .filter((campo) => !CAMPOS_OCULTOS.has(campo) && JSON.stringify(antes[campo] ?? null) !== JSON.stringify(despues[campo] ?? null))
    .map((campo) => ({ campo, antes: comoTexto(campo, antes[campo], nombres), despues: comoTexto(campo, despues[campo], nombres) }))
    // Un campo vacío antes y después (p. ej. `tags: []` en un alta) no es un cambio.
    .filter((c) => c.antes !== c.despues)
    .slice(0, MAX_CAMPOS);
}

/** Nombre legible de un campo para el coach: sin sufijo `_id`, sin guiones bajos, en mayúscula de oración. */
const NOMBRES_CAMPO: Record<string, string> = {
  perfil_id: "Persona",
  ve_finanzas: "Ve finanzas",
  ve_finanzas_hasta: "Ve finanzas hasta",
  plan_membresia_id: "Plan",
  vigente_desde: "Vigente desde",
  limite_semanal: "Clases por semana",
  duracion_meses: "Duración (meses)",
  cantidad_actividades: "Actividades",
};

export function nombreCampoLegible(campo: string): string {
  if (NOMBRES_CAMPO[campo]) return NOMBRES_CAMPO[campo];
  const base = campo.replace(/_id$/i, "").replace(/_/g, " ").trim();
  if (!base) return campo;
  return base.charAt(0).toUpperCase() + base.slice(1).toLowerCase();
}
