// Tipos de scripts/replica-anonimizada-prod-dev.mjs (allowJs está desactivado).

export type Fila = Record<string, unknown>;
export type Regla =
  | "conservar" | "texto" | "reemplazar" | "json_vacio" | "json_reemplazar" | "email" | "nombre"
  | "nombre_preferido" | "telefono" | "peso" | "nulo" | "secreto";

export interface Columna {
  nombre: string;
  tipo: string;
  generada: boolean;
  pk: number;
}

export interface UsuarioAuth {
  id: string;
  email: string | null;
  created_at?: string;
  email_confirmed_at?: string | null;
  last_sign_in_at?: string | null;
}

export interface Fuga {
  tabla: string;
  columna: string;
  id: unknown;
  tipo: string;
}

export interface Identidad {
  email: string;
  nombre: string;
  preferido: string;
  telefono: string | null;
}

export interface Pii {
  entradas: Array<{ tipo: string; real: string; reemplazo: string }>;
  regex: RegExp | null;
}

export interface Cuentas {
  admin?: string;
  coach?: string;
  alumno?: string;
}

export interface ClienteProd {
  leer(query: string): Promise<any[]>;
}

export interface ClienteDev {
  sql(query: string): Promise<any[]>;
  fijarPassword(id: string, password: string): Promise<void>;
}

export interface ResumenReplica {
  ejecutado: boolean;
  conteosProd: Record<string, number>;
  conteosDev?: Record<string, number>;
  usuariosAuth: number;
  cuentasPrueba: Record<string, { id: string; email: string }>;
  tablasSoloDev: string[];
  fugas: number;
}

export const PROYECTO_DEV: string;
export const PROYECTO_PRODUCCION: string;
export const DOMINIO_REPLICA: string;
export const TEXTO_ANONIMO: string;
export const REGLAS: Record<string, Record<string, Regla>>;
export const SQL_COLUMNAS: string;
export const SQL_USUARIOS_AUTH: string;
export const SQL_MAILS_NO_REPLICA: string;

export function validarServiceKeyDev(clave: string | undefined): void;
export function validarPassword(password: string | undefined): string;
export function parsearArgs(argv: string[]): { ejecutar: boolean; cuentas: Cuentas };
export function tipoColumna(dataType: string): "texto" | "json" | "arreglo" | "enum" | "otro";
export function columnasSinRegla(columnas: Record<string, Columna[]>, reglas?: Record<string, Record<string, Regla>>): string[];
export function agruparColumnas(filas: Fila[]): Record<string, Columna[]>;
export function elegirCuentasPrueba(tablas: Record<string, Fila[]>, cuentas?: Cuentas): Required<Cuentas>;
export function construirIdentidades(perfiles: Fila[], usuariosAuth: UsuarioAuth[], cuentasPrueba: Cuentas): Map<string, Identidad>;
export function construirPii(perfiles: Fila[], usuariosAuth: UsuarioAuth[], identidades: Map<string, Identidad>): Pii;
export function reemplazarPii(texto: string, pii: Pii): string;
export function anonimizarPeso(valor: unknown, id: unknown): number | null | undefined;
export function anonimizarTablas(
  tablas: Record<string, Fila[]>,
  opciones: { pii: Pii; identidades: Map<string, Identidad>; reglas?: Record<string, Record<string, Regla>> }
): Record<string, Fila[]>;
export function construirUsuariosAuth(usuariosAuth: UsuarioAuth[], identidades: Map<string, Identidad>): UsuarioAuth[];
export function buscarFugas(
  tablas: Record<string, Fila[]>,
  usuariosAuth: UsuarioAuth[],
  pii: Pii,
  reglas?: Record<string, Record<string, Regla>>
): Fuga[];
export function identificador(nombre: string): string;
export function sqlPagina(tabla: string, columnas: Columna[], desde: number, cantidad?: number): string;
export function lotes<T>(filas: T[], maxBytes?: number): T[][];
export function sqlInsertarLote(tabla: string, columnas: string[], filas: Fila[]): string;
export function sqlInsertarUsuariosAuth(usuarios: UsuarioAuth[]): string;
export function sqlVaciarDev(tablas: string[]): string;
export function sqlConteos(tablas: string[]): string;
export function crearClienteProd(opciones: { accessToken?: string; fetchImpl?: typeof fetch }): ClienteProd;
export function crearClienteDev(opciones: { accessToken?: string; serviceRoleKey?: string; fetchImpl?: typeof fetch }): ClienteDev;
export function ejecutarReplica(opciones: {
  prod: ClienteProd;
  dev: ClienteDev;
  ejecutar?: boolean;
  cuentas?: Cuentas;
  password?: string;
  log?: (mensaje: string) => void;
}): Promise<ResumenReplica>;
export function main(argv?: string[], env?: Record<string, string | undefined>): Promise<ResumenReplica>;
