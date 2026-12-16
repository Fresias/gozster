import { NextResponse } from "next/server";
import { leerCatalogoGlobal, versionCatalogoGlobal } from "@/lib/catalogo-global-servidor";
import { createClient } from "@/lib/supabase/server";

/**
 * ADR-007 T07 (GOZS-1545): biblioteca global de ejercicios (sin filas de usuario) desde la caché
 * remota (`leerCatalogoGlobal`, `'use cache: remote'`). Mismo alcance que la RLS de `ejercicios`:
 * solo para sesiones autenticadas. 503 si el entorno no tiene clave de servicio: el navegador cae a
 * la lectura completa de siempre.
 */
export async function GET(): Promise<NextResponse> {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims?.sub) {
    return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  }

  try {
    const version = await versionCatalogoGlobal();
    if (!version) {
      return NextResponse.json({ error: "Catálogo global no disponible" }, { status: 503 });
    }
    const ejercicios = await leerCatalogoGlobal(version);
    return NextResponse.json(
      { version, ejercicios },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return NextResponse.json({ error: "No se pudo leer el catálogo global" }, { status: 502 });
  }
}
