// Tipos de scripts/replica-anonimizada-prod-dev.mjs (allowJs está desactivado).

type Filas = Array<Record<string, unknown>>;
type Consultar = (sql: string) => Promise<unknown[]>;

export interface ColumnaMeta {
  table_schema: string;
  table_name: string;
  column_name: string;
  data_type: string;
  is_generated?: string;
  identity_generation?: string | null;
}

export interface PlanReplica {
  tablas: string[];
  /** Tablas de TABLAS que existen en dev; se vacían todas aunque prod no las tenga (GOZS-1763). */
  vaciar: string[];
  omitidas: string[];
  columnas: Record<string, string[]>;
  columnasSoloProd: string[];
  columnasAuth: string[];
  pk: Record<string, string[]>;
  conteosProd: Array<{ tabla: string; n: number | string }>;
}

export interface Verificacion {
  ok: boolean;
  conteos: Array<{ tabla: string; prod: number; dev: number }>;
  conteosDistintos: Array<{ tabla: string; prod: number; dev: number }>;
  huerfanas: Array<{ fk: string; n: number | string }>;
  coincidenciasPii: string[];
  huellas: Array<{ tabla: string; n: number | string; md5: string }>;
  omitidas: string[];
  columnasSoloProd: string[];
}

export interface Clientes {
  leerProd: Consultar;
  consultarDev: Consultar;
}

export const PROYECTO_DEV: "twxlqjjyyuftcpmipitp";
export const PROYECTO_PRODUCCION: "ccchaswmjffcrgorqlpv";
export const DOMINIO_ANON: string;
export const ANONIMIZAR: Record<string, Record<string, string>>;
export const CONSERVAR: Record<string, string[]>;
export const AUTH_COLUMNAS: Record<string, string>;

export function validarProyectoDev(ref: string | undefined): string;
export function soloLectura(sql: string): string;
export function semillaFila(fila: Record<string, unknown>): string;
export function valorAnonimo(tipo: string, clave: string, semilla: string, original: unknown): unknown;
export function anonimizarFila(tabla: string, fila: Record<string, unknown>): Record<string, unknown>;
export function anonimizarUsuarioAuth(fila: Record<string, unknown>): Record<string, unknown>;
export function columnasSinClasificar(columnasProd: ColumnaMeta[], tablas: string[]): string[];
export function sqlConteos(tablas: string[], conAuth?: boolean): string;
export function sqlLeerPagina(tabla: string, pk: string[], offset: number, limite?: number): string;
export function sqlLeerAuth(columnas: string[], offset: number, limite?: number): string;
export function sqlVaciarDev(tablas: string[]): string;
export function sqlInsertarLote(esquemaTabla: string, columnas: string[], filas: Filas): string;
export function sqlReconciliarDerivados(): string;
export function sqlFijarPassword(password: string): string;
export function sqlFkHuerfanas(fks: Array<{ hijo: string; padre: string; cols: string[]; pcols: string[]; nombre: string }>): string;
export function sqlHuellas(tablas: string[], columnasAuth: string[]): string;
export function planificar(clientes: Clientes): Promise<PlanReplica>;
export function replicar(opciones: Clientes & { passwordDev?: string; log?: (m: string) => void }): Promise<Verificacion>;
export function verificar(opciones: Clientes & { plan?: PlanReplica }): Promise<Verificacion>;
export function errorSinDatos(texto: string): string;
export function crearClientes(opciones: { accessToken: string | undefined; fetchImpl?: typeof fetch }): Clientes;
export function parsearArgs(argv: string[]): { modo: "plan" | "execute" | "verify" };
export function main(argv?: string[], env?: Record<string, string | undefined>): Promise<PlanReplica | Verificacion>;
