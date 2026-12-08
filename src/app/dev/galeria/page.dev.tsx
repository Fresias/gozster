import * as React from "react";
import { MuestraComponentes } from "./muestra-componentes";
import { MuestraFormularios } from "./muestra-formularios";

export const metadata = { title: "Galería de componentes (solo desarrollo)", robots: "noindex" };

function Tema({ oscuro }: { oscuro: boolean }) {
  return (
    <div className={oscuro ? "dark" : undefined} data-testid={oscuro ? "tema-noche" : "tema-dia"}>
      <div className="theme-studio" data-v3="" data-motion="base" style={{ minHeight: "100vh" }}>
        <h1 className="s-t-label" style={{ padding: "16px 16px 0" }}>
          {oscuro ? "Noche" : "Día"}
        </h1>
        <MuestraFormularios />
        <MuestraComponentes />
      </div>
    </div>
  );
}

export default function GaleriaPage() {
  return (
    <>
      <Tema oscuro={false} />
      <Tema oscuro />
    </>
  );
}
