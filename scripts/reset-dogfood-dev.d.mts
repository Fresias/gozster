// Tipos de scripts/reset-dogfood-dev.mjs (allowJs está desactivado).

export interface ResultadoSql {
  coach_id: string;
  alumnos: string[];
  tablas: Record<string, number>;
  ejecutado: boolean;
}

export interface ResumenReset extends ResultadoSql {
  usuariosAuthBorrados: string[];
}

export interface OpcionesReset {
  projectRef: string | undefined;
  coachEmail: string | undefined;
  ejecutar?: boolean;
  consultarSql(sql: string): Promise<ResultadoSql>;
  borrarUsuarioAuth(id: string): Promise<void>;
}

export const PROYECTO_DEV: "cutvhrxgrwwfntetdsdo";
export const PROYECTO_PRODUCCION: "infyzltyhhzawjwgezed";
export const TABLAS_PROTEGIDAS: string[];
export function validarProyecto(ref: string | undefined): string;
export function validarEmailCoach(email: string | undefined): string;
export function validarServiceKey(clave: string | undefined, ref: string): void;
export function construirSql(opciones: { coachEmail: string | undefined; ejecutar: boolean }): string;
export function ejecutarReset(opciones: OpcionesReset): Promise<ResumenReset>;
export function parsearArgs(
  argv: string[],
  env?: Record<string, string | undefined>
): { ejecutar: boolean; projectRef: string | undefined; coachEmail: string | undefined };
export function crearClientesSupabase(opciones: {
  projectRef: string | undefined;
  accessToken?: string;
  serviceRoleKey?: string;
  fetchImpl?: typeof fetch;
}): Pick<OpcionesReset, "consultarSql" | "borrarUsuarioAuth">;
export function main(argv?: string[], env?: Record<string, string | undefined>): Promise<ResumenReset>;
