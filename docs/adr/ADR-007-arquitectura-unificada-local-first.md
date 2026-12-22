# ADR-007: Arquitectura Unificada Ultra-Ligera (Shell Estático 16.5 + Local-First + Read Models Incrementales)

- **Estado:** Aprobado — en ejecución por fases (`GOZS-1537`; formalizado en T03 `GOZS-1540`, respaldado por GOZS-1483 + auditoría estática, runtime local y DB viva del 2026-12-15 contra `develop @ 3ea6ec60`)
- **Fecha:** 2026-12-15
- **Prioridad:** P0 · Estructural (profesionalización y eliminación de arquitectura híbrida)
- **Relacionado con:** ADR-006 (GOZS-1433 · rendimiento), GOZS-1299, GOZS-1412 (`acceso_financiero` global), GOZS-1444 (R-01), GOZS-1452 (T-31), GOZS-1530 (rol dual), GOZS-1537 (épica), GOZS-1540 (T03)

---

## 1. Contexto y Problema

Tras completar la mudanza a `sa-east-1` + `gru1` y las optimizaciones SQL/RLS de ADR-006 (`develop @ 3ea6ec60`), se alcanzaron mejoras sólidas de base:
- Latencia navegador Buenos Aires → Supabase: `287–294 ms` → `102–103 ms` (−65 %).
- Costo de `src/proxy.ts`: `+5..+11 ms` en `gru1` (Vercel Hobby, Fluid Compute activo).
- Consultas en volumen 500k series (PGlite `0.5.10`): RLS por conjuntos `30×–152×` más rápida (`103` policies en `public` = `103` migradas, cero drift); estancados y `v_prs` bajaron de ~15 s a `9–10 ms` vía tabla incremental `private.marcas_alumno_ejercicio`.

Sin embargo, la auditoría de código, runtime local y mediciones en vivo sobre `gozster-dev` confirmaron que **coexisten tres modelos arquitectónicos incompatibles** ("arquitectura Frankenstein"):
1. **Athlete App (PWA Local-First):** shell en SW, hidratación local antes de `/auth/v1/user`, `sync_alumno(p_versiones DEFAULT NULL)` en 1 viaje incremental, Realtime solo como señal (`src/lib/athlete/senal-plan.ts`).
2. **Coach Studio SSR (`studio-datos-servidor.tsx` + `alumnos-directorio-servidor.ts`):** en cada carga dispara **4 peticiones HTTPS independientes en paralelo** (`rest:perfiles`, `rpc:obtener_dataset_studio`, `rpc:vista_alumnos`, `rpc:contar_alumnos`).
3. **Store SPA monolítico en paralelo con paginación keyset:** `obtener_dataset_studio()` ejecuta ~11 subconsultas con RLS para volcar todos los alumnos, planes, actividades, contrataciones, cobros y `v_estado_alumno`, mientras `vista_alumnos` y `contar_alumnos` ejecutan `CROSS JOIN LATERAL private.datos_directorio(p.id)` en paralelo sobre las mismas tablas.

### Evidencia empírica atribuida (`gozster-dev` + runtime local)
- **Plataforma dev (`twxlqjjyyuftcpmipitp`):** PostgreSQL `17.12` (`aarch64`), tier **Nano** confirmado en dashboard Supabase (CPU compartida, 500 MB RAM, `shared_buffers: 224MB`), `3 perfiles · 0 pagos · 0 contrataciones · 0 cobros · 825 ejercicios`.
- **Ejecución pura en Postgres dev:**
  - Medición inicial (2026-12-14): `obtener_dataset_studio` `44,54 ms` (493 B), `vista_alumnos` `18,23 ms` (32 B), `contar_alumnos` `5,72 ms` (106 B).
  - Replicación auditada (`EXPLAIN (ANALYZE, BUFFERS)`, 2026-12-15, coach Gonzalo Salas `ENTRENADOR`, `acceso_financiero = false`, corrida única): `obtener_dataset_studio` **`28,86 ms`** (`shared hit 2.559`, payload **`1.797 B`**), `vista_alumnos` **`13,00 ms`** (`shared hit 1.999`), `contar_alumnos` **`15,81 ms`** (`shared hit 1.999`); suma **`~57,7 ms`**.
