import * as React from "react";
import { ProveedorVidrio } from "@/components/coach/glass";
import { MuestraComponentes } from "./muestra-componentes";
import { MuestraFormularios } from "./muestra-formularios";
import { MuestraPiezas } from "./muestra-piezas";
import { TemaDePagina } from "./tema-de-pagina";

export const metadata = { title: "Galería de componentes (solo desarrollo)", robots: "noindex" };

/**
 * Catálogo vivo de Studio. Solo desarrollo.
 *   /dev/galeria                         los dos temas, uno debajo del otro, sin vidrio (lo que ve Studio hoy)
 *   /dev/galeria?tema=dia|noche          un solo tema, puesto en <html> como en Studio
 *   /dev/galeria?vidrio=on&tema=noche    con vidrio: lee el tema de <html>, así que va de a uno (sin `tema`, de día)
 * Las variantes propias del vidrio (riel, buscador en capas) están en /dev/vidrio.
 */
type Params = Promise<{ vidrio?: string; tema?: string }>;

function Tema({ oscuro, vidrio = false }: { oscuro: boolean; vidrio?: boolean }) {
  return (
    <div className={oscuro ? "dark" : undefined} data-testid={oscuro ? "tema-noche" : "tema-dia"}>
      <ProveedorVidrio activo={vidrio}>
        <div className="theme-studio" data-v3="" data-motion="base" data-glass={vidrio ? "on" : "off"} style={{ minHeight: "100vh" }}>
          <h1 className="s-t-label" style={{ padding: "16px 16px 0" }}>
            {oscuro ? "Noche" : "Día"}
            {vidrio ? " · con vidrio" : ""}
          </h1>
          <MuestraPiezas />
          <MuestraFormularios />
          <MuestraComponentes />
        </div>
      </ProveedorVidrio>
    </div>
  );
}

// GOZS-1444: con cacheComponents, `searchParams` se lee dentro de <Suspense>.
export default function GaleriaPage({ searchParams }: { searchParams: Params }) {
  return (
    <React.Suspense fallback={null}>
      <GaleriaConParams searchParams={searchParams} />
    </React.Suspense>
  );
}

async function GaleriaConParams({ searchParams }: { searchParams: Params }) {
  const { vidrio, tema } = await searchParams;
  const conVidrio = vidrio === "on";
  if (!conVidrio && tema !== "dia" && tema !== "noche") {
    return (
      <>
        <Tema oscuro={false} />
        <Tema oscuro />
      </>
    );
  }
  const noche = tema === "noche";
  return (
    <>
      <TemaDePagina noche={noche} />
      <Tema oscuro={noche} vidrio={conVidrio} />
    </>
  );
}
