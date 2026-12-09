# Cuidamos: MVP

App web instalable (PWA) para que una familia coordine el cuidado de una persona mayor.

**En línea:** https://guillembc5-de.github.io/cuidamos/ (app) · https://guillembc5-de.github.io/cuidamos/conoce/ (página de presentación)  ·  Supabase: proyecto `cuidamos` (Europa, plan Free)

## Qué hace
- **Hoy**: tomas de medicación del día con check (quién la dio y a qué hora), tomas atrasadas en rojo, próxima cita y un diario compartido.
- **Medicación**: medicamentos con varias horas al día y cuántas tomas se hicieron en los últimos 7 días.
- **Turnos**: semana con huecos de mañana y tarde por persona, y el reparto de turnos.
- **Citas**: médico, lugar, quién acompaña y notas.
- **Gastos**: quién pagó qué, cuánto le toca a cada uno y quién debe pagar a quién.
- **Familia compartida** (con Supabase): cada uno entra con su email (enlace, sin contraseña), se une con un código de 6 letras y todos ven los cambios al momento. Funciona sin conexión y sube lo pendiente al volver.

- **Resumen por WhatsApp**: un botón manda al grupo familiar las tomas del día, el turno, la próxima cita y las notas. La invitación a la familia también sale por WhatsApp.
- **Primeros pasos**: tres pasos guiados (medicina → toma → invitar) y un ejemplo que se pone y se quita con un botón.
- **Instrucciones para quien cuida** (compartidas) y **modo cuidadora**: una pantalla grande y sencilla con sólo lo de hoy, sin gastos ni ajustes.
- **Hoja para la nevera**: la medicación de la semana en una tabla para imprimir y marcar a mano.
- **Tus datos**: dónde se guardan (UE), quién los ve, descargar copia, borrar el móvil, borrar todo lo de la familia en el servidor o borrar tu cuenta (email incluido; si eres el último de la familia, se borra todo). La función del servidor está en `supabase/002-borrar-cuenta.sql`, ya ejecutada.
- **Avisos con la app cerrada** (Web Push): al activar los avisos con la familia conectada, el móvil se suscribe. Cada minuto `pg_cron` llama a la Edge Function `avisos` (`supabase/functions/avisos/index.ts`), que mira qué tomas tocan y no están marcadas y avisa a toda la familia una sola vez. Las claves VAPID las crea la función y se guardan en una tabla que nadie más puede leer. SQL en `supabase/003-avisos-push.sql`, ya ejecutado; la función está desplegada sin «Verify JWT». En iPhone sólo funciona con la app añadida a la pantalla de inicio (iOS 16.4 o posterior).
- **Opiniones**: botón «Danos tu opinión» (nota del 1 al 5 y comentario). Se guarda en la tabla `feedback`.
- **Página de presentación** (`conoce/`): explica la app y recoge emails de quien quiere ayuda para empezar (tabla `leads`, con `source` sacado de `?ref=`). Las dos tablas sólo admiten escribir; se leen en Supabase → Table Editor. SQL en `supabase/004-interesados-y-opiniones.sql`, ya ejecutado.
- **Plan Familia** (Stripe): prueba gratis de 14 días desde que se crea la familia; después gastos, turnos y más de 3 familiares piden suscripción (3,99 €/mes o 29 €/año, la paga uno y vale para toda la familia). Se paga con Payment Links de Stripe (`client_reference_id` = id de la familia) y la Edge Function `stripe-webhook` (sin «Verify JWT», comprueba la firma de Stripe) apunta el estado en la tabla `subscriptions`. SQL en `supabase/005-suscripciones.sql`, ya ejecutado. Se configura en `config.js` → `plans`; con `enforce: false` todo sigue gratis. El bloqueo es sólo en la app. Pasos en `lanzamiento/4-cobrar-con-stripe.md` (fuera del repo).
- **Plan y precio**: gratis para siempre lo básico; plan Familia 3,99 €/mes o 29 €/año. Por ahora sólo informa: todo es gratis mientras está en pruebas.

Sin `config.js` relleno, la app funciona igual pero sólo en ese móvil.

## Archivos
| Archivo | Qué es |
|---|---|
| `index.html` | La app |
| `sync.js` | Sincronización con Supabase |
| `config.js` | URL y clave pública de tu proyecto de Supabase |
| `supabase/schema.sql` | Tablas y reglas de seguridad |
| `sw.js`, `manifest.webmanifest`, `icon.svg` | Para instalarla en el móvil y usarla sin conexión |
| `test/sync.test.js` | Prueba con dos móviles simulados: `node test/sync.test.js` |
| `test/avisos.test.js` | Prueba de qué tomas avisan y cuándo: `node test/avisos.test.js` |
| `supabase/functions/avisos/` | Edge Function que manda los avisos push |

## Supabase (ya configurado)
- Tablas y reglas: `supabase/schema.sql`, ejecutado en el proyecto.
- Auth → URL Configuration: Site URL y Redirect URL apuntan a la app publicada.
- Entrar: el email de Supabase trae un **enlace**; hay que abrirlo en el mismo móvil. Para que traiga además un código de 6 números (más cómodo con la app instalada en iPhone), configura un SMTP propio (Resend o Brevo, gratis) en Authentication → SMTP y añade `{{ .Token }}` a la plantilla «Magic link or OTP».
- El correo de Supabase por defecto sólo permite unos pocos emails por hora: vale para pruebas, no para lanzar.

## Lo que falta para cobrar
1. **SMTP propio** para los emails de acceso (ver arriba).
2. **Conectar Stripe**: crear la cuenta, poner `STRIPE_SECRET_KEY` y `STRIPE_WEBHOOK_SECRET` en los secretos de Supabase, crear producto, Payment Links, webhook y portal, y rellenar `config.js` → `plans`. Probar en modo test; antes de cobrar de verdad, alta fiscal y textos legales.
3. **Validar**: 10 familias reales usándola 2 semanas antes de invertir más.
