# GOZSter

Plataforma web y mobile (PWA) de alto rendimiento para la gestión de entrenamientos, rutinas y atletas de fuerza.

## Base de datos y migraciones

El único camino autorizado para aplicar migraciones en Supabase es `supabase db push --remote` (CLI de Supabase, usando `supabase/config.toml`) o el workflow de CI (`.github/workflows/deploy-production.yml`).

- Guía completa, orden **migración → deploy** y runbook X1: [docs/architecture/migraciones-supabase.md](docs/architecture/migraciones-supabase.md).

## E2E en paralelo (shards)

```bash
npm run test:e2e:shards                         # 4 shards, suite completa
npm run test:e2e:shards -- --shards=6           # más shards = mejor reparto
npm run test:e2e:shards -- tests/e2e/a11y-wcag.e2e.ts --project=desktop   # filtros de playwright test
```

- Cada shard levanta su propio stub de Supabase y su propio `next start` en puertos libres (si 54321/3100 están ocupados o excluidos en Windows, toma otros), así no comparten estado.
- Hace falta un solo build contra `http://localhost:54321`; si `.next` no existe o apunta a otro Supabase, el comando lo recompila. Cada shard usa una copia de `.next` con el puerto de su stub.
- Logs por shard y reporte unificado (`merged.json`) en `.e2e-shards/`. Sale con código ≠ 0 si falla cualquier shard; con Ctrl+C corta los shards y sus servidores.
- Los specs deben leer el stub de `process.env.E2E_STUB_URL` (nunca `localhost:54321` fijo).
