# Consentimiento para el tratamiento de datos personales — GOZSter

> Borrador v1 · `CONSENT_VERSION = "2026-12-v1"` (GOZS-1117). Se muestra en la Athlete App antes de usarla y se publica en `/legal/privacidad`.
> La UI lo toma de `src/lib/consentimiento-texto.ts`; un test exige que ambos textos coincidan. Cambiar el texto obliga a subir `CONSENT_VERSION` (todos los alumnos vuelven a aceptar).
> Los placeholders `{{...}}` se completan antes de pasar a `main`.
>
> Base: Ley 25.326 (art. 6 información, art. 7 datos sensibles, art. 12 transferencia internacional) y Disposición AAIP 10/2008 (leyenda obligatoria).

**Responsable:** {{RESPONSABLE_NOMBRE}} (CUIT {{CUIT}}), con domicilio en {{DOMICILIO}}. Contacto: {{EMAIL_PRIVACIDAD}}.

**Qué datos tratamos:** (a) datos de cuenta: nombre, email y teléfono; (b) datos de entrenamiento: rutinas, series, cargas, repeticiones, RPE, asistencia y duración de sesiones; (c) **datos de salud (sensibles)**: molestias o dolores informados, peso corporal, sexo y respuestas del cuestionario inicial; (d) datos de membresía y cobros.

**Para qué:** prescribir y ajustar tu entrenamiento, que tu entrenador vea tu progreso y tus molestias para adaptar la carga, calcular métricas (1RM estimado, volumen) y gestionar tu membresía. **No** vendemos tus datos ni los usamos para publicidad de terceros.

**Quién accede:** tu entrenador asignado y el responsable de la plataforma. Los datos se alojan en proveedores de infraestructura (Supabase y Vercel) con servidores fuera de Argentina. Al aceptar, consentís esa transferencia internacional.

**Carácter de los datos:** los datos de cuenta y de entrenamiento son necesarios para prestar el servicio. Los datos de salud son **voluntarios**: nadie está obligado a proporcionarlos. Si no los aceptás, tu entrenador no podrá ver molestias ni ajustar la carga en base a ellas.

**Conservación:** mientras tu cuenta esté activa y hasta {{PLAZO}} después de la baja, salvo obligación legal.

**Tus derechos:** podés pedir acceso, rectificación, actualización o supresión de tus datos, y revocar este consentimiento, escribiendo a {{EMAIL_PRIVACIDAD}}. El acceso se responde en 10 días corridos y la rectificación o supresión en 5 días hábiles.

**Actividad física:** GOZSter es una herramienta de registro y no reemplaza la evaluación médica. Antes de entrenar debés contar con tu apto físico vigente.

*El titular de los datos personales tiene la facultad de ejercer el derecho de acceso a los mismos en forma gratuita a intervalos no inferiores a seis meses, salvo que se acredite un interés legítimo al efecto conforme lo establecido en el artículo 14, inciso 3 de la Ley N° 25.326. La AGENCIA DE ACCESO A LA INFORMACIÓN PÚBLICA, en su carácter de Órgano de Control de la Ley N° 25.326, tiene la atribución de atender las denuncias y reclamos que interpongan quienes resulten afectados en sus derechos por incumplimiento de las normas vigentes en materia de protección de datos personales.*
