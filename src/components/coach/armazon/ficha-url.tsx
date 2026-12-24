"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { PARAM_ALUMNO } from "@/lib/ficha-en-url";

function LeerFichaUrl({ children }: { children: (idAlumnoUrl: string | null) => React.ReactNode }) {
  return <>{children(useSearchParams().get(PARAM_ALUMNO))}</>;
}

/**
 * GOZS-1297 · Lo que depende de la ficha abierta (`?alumno=`) se renderiza con esto. Solo `/studio` (ruta
 * dinámica) lee la URL; en las demás secciones no se llama a useSearchParams, así su prerender estático
 * no cae a render en cliente.
 */
export function ConFichaUrl({
  enStudio,
  children,
}: {
  enStudio: boolean;
  children: (idAlumnoUrl: string | null) => React.ReactNode;
}) {
  if (!enStudio) return <>{children(null)}</>;
  return (
    <React.Suspense fallback={children(null)}>
      <LeerFichaUrl>{children}</LeerFichaUrl>
    </React.Suspense>
  );
}

function AnotarFichaUrl({ id, alCambiar }: { id: string | null; alCambiar: (id: string | null) => void }) {
  React.useLayoutEffect(() => alCambiar(id), [id, alCambiar]);
  return null;
}

/**
 * `ConFichaUrl` para el riel de vidrio, que tiene que quedar siempre montado: bajo el Suspense de
 * `ConFichaUrl`, React tiraba el riel del HTML al hidratar y lo volvía a montar en cada cambio entre Inicio
 * y otra sección (se perdían los clics tempranos y el foco del teclado). Acá solo la lectura va bajo Suspense.
 */
export function ConFichaUrlMontado({
  enStudio,
  children,
}: {
  enStudio: boolean;
  children: (idAlumnoUrl: string | null) => React.ReactNode;
}) {
  const [idAlumnoUrl, setIdAlumnoUrl] = React.useState<string | null>(null);
  return (
    <>
      <ConFichaUrl enStudio={enStudio}>{(id) => <AnotarFichaUrl id={id} alCambiar={setIdAlumnoUrl} />}</ConFichaUrl>
      {children(idAlumnoUrl)}
    </>
  );
}
