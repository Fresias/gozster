-- ============================================================================
-- GOZS-1884: usuarios y organizaciones semilla SOLO para el Supabase local
-- (`npx supabase db reset`). Nunca se corre contra dev ni producción.
-- Todos los emails son @gozster.local y la contraseña es la misma para todos
-- (ver docs/operations/entorno-local.md). Idempotente.
--
-- Orgs (además de GOZS, que crean las migraciones):
--   Norte: 2 alumnos activos, 1 head coach, 1 coach, superadmin.
--   Sur:   3 alumnos (uno en BAJA), 2 head coach.
-- ADR-008 admite una sola org por persona (UNIQUE organizacion_miembros.perfil_id):
-- la head coach "con las dos orgs" es la misma persona con una cuenta por org, y el
-- superadmin puede cambiar de org activa desde Plataforma.
-- ============================================================================

BEGIN;

-- Segunda org en adelante: candado de plataforma (migración 20261231246000).
UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones';

INSERT INTO public.organizaciones (id, nombre, slug) VALUES
  ('10ca1000-0000-4000-8000-00000000a001', 'Local Norte', 'local-norte'),
  ('10ca1000-0000-4000-8000-00000000b001', 'Local Sur', 'local-sur')
ON CONFLICT (id) DO NOTHING;

-- Alta de usuario local: auth.users + auth.identities. Los triggers de auth.users
-- crean perfiles y la membresía (rol y org salen de raw_app_meta_data).
CREATE OR REPLACE FUNCTION pg_temp.seed_usuario(
  p_id uuid, p_email text, p_nombre text, p_rol text, p_org uuid
) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO auth.users (
    id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change
  ) VALUES (
    p_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
    p_email, crypt('Local-Gozster-2027!', gen_salt('bf')), now(),
    jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email'),
                       'rol', p_rol, 'organizacion_id', p_org),
    jsonb_build_object('nombre_completo', p_nombre), now(), now(),
    '', '', '', ''
  ) ON CONFLICT (id) DO NOTHING;

  INSERT INTO auth.identities (
    id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at
  ) VALUES (
    p_id, p_id::text, p_id,
    jsonb_build_object('sub', p_id::text, 'email', p_email, 'email_verified', true),
    'email', now(), now(), now()
  ) ON CONFLICT DO NOTHING;
END;
$$;

-- Norte
SELECT pg_temp.seed_usuario('10ca1000-0000-4000-8000-0000000000a0', 'superadmin@gozster.local',  'Sofía Superadmin', 'ENTRENADOR', '10ca1000-0000-4000-8000-00000000a001');
SELECT pg_temp.seed_usuario('10ca1000-0000-4000-8000-0000000000a1', 'laura.norte@gozster.local', 'Laura Ríos',       'ADMIN',      '10ca1000-0000-4000-8000-00000000a001');
SELECT pg_temp.seed_usuario('10ca1000-0000-4000-8000-0000000000a2', 'coach.norte@gozster.local', 'Diego Coach',      'ENTRENADOR', '10ca1000-0000-4000-8000-00000000a001');
SELECT pg_temp.seed_usuario('10ca1000-0000-4000-8000-0000000000a3', 'ana.norte@gozster.local',   'Ana Alumna',       'ALUMNO',     '10ca1000-0000-4000-8000-00000000a001');
SELECT pg_temp.seed_usuario('10ca1000-0000-4000-8000-0000000000a4', 'bruno.norte@gozster.local', 'Bruno Alumno',     'ALUMNO',     '10ca1000-0000-4000-8000-00000000a001');
-- Sur
SELECT pg_temp.seed_usuario('10ca1000-0000-4000-8000-0000000000b1', 'laura.sur@gozster.local',   'Laura Ríos',       'ADMIN',      '10ca1000-0000-4000-8000-00000000b001');
SELECT pg_temp.seed_usuario('10ca1000-0000-4000-8000-0000000000b2', 'martin.sur@gozster.local',  'Martín Head Coach','ADMIN',      '10ca1000-0000-4000-8000-00000000b001');
SELECT pg_temp.seed_usuario('10ca1000-0000-4000-8000-0000000000b3', 'carla.sur@gozster.local',   'Carla Alumna',     'ALUMNO',     '10ca1000-0000-4000-8000-00000000b001');
SELECT pg_temp.seed_usuario('10ca1000-0000-4000-8000-0000000000b4', 'dario.sur@gozster.local',   'Darío Alumno',     'ALUMNO',     '10ca1000-0000-4000-8000-00000000b001');
SELECT pg_temp.seed_usuario('10ca1000-0000-4000-8000-0000000000b5', 'elena.sur@gozster.local',   'Elena Baja',       'ALUMNO',     '10ca1000-0000-4000-8000-00000000b001');

