# Studio ficticio en dev

Script: `scripts/seed-studio-dev.mjs` (GOZS-1913). Siembra en gozster-dev (`twxlqjjyyuftcpmipitp`)
un studio completo para probar con datos creíbles, sin tocar las cuentas ni los datos existentes.
No es una migración: corre a mano y solo contra dev. Producción o cualquier otro ref aborta antes
de la primera consulta.

## Requisitos

- `SUPABASE_ACCESS_TOKEN`: token de la Management API con acceso a dev (SQL).
- `SUPABASE_SERVICE_ROLE_KEY` de dev: solo para sembrar con `--execute`, porque las cuentas se crean
  con la Admin API de Auth. El script rechaza una clave de otro proyecto.
- Opcional `SEED_DEV_PASSWORD`: contraseña de las 29 cuentas sembradas. Sin ella, las cuentas quedan
  sin contraseña y solo sirve el enlace mágico o un reset desde el dashboard.
- `private.plataforma_config.permitir_varias_organizaciones` en `true` (ya lo está en dev): el studio
  vive en su propia organización.

## Uso

```bash
# 1. Plan: lee dev y muestra filas por tabla y cuentas a crear. No escribe nada.
node scripts/seed-studio-dev.mjs --project-ref twxlqjjyyuftcpmipitp

# 2. Siembra. Se puede repetir: no duplica filas ni cuentas.
SEED_DEV_PASSWORD='...' node scripts/seed-studio-dev.mjs --project-ref twxlqjjyyuftcpmipitp --execute

# 3. Limpieza: primero el plan y después el borrado.
node scripts/seed-studio-dev.mjs --project-ref twxlqjjyyuftcpmipitp --borrar
node scripts/seed-studio-dev.mjs --project-ref twxlqjjyyuftcpmipitp --borrar --execute
```

`--hoy YYYY-MM-DD` fija la fecha base (por defecto, hoy). Todas las fechas son relativas a ella:
el historial cubre los 35 días anteriores y los cobros usan el mes en curso.

## Cómo se identifica lo sembrado

- **Organización propia:** «Studio Seed (dev)», slug `seed-studio`, con el catálogo global habilitado.
  Un superadmin la ve desde el selector de organización; también se puede entrar como
  `seed-head-1@seed.gozster.invalid` si se sembró con `SEED_DEV_PASSWORD`.
- **Marca en los ids:** todas las filas y cuentas tienen un id que empieza con `5eed1913-`. Los ids
  son deterministas, y por eso re-ejecutar no duplica nada.
- **Emails:** `seed-head-N`, `seed-coach-N` y `seed-alumno-NN`, todos `@seed.gozster.invalid`.

El borrado elimina, en una sola transacción, todas las filas con `organizacion_id` de la org
sembrada, las cuentas `5eed1913-` y la org. Aborta sin borrar si la org tiene un miembro que no es
sembrado. La siembra aborta si un email `@seed.gozster.invalid` pertenece a una cuenta que no es
sembrada, o si una cuenta sembrada quedó en otra organización.

La Admin API de Auth da de alta la cuenta antes de escribir su `app_metadata`, así que el alta no
deja miembros a los alumnos (GOZS-1914). La siembra crea la membresía que falte antes de la guarda.
Por eso una corrida que abortó se retoma volviendo a correr `--execute` sobre las cuentas ya creadas,
o se limpia con `--borrar --execute` (cuentas y org) para empezar de cero.

`reset-dogfood-dev` no toca el studio, porque sus cuentas no son `dogfood-*`. La réplica
anonimizada prod → dev sí vacía dev: después de una réplica, volvé a sembrar.

## Qué siembra

| Área | Contenido |
| --- | --- |
| Equipo | 2 head coach y 2 entrenadores. Cada uno es titular de una cuarta parte de los alumnos. |
| Alumnos | 25 en total. 20 tienen rutina de 2 días con 7 ejercicios de 3 o 4 series cada uno, y 5 no tienen rutina (actividad funcional). |
| Historial | Cada alumno con rutina tiene de 8 a 16 sesiones completadas (PRNG con semilla fija), repartidas en 33 días. La carga sube alrededor de un 3 % cada vez que repite el día, con 6 a 10 reps y RPE de 7 a 9. |
| Ejercicios | Del catálogo global: uno por patrón de movimiento (los 10 patrones con más ejercicios), de tipo peso + reps y con `genera_pr`. |
| Marcas | Salen de los triggers reales, en 10 ejercicios. Dos alumnos empatan en peso y reps en el primer ejercicio. |
| Cuestionarios | 14 completos. A los otros 11 se les pide (`cuestionario_requerido`). |
| Dolor | 5 alumnos con zonas distintas (hombro, rodilla, lumbar, codo y tobillo), EVA de 3 a 7 y fechas de hace 2 a 20 días. |
| Cobros | 8 cobrados, 5 por cobrar, 3 con pago informado por confirmar, 5 vencidos (mes anterior), 1 contratación sin cobro inicial y 3 alumnos sin contratación. |
| Clases | 2 clases pasadas con reservas ANOTADO, AUSENTE y CANCELADO; 1 futura con anotados; 1 futura sin reservas y 1 cancelada con motivo. |
| Perfiles | 3 alumnos sin sexo, 3 sin peso corporal (uno sin ninguno de los dos), 24 activos y 1 dado de baja. |

## Qué queda fuera

- **Planes de membresía:** crear un plan agrega un precio inmutable que después no se puede borrar,
  y eso rompe la limpieza. Las contrataciones van sin plan, con actividad y precio pactado.
- **Horarios recurrentes** (`clases_horario`): las clases son sueltas. Alcanzan para el Ranking por
  clase y para las reservas.
- **Sesiones en curso, mensajes, notificaciones y planes compartidos:** la issue no los pide.
