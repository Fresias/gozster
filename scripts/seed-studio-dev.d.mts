// Tipos de scripts/seed-studio-dev.mjs (allowJs está desactivado).

export interface UsuarioSeed {
  id: string;
  email: string;
  rol: "ADMIN" | "ENTRENADOR" | "ALUMNO";
  nombre: string;
  sexo: "M" | "F" | null;
  peso: number | null;
}

export interface EjercicioCatalogo {
  id: string;
  usa_barra: boolean;
}

export type Fila = Record<string, unknown> & { id: string };

export interface PlanSeed {
  perfiles: Fila[];
  miembros: Array<{ perfil_id: string; rol: "HEAD_COACH" | "COACH" | "ALUMNO" }>;
  tablas: Array<{ tabla: string; filas: Fila[] }>;
}

export interface ResumenSiembra {
  modo: "sembrar";
  ejecutado: boolean;
  plan: Record<string, number>;
  usuariosNuevos: number;
  usuariosExistentes: number;
  insertadas?: Record<string, number>;
}

export interface ResumenBorrado {
  modo: "borrar";
  tablas: Record<string, number>;
  usuarios: number;
  ejecutado: boolean;
}

export type ConsultarSql = (sql: string) => Promise<any>;
export type CrearUsuarioAuth = (usuario: UsuarioSeed & { organizacionId: string }) => Promise<void>;

export const PROYECTO_DEV: "twxlqjjyyuftcpmipitp";
export const PROYECTO_PRODUCCION: "ccchaswmjffcrgorqlpv";
export const PREFIJO_ID: "5eed1913";
export const DOMINIO_EMAIL: string;
export const ORG_SLUG: string;
export const ORG_NOMBRE: string;
export const ORG_ID: string;
export const SEMILLA: number;
export const CANTIDAD_ALUMNOS: number;
export const ALUMNOS_CON_RUTINA: number;
export const CANTIDAD_EJERCICIOS: number;
export const SIN_SEXO: number[];
export const SIN_PESO: number[];
export const DOLORES: Array<{ alumno: number; zona: string; eva: number; severidad: string; momento: string; dias: number }>;
export const CON_CUESTIONARIO: number[];
export const ALUMNO_INACTIVO: number;
export const MARCA_EMPATADA: number[];

export function validarProyecto(ref: string | undefined): string;
export function idSeed(clave: string): string;
export function crearPrng(semilla?: number): () => number;
export function casoCobro(i: number): "COBRADO" | "POR_COBRAR" | "POR_CONFIRMAR" | "VENCIDO" | "SIN_COBRO_INICIAL" | "SIN_CONTRATACION";
export function construirUsuarios(): { staff: UsuarioSeed[]; alumnos: UsuarioSeed[]; todos: UsuarioSeed[] };
export function construirPlan(opciones: { hoy: string; ejercicios: EjercicioCatalogo[] }): PlanSeed;
export function construirSqlLectura(): string;
export function construirSqlOrg(): string;
export function construirSqlSiembra(plan: PlanSeed): string;
export function construirSqlBorrado(opciones: { ejecutar: boolean }): string;
export function ejecutarSiembra(opciones: {
  projectRef: string | undefined;
  ejecutar?: boolean;
  hoy: string;
  consultarSql: ConsultarSql;
  crearUsuarioAuth: CrearUsuarioAuth;
}): Promise<ResumenSiembra>;
export function ejecutarBorrado(opciones: {
  projectRef: string | undefined;
  ejecutar?: boolean;
  consultarSql: ConsultarSql;
}): Promise<ResumenBorrado>;
export function parsearArgs(
  argv: string[],
  env?: Record<string, string | undefined>
): { ejecutar: boolean; borrar: boolean; projectRef: string | undefined; hoy: string | undefined };
export function crearClientesSupabase(opciones: {
  projectRef: string | undefined;
  accessToken?: string;
  serviceRoleKey?: string;
  password?: string;
  fetchImpl?: typeof fetch;
}): { consultarSql: ConsultarSql; crearUsuarioAuth: CrearUsuarioAuth };
export function main(argv?: string[], env?: Record<string, string | undefined>): Promise<ResumenSiembra | ResumenBorrado>;