- **Saturación en ráfaga (GOZS-1483, 6 recargas cada 3–4 s):** el fan-out de 4 conexiones + >20 queries RLS ahoga a Nano y dispara `vista_alumnos` a **`2.189,6 ms`** y `rest:perfiles` (PK lookup de 3 filas) a **`709,5 ms`**.
- **Peso JS inicial de `/studio` (`develop @ 3ea6ec60`, 2026-12-15):** medido sobre los 24 `<script>` del shell prerenderizado `.next/server/app/studio.html` = **`1.233 KB`** (`1.262.703 B`) + `213 KB` CSS (vs `1.099 KB` medidos en T-25 con `experimental-analyze`), con piso estructural `~720 KB` entre `next`/React y `@supabase/*`. Tras activar `reactCompiler: true` en T03 (`GOZS-1540`): **`1.290,5 KB`** (26 chunks), dentro del techo guardia de `1.300 KB`.

---

## 2. Alternativas evaluadas

1. **Full RSC + `'use cache: private'` + Server Actions (Next.js 16.5 puro):**
   - *Descartado:* obliga a reescribir el modelo de escrituras (GOZSter escribe directo del cliente a RPCs Supabase con RLS, sin Server Actions), diverge de Athlete (offline-first) y mantiene dependencias de red de >100 ms ante cachés fríos.
2. **Adoptar features experimentales de Next.js 16.x (`route.go` / `proxy.go` o `experimental.turbopackRustReactCompiler`):**
   - *Descartado:* experimentales sin estabilidad garantizada y no atacan el cuello real (`proxy.ts` cuesta `+5..+11 ms`; el cuello está en fan-out PostgREST/Nano y JS inicial de cliente).
3. **Shell Estático 16.5 + Motor Local-First Unificado + Read Models Precalculados (ELEGIDA):**
   - Unifica Coach Studio y Athlete App bajo un único contrato de datos, elimina el fan-out SSR, protege a Supabase Nano de la auto-saturación y entrega sensación instantánea (`< 80 ms` perceptuales).

---

## 3. Decisiones Cerradas (Las 5 Invariantes)

### Invariante 1 — Shell 100 % Estático en `/studio` y `/athlete`
- Las rutas bajo `/studio/**` y `/athlete/**` **no invocan a Supabase en Server Components** (se elimina `src/components/coach/studio-datos-servidor.tsx` y `alumnos-directorio-servidor.ts`; `force-dynamic` ya fue removido en GOZS-1444).
- Cada segmento raíz declara `ensureStatic` (Next.js 16.5) y queda cubierto por el test de no-fuga de datos en `.next` (`src/__tests__/studio-shell-estatico-sin-datos.spec.ts`, R-01).
- `src/proxy.ts` sigue siendo la única puerta de borde para sesión y RBAC vía `getClaims()`.

### Invariante 2 — Regla de 1 Viaje en Arranque (`sync_studio` / `sync_alumno`)
- Ninguna carga inicial de `/studio` o `/athlete` puede disparar más de **1 RPC** contra Supabase.
- Quedan prohibidos los `Promise.all` de múltiples RPCs/REST solapadas en el boot.
- `public.obtener_dataset_studio()` queda deprecado y se reemplaza por `public.sync_studio(p_versiones jsonb DEFAULT NULL)` (simétrico a `sync_alumno`), devolviendo solo el núcleo chico (perfil del coach, rol, acceso financiero, staff, planes de membresía, contadores de 8 claves y primera página del directorio + versiones). Si las versiones coinciden, responde `sin_cambios: true` (< 400 bytes).
- Los dominios voluminosos (Cobros, Biblioteca de Rutinas, Auditoría, Ranking, Ficha de alumno) se cargan bajo demanda por pestaña con RPCs keyset y se cachean localmente.

