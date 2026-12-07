# Cuidamos: MVP

App web instalable (PWA) para que una familia coordine el cuidado de una persona mayor.

## Qué hace
- **Hoy**: tomas de medicación del día con check (quién la dio y a qué hora), tomas atrasadas en rojo, próxima cita y un diario compartido.
- **Medicación**: medicamentos con varias horas al día y cuántas tomas se hicieron en los últimos 7 días.
- **Turnos**: semana con huecos de mañana y tarde por persona, y el reparto de turnos.
- **Citas**: médico, lugar, quién acompaña y notas.
- **Gastos**: quién pagó qué, cuánto le toca a cada uno y quién debe pagar a quién.
- **Familia compartida** (con Supabase): cada uno entra con su email (código, sin contraseña), se une con un código de 6 letras y todos ven los cambios al momento. Funciona sin conexión y sube lo pendiente al volver.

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

## Poner en marcha Supabase (10 minutos)
1. Crea una cuenta en supabase.com y un proyecto nuevo (región: Europa, p. ej. Frankfurt o París).
2. **SQL Editor → New query**: pega `supabase/schema.sql` entero y pulsa **Run**.
3. **Authentication → Emails → Templates → Magic Link**: cambia el cuerpo para que mande el código. Por ejemplo:
   `<h2>Tu código para Cuidamos</h2><p style="font-size:28px"><b>{{ .Token }}</b></p><p>Caduca en 1 hora.</p>`
   (Haz lo mismo en **Confirm signup** si aparece.)
4. **Project Settings → API**: copia la **Project URL** y la **anon / publishable key** en `config.js`.
   La clave *service_role / secret* no se pone nunca en la app.
5. Para pruebas sobra con el correo de Supabase (unos pocos emails por hora). Antes de lanzar, configura un SMTP propio (Resend, Brevo…) en **Authentication → SMTP**.

## Lo que falta para cobrar
1. **Publicarla** en Netlify, Vercel o GitHub Pages (hace falta HTTPS para instalarla en el móvil).
2. **Avisos push** con la app cerrada (Web Push desde una Edge Function de Supabase).
3. **Cobrar** con Stripe Checkout: 3,99 €/mes por familia, 14 días gratis.
4. **Validar**: 10 familias reales usándola 2 semanas antes de invertir más.
