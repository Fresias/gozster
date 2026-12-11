import * as React from "react";
import { MuestraVidrio } from "./muestra-vidrio";

export const metadata = { title: "Vidrio de Studio (solo desarrollo)", robots: "noindex" };

/**
 * Galería de los envoltorios de vidrio de Studio. Solo desarrollo.
 *   /dev/vidrio                         vidrio apagado, de día (lo que ve Studio hoy)
 *   /dev/vidrio?vidrio=on               vidrio prendido
 *   /dev/vidrio?vidrio=on&tema=noche    de noche
 */
export default async function VidrioPage({
  searchParams,
}: {
  searchParams: Promise<{ vidrio?: string; tema?: string }>;
}) {
  const { vidrio, tema } = await searchParams;
  return <MuestraVidrio vidrio={vidrio === "on"} noche={tema === "noche"} />;
}