-- Superadmin: después de su membresía (el trigger espejo pasa perfiles.rol a ADMIN).
INSERT INTO public.platform_admins (user_id)
VALUES ('10ca1000-0000-4000-8000-0000000000a0')
ON CONFLICT (user_id) DO NOTHING;

-- Alumnos: coach asignado y onboarding hecho para entrar directo a la Athlete App.
UPDATE public.perfiles SET profesor_asignado_id = '10ca1000-0000-4000-8000-0000000000a2', onboarding_completado = true
WHERE id IN ('10ca1000-0000-4000-8000-0000000000a3', '10ca1000-0000-4000-8000-0000000000a4');
UPDATE public.perfiles SET profesor_asignado_id = '10ca1000-0000-4000-8000-0000000000b2', onboarding_completado = true
WHERE id IN ('10ca1000-0000-4000-8000-0000000000b3', '10ca1000-0000-4000-8000-0000000000b4', '10ca1000-0000-4000-8000-0000000000b5');

-- Consentimiento de datos vigente (CONSENT_VERSION de src/lib/legal/consentimiento-datos.ts) para
-- entrar directo a la Athlete App. Bruno queda sin consentimiento para auditar ese gate.
INSERT INTO public.consentimientos_datos (user_id, version, acepta_tratamiento, acepta_datos_salud)
SELECT u.id, '2026-12-v1', true, true
FROM (VALUES
  ('10ca1000-0000-4000-8000-0000000000a3'::uuid),
  ('10ca1000-0000-4000-8000-0000000000b3'::uuid),
  ('10ca1000-0000-4000-8000-0000000000b4'::uuid)
) AS u(id)
WHERE NOT EXISTS (SELECT 1 FROM public.consentimientos_datos c WHERE c.user_id = u.id AND c.version = '2026-12-v1');

-- Elena en BAJA (los triggers bajan también la membresía de la org).
UPDATE public.perfiles SET estado_cuenta = 'BAJA_ADMINISTRATIVA'
WHERE id = '10ca1000-0000-4000-8000-0000000000b5' AND estado_cuenta <> 'BAJA_ADMINISTRATIVA';

-- Plan activo de Ana (ejercicios del catálogo de seed.sql).
INSERT INTO public.planes_entrenamiento (id, nombre, alumno_id, profesor_id, estado)
VALUES ('10ca1000-0000-4000-8000-0000000000c1', 'Fuerza base (local)', '10ca1000-0000-4000-8000-0000000000a3', '10ca1000-0000-4000-8000-0000000000a2', 'ACTIVO')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.dias_rutina (id, plan_id, nombre, orden, organizacion_id)
VALUES ('10ca1000-0000-4000-8000-0000000000c2', '10ca1000-0000-4000-8000-0000000000c1', 'Día A', 1, '10ca1000-0000-4000-8000-00000000a001')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.ejercicios_en_rutina (id, dia_id, ejercicio_id, orden, series, repeticiones, organizacion_id) VALUES
  ('10ca1000-0000-4000-8000-0000000000c3', '10ca1000-0000-4000-8000-0000000000c2', '11111111-1111-4111-8111-111111111101', 1, 3, '8', '10ca1000-0000-4000-8000-00000000a001'),
  ('10ca1000-0000-4000-8000-0000000000c4', '10ca1000-0000-4000-8000-0000000000c2', '11111111-1111-4111-8111-111111111102', 2, 3, '8', '10ca1000-0000-4000-8000-00000000a001')
