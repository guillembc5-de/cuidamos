# Cuidamos: MVP

App web instalable (PWA) para que una familia coordine el cuidado de una persona mayor.

**En línea:** https://guillembc5-de.github.io/cuidamos/  ·  Supabase: proyecto `cuidamos` (Europa, plan Free)

## Qué hace
- **Hoy**: tomas de medicación del día con check (quién la dio y a qué hora), tomas atrasadas en rojo, próxima cita y un diario compartido.
- **Medicación**: medicamentos con varias horas al día y cuántas tomas se hicieron en los últimos 7 días.
- **Turnos**: semana con huecos de mañana y tarde por persona, y el reparto de turnos.
- **Citas**: médico, lugar, quién acompaña y notas.
- **Gastos**: quién pagó qué, cuánto le toca a cada uno y quién debe pagar a quién.
- **Familia compartida** (con Supabase): cada uno entra con su email (enlace, sin contraseña), se une con un código de 6 letras y todos ven los cambios al momento. Funciona sin conexión y sube lo pendiente al volver.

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

## Supabase (ya configurado)
- Tablas y reglas: `supabase/schema.sql`, ejecutado en el proyecto.
- Auth → URL Configuration: Site URL y Redirect URL apuntan a la app publicada.
- Entrar: el email de Supabase trae un **enlace**; hay que abrirlo en el mismo móvil. Para que traiga además un código de 6 números (más cómodo con la app instalada en iPhone), configura un SMTP propio (Resend o Brevo, gratis) en Authentication → SMTP y añade `{{ .Token }}` a la plantilla «Magic link or OTP».
- El correo de Supabase por defecto sólo permite unos pocos emails por hora: vale para pruebas, no para lanzar.

## Lo que falta para cobrar
1. **SMTP propio** para los emails de acceso (ver arriba).
2. **Avisos push** con la app cerrada (Web Push desde una Edge Function de Supabase).
3. **Cobrar** con Stripe Checkout: 3,99 €/mes por familia, 14 días gratis.
4. **Validar**: 10 familias reales usándola 2 semanas antes de invertir más.
