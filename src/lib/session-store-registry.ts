/**
 * Registro desacoplado de stores con estado por sesión/usuario.
 *
 * Cada store se autoregistra al evaluarse su módulo, así `session-scope.ts` puede
 * resetear y rehidratar todos los stores activos en memoria sin importar estáticamente
 * stores de otras áreas (p. ej. `useAthleteStore` o `useRankingStore` en Studio y `/login`).
 */

export interface ScopedStoreEntry {
  id: string;
  reset: () => void;
  rehydrate?: () => Promise<void> | void;
  onAfterRehydrateOnline?: (isOnline: boolean) => void;
}

export interface AthleteSessionSnapshot {
  studentId?: string;
  studentName?: string;
  ejercicios?: Array<{
    id: string;
    ejercicio_id?: string;
    nombre?: string;
    series?: Array<{
      numero_serie: number;
      pain_reported?: boolean;
      pain_notes?: string | null;
    }>;
  }>;
}

const registry = new Map<string, ScopedStoreEntry>();
let athleteSessionReader: (() => AthleteSessionSnapshot | null) | null = null;

export function registerScopedStore(entry: ScopedStoreEntry): void {
  registry.set(entry.id, entry);
}

export function getRegisteredScopedStores(): ScopedStoreEntry[] {
  return [...registry.values()];
}

/**
 * Permite leer la sesión activa del alumno en memoria (p. ej. alertas reactivas) solo si
 * `useAthleteStore` ya fue cargado en esta pestaña, sin arrastrarlo al bundle de Studio o `/login`.
 */
export function registerAthleteSessionReader(
  reader: () => AthleteSessionSnapshot | null,
): void {
  athleteSessionReader = reader;
}

export function readLoadedAthleteSession(): AthleteSessionSnapshot | null {
  return athleteSessionReader ? athleteSessionReader() : null;
}
