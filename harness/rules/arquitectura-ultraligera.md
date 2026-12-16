---
paths:
  - "src/app/(coach)/studio/**"
  - "src/app/(athlete)/athlete/**"
  - "src/components/coach/**"
  - "src/lib/studio-*"
  - "supabase/migrations/**"
---

# Arquitectura Ultra-Ligera (ADR-007)

- **Shell estático puro:** ningún Server Component bajo `src/app/(coach)/studio/` o `src/app/(athlete)/athlete/` puede llamar a Supabase ni a `cookies()` para pedir datos de negocio.
- **Un solo viaje en arranque:** el boot de `/studio` y `/athlete` dispara como máximo 1 RPC (`sync_studio` / `sync_alumno`). Prohibido encadenar o paralelizar 2+ RPCs en el montaje inicial.
- **Sin `LATERAL` multi-tabla en listados:** las RPCs de listado/contadores (`vista_alumnos`, `contar_alumnos`) leen `private.directorio_alumnos_resumen` (triggers `FOR EACH STATEMENT` + `pg_cron` `'45 6 * * *'`), nunca `CROSS JOIN LATERAL` en caliente, preservando el vocabulario congelado del directorio, el fallback derivado de `actividades`, la visibilidad total del `ADMIN` y el enmascarado por `acceso_financiero` global (GOZS-1412).
- **Caché aislada por `userId`:** toda caché local de datos del coach o alumno usa clave con `userId` (Cache API o `userScopedStorage`) y se purga antes del paso 6 (redirect) de `cerrarSesion()`, en `SIGNED_OUT` y ante cambio de usuario (R-01).
- **Sin Server Actions para mutaciones de dominio:** las escrituras salen del cliente a RPCs de Supabase con RLS por conjuntos (`private.mis_alumnos()`, `private.mis_alumnos_finanzas()`).
- **Realtime diferido:** `@supabase/realtime-js` no se importa en el camino crítico de render inicial; se carga en `requestIdleCallback` y solo dispara resync.