### Invariante 3 — Lecturas O(1) en Directorios vía Proyecciones `private.*` Fieles al Contrato Vivo
- Queda prohibido usar `CROSS JOIN LATERAL` o agregaciones multi-tabla dentro de RPCs de listado caliente (`vista_alumnos`, `contar_alumnos`).
- Se crea `private.directorio_alumnos_resumen` mantenida por **triggers por sentencia** (`FOR EACH STATEMENT` + `REFERENCING NEW/OLD TABLE`, patrón T-31 verificado en runtime con PGlite `0.5.10`: 123 archivos / 1.334 tests en verde) + reconciliación nocturna `pg_cron` (`gozster_reconciliar_directorio_alumnos` a las `'0 3 * * *'` UTC = 00:00 de Argentina, cuando cambia el día que define la cuota; hasta GOZS-1709 era `'45 6 * * *'`. No depende del orden con `gozster_job_diario_contrataciones` (`'5 6 * * *'`, lo cubren los triggers) ni con `gozster_reconciliar_marcas` (`'40 6 * * *'`, tablas ajenas al resumen)).
- La proyección respeta **100 % el contrato congelado de `private.datos_directorio`** verificado en vivo:
  - `cuota`: 5 estados (`AL_DIA`, `EN_PAUSA`, `PENDIENTE`, `SIN_PLAN`, `VENCIDA`), atajos pre-contratación (`vencido`, `pendiente`) y colapso `POR_VENCER → AL_DIA`.
  - `actividades text[]`: `DISTINCT` de `alumno_actividades` si existen filas explícitas, o **fallback derivado completo** de `contrataciones` (`FUNCIONAL`/`BOXEO`, pase libre o `PRESENCIAL` sin actividad → ambas, `ASESORIA_ONLINE` → `RUTINAS`) y `planes_entrenamiento` (`ACTIVO` → `RUTINAS`).
  - `plan_activo_id` / `plan_activo_nombre`: `ORDER BY pl.created_at DESC, pl.id DESC LIMIT 1`.
- El enmascarado financiero respeta estrictamente el modelo vigente desde **GOZS-1412** (`perfiles.acceso_financiero` global + `private.mis_alumnos_finanzas()`; la vieja columna `apoyo_acceso_financiero` está obsoleta e inerte):
  - `ADMIN` (`private.es_admin()`): visibilidad total de filas y `cuota` incluso sin alumnos directamente asignados.
  - `ENTRENADOR`: ve sus alumnos (`private.mis_alumnos()`) y ve `cuota` únicamente si tiene `acceso_financiero` global y el alumno está en `private.mis_alumnos_finanzas()`; entrenadores sin `acceso_financiero` global reciben `cuota = NULL`.
  - `ALUMNO`: conserva su propia fila no financiera (`d.alumno_id = v_uid`) con `cuota = NULL`.
- Respaldos (`.claude/rules/migraciones.md`): las proyecciones en `private.*` son derivadas y reconstruibles 100 % mediante `private.reconciliar_directorio_alumnos()`; no duplican tablas primarias en `scripts/backup-restore-gozs.mjs`, pero deben reconciliarse al cierre de un restore.

### Invariante 4 — Local-First Seguro con Aislamiento Estricto por `userId` (R-01)
- Coach Studio persiste su snapshot en la **Cache API** del navegador (`gozs-studio-snapshot-v1`), replicando el patrón auditado de `src/lib/catalogo-ejercicios-cache.ts` (aislado por `userId`, generación monotónica ante respuestas en vuelo, sin consumir `localStorage`).
- Al abrir `/studio`, `leerUsuarioIdDesdeCookieSupabase()` hidrata el snapshot del coach en `< 80 ms` (0 spinners) y dispara `sync_studio` en segundo plano (Stale-While-Revalidate).
- Al dispararse `SIGNED_OUT`, `cerrarSesion()` (**antes** del paso 6 `window.location.replace("/login")` en `src/lib/session-scope.ts:210-217`) o cambio de `userId`, la caché se purga atómicamente, manteniendo cero fugas entre cuentas.
- Todas las mutaciones continúan saliendo del cliente hacia RPCs de Supabase con RLS por conjuntos (cero Server Actions), aplicando UI optimista con rollback determinista.
- `@supabase/realtime-js` se carga de forma diferida (`requestIdleCallback`) y actúa únicamente como señal de resync.

