import * as React from "react";
import { MuestraVidrio } from "./muestra-vidrio";

export const metadata = { title: "Vidrio de Studio (solo desarrollo)", robots: "noindex" };

/**
 * Galería de los envoltorios de vidrio de Studio. Solo desarrollo.
 *   /dev/vidrio                         vidrio apagado, de día (lo que ve Studio hoy)
 *   /dev/vidrio?vidrio=on               vidrio prendido
 *   /dev/vidrio?vidrio=on&tema=noche    de noche
 */
type Params = Promise<{ vidrio?: string; tema?: string }>;

// GOZS-1444: con cacheComponents, `searchParams` se lee dentro de <Suspense>.
export default function VidrioPage({ searchParams }: { searchParams: Params }) {
  return (
    <React.Suspense fallback={null}>
      <MuestraConParams searchParams={searchParams} />
    </React.Suspense>
  );
}

async function MuestraConParams({ searchParams }: { searchParams: Params }) {
  const { vidrio, tema } = await searchParams;
  return <MuestraVidrio vidrio={vidrio === "on"} noche={tema === "noche"} />;
}
