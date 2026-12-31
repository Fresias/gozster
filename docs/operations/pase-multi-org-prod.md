# Pase multi-org a producción (GOZS-1835)

Complementa el orden general de [`release-develop-main.md`](./release-develop-main.md) §3 para el pase
que lleva multi-organización a `gozster-prod`. Lo ejecuta Gabriel (o el PM con su OK) en el SQL Editor
de prod y con la CLI. Los agentes no escriben en prod.

## Qué entra

Prod tiene hasta `20261231245000`. El pase aplica 18 migraciones, en este orden (las aplica
`supabase db push`):

| Migración | Qué hace con datos existentes |
|---|---|
| `20261231246000_multi_org_fundacion` | Crea `organizaciones`, `organizacion_miembros`, `platform_admins`; agrega `organizacion_id` (nullable) a las tablas de negocio. |
| `20261231247000_multi_org_backfill_gozs` | Crea la org GOZS (id fijo `00000000-0000-4000-8000-000000060c25`), Gonzalo (`f4819866-…c601`) → HEAD_COACH, el único otro ADMIN → `platform_admins` + COACH, ENTRENADOR → COACH, ALUMNO → ALUMNO; llena `organizacion_id` = GOZS sin tocar `updated_at`; deja la columna NOT NULL. Aborta si falta Gonzalo o hay más de un ADMIN además de él. |
| `20261231248000_multi_org_aislamiento_rls` | RLS por organización. Espejo de rol: `perfiles.rol` pasa a reflejar el rol de la org (HEAD_COACH → ADMIN). |
| `20261231249000` … `20261231252000` | Funciones, RLS y `ve_finanzas`/`acceso_financiero` por membresía. |
| `20261231253000_gabriel_alumno_de_gonzalo` | La membresía de Gabriel queda ALUMNO, sin finanzas, con Gonzalo como profesor. |
| `20261231254000` … `20261231260000` | Funciones y RLS; `dias_rutina.repetible` (default `false`). |
| `20261231261000_baja_alumno_membresia_org` | Alumnos con `estado_cuenta = 'BAJA_ADMINISTRATIVA'` → membresía `BAJA`. |
| `20261231262000_org_de_serie_y_sparring_por_padre` | Solo reemplaza dos funciones de trigger (INSERT de `registro_series` y `sparring_box` toman la org del padre). No toca filas. |
| `20261231263000_alerta_dolor_fallback_por_org` | Solo reemplaza la función de trigger `fn_crear_alerta_dolor` (sin coach, la alerta va al staff de la org del alumno). No toca filas. |

Edge Functions que cambian (`git diff --stat origin/main origin/develop -- supabase/functions`):
`alta-alumno-directa`, `resetear-password-alumno`, `invitacion-miembro` (nueva) y `_shared`.
`enviar-push` sigue sin desplegarse (F-8).

## Procedimiento

Los SQL están en `scripts/pase-multi-org/`. Todos menos el 4 son de solo lectura y devuelven conteos
o md5, nunca valores de filas.

1. **Chequeo previo** — `1-precheck-prod.sql`. Seguir solo si:
   `gonzalo_existe = 1`, `admins_sin_gonzalo = 1`, `organizaciones_existe = 0`.
   Si `entrenadores_sin_gonzalo > 0`, el paso 6 es obligatorio (ver "Roles").
2. **Backup** — `release-develop-main.md` §3.1. Anotar el archivo en el issue.
3. **Foto antes** — `2-foto.sql`; exportar a CSV (`foto-antes.csv`).
4. **Migraciones** — `npx supabase db push --remote` y
   `node scripts/check-supabase-migrations.mjs --remote <ref>` (0 pendientes).
5. **Foto después** — `2-foto.sql` → `foto-despues.csv`. Comparar por (`tipo`, `clave`):
   - Ninguna fila de "antes" puede faltar ni bajar `filas`.
   - Las huellas deben ser iguales salvo: `public.perfiles` y `private.directorio_alumnos_resumen`,
     **solo si Gonzalo era ENTRENADOR** (el espejo de 248000 lo deja `rol = ADMIN`; la caché recalcula
     `updated_at`). Con Gonzalo ya ADMIN no cambia ninguna.
   - Tablas nuevas solo en "después" (`organizaciones`, `organizacion_miembros`, `platform_admins`,
     `organizacion_features`, …).
   - Las filas `alumno:registro_sesiones` / `alumno:registro_series` deben coincidir una por una.
   Cualquier otra diferencia es No-go: frenar y abrir rollback (§Rollback).
6. **Roles (condicional)** — solo si el paso 1 dio `entrenadores_sin_gonzalo > 0`:
   `4-roles-solo-alumnos.sql`. Antes, guardar los ids de esos COACH
   (`SELECT perfil_id FROM organizacion_miembros WHERE rol = 'COACH'`) en el issue.
7. **Chequeo posterior** — `3-postcheck.sql`: todas las filas con `ok = true`. En `superadmin`
   el `detalle` muestra el email del superadmin para confirmarlo a ojo (debe ser Gabriel).
8. **Edge Functions, merge y humo** — `release-develop-main.md` §3.3 a §3.7, desplegando las tres
   funciones de arriba. En el humo, sumar: Gonzalo entra al Studio y ve a todos sus alumnos; un alumno
   entra y ve su historial completo.

### Roles

Decisión de Gabriel (2026-12-30): en prod hay una sola org, GOZS; Gonzalo es HEAD_COACH, Gabriel es
superadmin de plataforma y todos los demás perfiles son ALUMNO de GOZS. El backfill ya produce eso
salvo en un caso: un ENTRENADOR que no sea Gonzalo queda COACH. `4-roles-solo-alumnos.sql` lo pasa a
ALUMNO, sin finanzas, y reasigna sus alumnos a Gonzalo (si no, quedarían a cargo de un alumno).

### Segunda organización

Tras el pase el candado `permitir_varias_organizaciones` queda cerrado: ni el superadmin puede crear
otra org. Para dar de alta la segunda, en el SQL Editor y con OK de Gabriel:

```sql
UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones';
```

Después, el superadmin llama `public.crear_organizacion(nombre, slug)` desde su sesión y da de alta al
head coach con `invitacion-miembro`. Un HEAD_COACH de GOZS no puede crear orgs (42501).

## Rollback

- Antes del paso 4 no hay nada que revertir.
- Falla `db push` a mitad: cada migración corre en su transacción; las aplicadas quedan. No editar ni
  re-aplicar a mano: frenar y avisar a Gabriel.
- Paso 5 con diferencias no explicadas o paso 7 en rojo: no desplegar Edge Functions ni mergear (el
  frontend de prod sigue siendo el viejo). El rollback de datos es el restore del backup del paso 2
  (`release-develop-main.md` §6.4), **solo con aprobación de Gabriel**.
- Paso 6: revertir con
  `UPDATE public.organizacion_miembros SET rol = 'COACH' WHERE perfil_id IN (<ids guardados>);`
  y restaurar `profesor_asignado_id` desde el backup si hiciera falta.
- Después del merge: capas de `release-develop-main.md` §6 (Vercel, revert, Edge Functions).

## Ensayo

`src/__tests__/pase-prod-multi-org-gozs-1835.db.spec.ts` corre este procedimiento en PGlite: base
migrada hasta `20261231245000`, datos con la forma de prod (sin datos reales), los cuatro SQL y las 16
migraciones, con Gonzalo ENTRENADOR y ADMIN, más el caso de un ENTRENADOR extra.
