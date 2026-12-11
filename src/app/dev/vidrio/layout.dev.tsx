import * as React from "react";
import "../../(coach)/studio/studio-v3.css";

// Solo desarrollo: next.config.ts suma la extensión `dev.tsx` fuera de producción,
// así que este layout y su page no existen en el build.
// La hoja del vidrio no se importa acá: la ponen las piezas de vidrio cuando se prende, igual que en Studio.
export default function VidrioLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <>{children}</>;
}
