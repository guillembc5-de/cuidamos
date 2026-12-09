// @ts-nocheck  (Deno en Supabase; JS sencillo)
// Cuidamos · Edge Function «stripe-webhook»
// Stripe la llama cuando alguien paga, renueva o cancela. Guarda el estado en public.subscriptions.
// Desplegar SIN «Verify JWT» (Stripe no manda JWT): la seguridad es la firma de Stripe.
// Secretos (Supabase → Edge Functions → Secrets), los pones tú:
//   STRIPE_SECRET_KEY      sk_test_… (o sk_live_… al pasar a real)
//   STRIPE_WEBHOOK_SECRET  whsec_…   (lo da Stripe al crear el webhook)
import Stripe from 'npm:stripe@17.7.0';
import { createClient } from 'npm:@supabase/supabase-js@2';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY') || 'sin-configurar', { httpClient: Stripe.createFetchHttpClient() });
const crypto = Stripe.createSubtleCryptoProvider();

/* ---- LÓGICA PURA (probada en test/pagos.test.js) ---- */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Suscripción de Stripe → fila de public.subscriptions (sin family_id)
function subRow(sub) {
  const item = sub.items?.data?.[0] || {};
  const end = sub.current_period_end ?? item.current_period_end; // las versiones nuevas lo ponen en el item
  return {
    status: sub.status,
    plan: item.price?.recurring?.interval || item.plan?.interval || null,
    current_period_end: end ? new Date(end * 1000).toISOString() : null,
    cancel_at_period_end: !!sub.cancel_at_period_end,
    stripe_customer: typeof sub.customer === 'string' ? sub.customer : sub.customer?.id || null,
    stripe_subscription: sub.id,
    updated_at: new Date().toISOString(),
  };
}
/* ---- FIN LÓGICA PURA ---- */

async function handle(event) {
  const o = event.data.object;
  if (event.type === 'checkout.session.completed') {
    if (o.mode !== 'subscription' || !o.subscription) return 'ignorado: no es suscripción';
    const fam = o.client_reference_id;
    if (!fam || !UUID.test(fam)) return 'ignorado: sin familia';
    const { data: exists } = await db.from('families').select('id').eq('id', fam).maybeSingle();
    if (!exists) return 'ignorado: familia no existe';
    const sub = await stripe.subscriptions.retrieve(o.subscription);
    const { error } = await db.from('subscriptions').upsert({ family_id: fam, ...subRow(sub) });
    if (error) throw error;
    return 'familia ' + fam + ': ' + sub.status;
  }
  if (event.type.startsWith('customer.subscription.')) {
    const row = subRow(o);
    if (event.type === 'customer.subscription.deleted') row.status = 'canceled';
    const { error } = await db.from('subscriptions').update(row).eq('stripe_subscription', o.id);
    if (error) throw error;
    return 'suscripción ' + o.id + ': ' + row.status;
  }
  return 'ignorado: ' + event.type;
}

Deno.serve(async req => {
  if (req.method !== 'POST') return new Response('Cuidamos · webhook de Stripe', { status: 200 });
  const sig = req.headers.get('stripe-signature');
  const body = await req.text();
  let event;
  try {
    event = await stripe.webhooks.constructEventAsync(body, sig, Deno.env.get('STRIPE_WEBHOOK_SECRET') || '', undefined, crypto);
  } catch (e) {
    return new Response('Firma no válida', { status: 400 });
  }
  try {
    const r = await handle(event);
    console.log(event.type, r);
    return new Response(JSON.stringify({ ok: true, r }), { headers: { 'Content-Type': 'application/json' } });
  } catch (e) {
    console.error(event.type, e);
    return new Response('Error', { status: 500 }); // Stripe reintentará
  }
});
