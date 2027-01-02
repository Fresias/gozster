# Entorno local (Supabase en Docker + usuarios semilla)

Para auditorías visuales, E2E manuales y QA sin tocar dev ni producción (GOZS-1884).
Todo corre en tu máquina. Las claves son las locales del CLI de Supabase.

## Requisitos

- Docker Desktop abierto (`docker version` tiene que mostrar `Server`).
- `npm ci` hecho en el repo.

## Comandos

| Qué | Comando |
|---|---|
| Levantar Supabase local y escribir `.env.local` | `node scripts/entorno-local.mjs up` |
| Resetear: borra los datos y aplica migraciones y seeds de nuevo | `node scripts/entorno-local.mjs reset` |
| Reescribir `.env.local` (si cambió el puerto o las claves) | `node scripts/entorno-local.mjs env` |
| Apagar (los datos se conservan) | `node scripts/entorno-local.mjs down` |
| App contra el Supabase local | `node scripts/entorno-local.mjs dev` y abrir **http://localhost:3000** (otro puerto: `... dev -p 3100`) |

- Usá `dev` y no `npm run dev`. Next da prioridad a las variables del proceso sobre `.env.local`, y el runtime de los agentes de Multica trae `NEXT_PUBLIC_SUPABASE_*` de dev. Con `npm run dev` el login iría contra dev y fallaría con "Email o contraseña incorrectos". `dev` pisa esas variables con las locales.
- Entrá por `localhost`, no por `127.0.0.1`: Next 16 bloquea los recursos de desarrollo pedidos desde `127.0.0.1`. El login queda con el botón deshabilitado porque la página no hidrata.
- La primera vez, `up` baja las imágenes de Docker y tarda varios minutos.
- Si el stack `gozster` ya estaba levantado con migraciones viejas, corré `reset`.
- Supabase Studio: http://127.0.0.1:54323. Mailpit (mails de auth): http://127.0.0.1:54324.
- `.env.local` está en `.gitignore`; no lo commitees. `up` y `env` se niegan a escribirlo si la URL no es local.

## Qué carga el reset

Tanto `node scripts/entorno-local.mjs reset` como `npx supabase db reset` aplican las migraciones y después los seeds de `supabase/config.toml` → `[db.seed]`, en este orden:

1. `seed.sql`: catálogo de ejercicios.
2. `seed_gozs.sql`: org GOZS, coach `coach.gozs@gozster.local` (contraseña `TempPasswordGozster2026!`) y 13 alumnos ficticios.
3. `seed_local.sql`: las orgs y los usuarios de abajo.

No se cargan `seed_produccion.sql` ni `seed_tester.sql`, porque usan cuentas reales.

## Usuarios semilla

Todos tienen la contraseña **`Local-Gozster-2027!`**.

| Email | Rol | Org | Entra a |
|---|---|---|---|
| `superadmin@gozster.local` | Superadmin | Local Norte (cambia de org activa desde Plataforma) | `/studio`, `/studio/plataforma` |
| `laura.norte@gozster.local` | Head coach | Local Norte | `/studio` |
| `laura.sur@gozster.local` | Head coach (la misma Laura) | Local Sur | `/studio` |
| `martin.sur@gozster.local` | Head coach | Local Sur | `/studio` |
| `coach.norte@gozster.local` | Coach | Local Norte | `/studio` |
| `ana.norte@gozster.local` | Alumna, racha de 3 semanas, RPE, pago informado por confirmar | Local Norte | `/athlete` |
| `bruno.norte@gozster.local` | Alumno sin consentimiento de datos (para auditar ese gate) | Local Norte | `/athlete` (ve primero el consentimiento) |
| `carla.sur@gozster.local` | Alumna | Local Sur | `/athlete` |
| `dario.sur@gozster.local` | Alumno | Local Sur | `/athlete` |
| `elena.sur@gozster.local` | Alumna en BAJA | Local Sur | ve el aviso de baja en `/login` |

- Local Norte tiene 2 alumnos activos. Local Sur tiene 3 alumnos (Elena en BAJA) y 2 head coach.
- ADR-008 admite una sola org por cuenta, así que la head coach de las dos orgs es Laura con una cuenta en cada org.
- `coach.norte` es el coach asignado de Ana y Bruno. `martin.sur` es el de los alumnos de Sur.
- El pago informado de Ana aparece en Cobros de Local Norte. No hay archivo de comprobante en Storage, así que la vista previa da 404.
