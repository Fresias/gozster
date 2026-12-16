"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import StudioCargando from "@/app/(coach)/studio/cargando";
import {
  cargarSeccionCliente,
  esRutaSeccionCliente,
  marcarSeccionClienteMontada,
  seccionCargada,
  type RutaSeccionCliente,
} from "@/lib/navegacion-studio";
import { ConDatosServidor } from "./base";

const perezosas = new Map<RutaSeccionCliente, React.LazyExoticComponent<React.ComponentType>>();

function perezosa(ruta: RutaSeccionCliente) {
  let componente = perezosas.get(ruta);
  if (!componente) {
    componente = React.lazy(() => cargarSeccionCliente(ruta).then((seccion) => ({ default: seccion })));
    perezosas.set(ruta, componente);
  }
  return componente;
}

function SeccionPorRuta({ ruta }: { ruta: RutaSeccionCliente }) {
  const Seccion = seccionCargada(ruta) ?? perezosa(ruta);
  const contenido = (
    <React.Suspense fallback={<StudioCargando />}>
      <Seccion />
    </React.Suspense>
  );
  // Igual que su página: la agenda no espera el dataset (GOZS-1403).
  return ruta === "/studio/agenda" ? <ConDatosServidor>{contenido}</ConDatosServidor> : contenido;
}

/**
 * GOZS-1559 (ADR-007 T10a): página de una sección que el armazón puede cambiar sin el servidor.
 * Con la URL de su ruta pinta lo de siempre (`children`, prerenderizado). Si el armazón cambió la
 * URL con `pushState` a otra sección cliente, el árbol de Next sigue siendo esta página y acá se
 * pinta la sección de la URL nueva, desde su módulo ya cargado: 0 `_rsc`.
 */
export function SeccionCliente({ ruta, children }: { ruta: RutaSeccionCliente; children: React.ReactNode }) {
  const pathname = usePathname();
  React.useLayoutEffect(() => marcarSeccionClienteMontada(), []);
  if (pathname === ruta || !esRutaSeccionCliente(pathname)) return <>{children}</>;
  return <SeccionPorRuta ruta={pathname} />;
}
