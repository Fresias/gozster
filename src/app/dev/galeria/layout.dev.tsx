import * as React from "react";
import "../../(coach)/studio/studio-v3.css";

// Solo desarrollo: next.config.ts suma la extensión `dev.tsx` fuera de producción,
// así que este layout y su page no existen en el build.
export default function GaleriaLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <>{children}</>;
}
