// Tipos de scripts/seed-escala-dev.mjs (allowJs está desactivado).

export interface ResultadoSiembra {
  modo: "siembra";
  ejecutado: boolean;
  ya_sembrados: number;
  plan: Record<string, number>;
  coach_id?: string;
  alumno_muestra_id?: string;
}

export interface ResultadoReset {
  modo: "reset";
  ejecutado: boolean;
  tablas: Record<string, number>;
  usuarios_marcados_restantes: number;
}

export type Resultado = ResultadoSiembra | ResultadoReset;

export interface Opciones {
  projectRef: string | undefined;
  reset: boolean;
  ejecutar: boolean;
  alumnos: number;
  sesiones: number;
}

export const PROYECTO_DEV: "twxlqjjyyuftcpmipitp";
export const PROYECTO_PRODUCCION: "ccchaswmjffcrgorqlpv";
export const MARCA: "seed-escala-";
export const ETIQUETA_MEDICION: "medido-dev-sembrado";
export const LIMITES: { alumnos: [number, number]; sesiones: [number, number] };
export function validarProyecto(ref: string | undefined): string;
export function validarEntero(nombre: "alumnos" | "sesiones", valor: unknown): number;
export function construirSqlSiembra(opciones: { alumnos: unknown; sesiones: unknown; ejecutar: boolean }): string;
export function construirSqlReset(opciones: { ejecutar: boolean }): string;
export function ejecutar(
  opciones: Partial<Omit<Opciones, "projectRef">> & {
    projectRef: string | undefined;
    consultarSql(sql: string): Promise<Resultado>;
  }
): Promise<Resultado>;
export function parsearArgs(argv: string[], env?: Record<string, string | undefined>): Opciones;
export function crearClienteSql(opciones: {
  projectRef: string | undefined;
  accessToken?: string;
  fetchImpl?: typeof fetch;
}): (sql: string) => Promise<Resultado>;
export function main(argv?: string[], env?: Record<string, string | undefined>): Promise<Resultado>;