ON CONFLICT (id) DO NOTHING;

-- Sesiones completadas en tres semanas seguidas (racha de 3) con RPE por serie.
INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, fecha, duracion_minutos, estado, finalizada_at) VALUES
  ('10ca1000-0000-4000-8000-0000000000d1', '10ca1000-0000-4000-8000-0000000000a3', '10ca1000-0000-4000-8000-0000000000c2', now() - interval '14 days', 55, 'COMPLETADA', now() - interval '14 days'),
  ('10ca1000-0000-4000-8000-0000000000d2', '10ca1000-0000-4000-8000-0000000000a3', '10ca1000-0000-4000-8000-0000000000c2', now() - interval '7 days',  60, 'COMPLETADA', now() - interval '7 days'),
  ('10ca1000-0000-4000-8000-0000000000d3', '10ca1000-0000-4000-8000-0000000000a3', '10ca1000-0000-4000-8000-0000000000c2', now() - interval '1 hour',  58, 'COMPLETADA', now() - interval '1 hour')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, rpe_real, completada, set_type)
SELECT s.id, e.ejercicio_id, n, e.peso + s.extra, 8, 7 + (n - 1) * 0.5, true, 'NORMAL'
FROM (VALUES
  ('10ca1000-0000-4000-8000-0000000000d1'::uuid, 0),
  ('10ca1000-0000-4000-8000-0000000000d2'::uuid, 2.5),
  ('10ca1000-0000-4000-8000-0000000000d3'::uuid, 5)
) AS s(id, extra)
CROSS JOIN (VALUES
  ('11111111-1111-4111-8111-111111111101'::uuid, 60),
  ('11111111-1111-4111-8111-111111111102'::uuid, 40)
) AS e(ejercicio_id, peso)
CROSS JOIN generate_series(1, 3) AS n
ON CONFLICT (sesion_id, ejercicio_id, numero_serie) DO NOTHING;

-- Pago informado por confirmar (Ana, cuota del mes en curso).
INSERT INTO public.contrataciones (id, alumno_id, dia_vencimiento, fecha_inicio, fecha_fin, precio_pactado)
VALUES ('10ca1000-0000-4000-8000-0000000000e1', '10ca1000-0000-4000-8000-0000000000a3', 10,
        date_trunc('month', current_date)::date, (date_trunc('month', current_date) + interval '1 year')::date, 30000)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.cobros (id, contratacion_id, alumno_id, periodo, monto, fecha_vencimiento, estado)
VALUES ('10ca1000-0000-4000-8000-0000000000e2', '10ca1000-0000-4000-8000-0000000000e1', '10ca1000-0000-4000-8000-0000000000a3',
        date_trunc('month', current_date)::date, 30000, (date_trunc('month', current_date) + interval '9 days')::date, 'PENDIENTE')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.pagos (
  id, contratacion_id, alumno_id, cobro_id, monto, medio_pago, estado, idempotency_key,
  comprobante_path, informado_por, informado_at
) VALUES (
  '10ca1000-0000-4000-8000-0000000000e3', '10ca1000-0000-4000-8000-0000000000e1', '10ca1000-0000-4000-8000-0000000000a3',
  '10ca1000-0000-4000-8000-0000000000e2', 30000, 'TRANSFERENCIA', 'PENDIENTE', 'informe:10ca1000-0000-4000-8000-0000000000a3:seed-local',
  '10ca1000-0000-4000-8000-0000000000a3/comprobante.jpg', '10ca1000-0000-4000-8000-0000000000a3', now()
) ON CONFLICT (id) DO NOTHING;

COMMIT;
