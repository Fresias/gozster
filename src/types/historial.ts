import type { RegistroSerie, RegistroSesion } from "@/types/database.types";

export interface HistoricalLoadEntry {
  sesion: RegistroSesion;
  series: (RegistroSerie & { ejercicioNombre: string })[];
  plan?: { id: string; nombre: string } | null;
}
