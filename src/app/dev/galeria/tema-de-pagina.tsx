"use client";

import * as React from "react";

/** En Studio el tema es la clase `dark` de <html>: el vidrio la lee de ahí. */
export function TemaDePagina({ noche }: { noche: boolean }) {
  React.useEffect(() => {
    document.documentElement.classList.toggle("dark", noche);
    return () => document.documentElement.classList.remove("dark");
  }, [noche]);
  return null;
}