### Invariante 5 — Presupuesto de Rendimiento y Verificación en CI (Next.js 16.5 + Turbopack)
- **Decisión confirmada por Gabriel (2026-12-15, Opción A en `GOZS-1540`):** se autoriza excepción Ponytail acotada estrictamente a `devDependencies` para instalar `babel-plugin-react-compiler` y activar **`reactCompiler: true`** (React Compiler **estable vía Babel + SWC** desde Next.js 16.0; `experimental.turbopackRustReactCompiler` descartado por experimental), preservando `cacheComponents: true` y `partialPrefetching: true` (top-level). Impacto verificado en T03: fase de compilación en frío `4,8 s` → `9,9 s` (`3,7 s` con caché Turbopack tibia), sin fricciones con Zustand 5 ni React 19.3.1, y `privacy-guard.mjs` en `OK`.
- Se reemplaza `next experimental-analyze` por **`next build --analyze`** estable en CI + `scripts/check-bundle-budget.mjs`, que mide los chunks JS del **shell prerenderizado** (`.next/server/app/<ruta>.html`) y valida la presencia del reporte `.next/diagnostics/analyze/data/<ruta>/analyze.data` (Turbopack no emite `app-build-manifest.json`).
- El catálogo global de ejercicios (`825` filas + relaciones, sin datos de usuario ni RLS por coach) se sirve desacoplado mediante caché versionada (`'use cache: remote'` de Next.js 16.5 + `catalogo-ejercicios-cache.ts`).
- Los E2E críticos de navegación validan determinísticamente **0 peticiones `_rsc`** usando el `@playwright/test` instalado + `tests/e2e/supabase-stub.mjs` (cero dependencias nuevas / Ponytail; `@next/playwright` queda descartado salvo OK explícito).

---

## 4. SLOs Recalibrados (Realistas para `sa-east-1` + Supabase Nano / Micro)

| Dimensión | Línea base verificada (`develop @ 3ea6ec60`) | Meta SLO (ADR-007) | Método de verificación |
|---|---:|---:|---|
| Pintado útil de `/studio` (2ª apertura) | ~250–2.200 ms (4 SSR fetches) | **< 80 ms** (0 spinners) | Playwright + Dogfood DevTools |
| Cambio de pestaña en `/studio` | 128–137 ms (0 `_rsc`) | **< 30 ms** y **0 `_rsc`** | Playwright + `supabase-stub.mjs` |
| SQL puro en Postgres (`sync_studio`, `vista_alumnos`, `contar_alumnos`) | `~57,7 ms` vivo (`28,86+13,00+15,81`, base vacía) / `2.189 ms` en ráfaga | **< 15 ms** p95 en seed volumen 500k | Vitest `--project db` (PGlite `0.5.10`) + SQL Editor dev |
| Revalidación background (1 viaje HTTPS → Nano) | 133–2.189 ms con degradación en ráfaga | **< 120 ms** mediana, **0 degradación** en 6 recargas cada 3–4 s | Dogfood en `gozster-dev` |
| JS inicial de `/studio` (shell `.next/server/app/studio.html`) | **`1.233 KB`** (24 chunks, 2026-12-15) | Guardia T03: **`≤ 1.300 KB`** · Meta T07: **`≤ 850 KB`** (`< 750 KB` ideal) | `next build --analyze` + `check-bundle-budget.mjs` en CI |
| Athlete Slow 3G (plan visible, 2ª apertura) | 4.475 ms (pre-T-09) | **< 800 ms** | Dogfood DevTools Slow 3G (2.000 ms RTT, 400 kbps) |
| INP real en producción (7 días) | Sin recolectar | **p75 < 100 ms** | Tabla `public.web_vitals` (M-06) |

---

## 5. Criterio de Upgrade de Infraestructura (Supabase Nano → Micro)

Con 1 solo viaje por arranque y sin fan-out ni `LATERAL` en caliente, **Supabase Nano alcanza para la etapa actual de producción** (< 30 alumnos activos concurrentes). El trigger objetivo para migrar producción a Supabase Pro / Micro (1 GB RAM, 2× IOPS) será cualquiera de estos dos eventos medidos en `gozster-prod`:
1. Más de 30–50 usuarios activos concurrentes en hora pico con p95 de `sync_studio` > 250 ms por cola de CPU/RAM en Supabase Observability.
2. Uso sostenido de RAM > 80 % o picos de IOPS throttled en el dashboard de Supabase.
