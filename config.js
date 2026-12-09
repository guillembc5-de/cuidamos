// Datos de tu proyecto de Supabase (Project Settings → API).
// La "anon / publishable key" está pensada para ir en la web: la seguridad la ponen las reglas de schema.sql.
// NUNCA pongas aquí la "service_role / secret key".
// Si se dejan vacíos, la app funciona sólo en este móvil, sin compartir.
window.CUIDAMOS_CONFIG = {
  url: 'https://dxswbpzcaifodjhdmjqu.supabase.co',
  anonKey: 'sb_publishable_kJ70z6lENDHMwQKIS-_83w_xv-EHTHm',

  // Plan Familia con Stripe. Los enlaces son públicos (Payment Links y portal de cliente de Stripe):
  // aquí NUNCA van claves sk_… ni whsec_….
  plans: {
    enforce: false,       // false = todo gratis (fase de pruebas). true = gastos, turnos y +3 familiares piden el plan Familia
    trialDays: 14,        // días gratis desde que se crea la familia
    monthlyLink: '',      // https://buy.stripe.com/…  (3,99 €/mes)
    yearlyLink: '',       // https://buy.stripe.com/…  (29 €/año)
    portalLink: '',       // https://billing.stripe.com/p/login/…  (para gestionar o cancelar)
  },
};
