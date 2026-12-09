// Prueba del plan Familia: prueba gratis, pagado, caducado, y cómo se traduce una suscripción de Stripe.
// Ejecutar: node test/pagos.test.js
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const ctx = vm.createContext({ console }); ctx.window = ctx;
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'sync.js'), 'utf8'), ctx);
const { planState } = ctx.CuidamosSync;

const DAY = 864e5, now = Date.parse('2026-12-20T12:00:00Z');
const ago = d => new Date(now - d * DAY).toISOString(), ahead = d => new Date(now + d * DAY).toISOString();

assert.strictEqual(planState({ enforce: false, now }).reason, 'pruebas');
console.log('✓ sin cobrar todavía (enforce: false), todo es gratis');

let p = planState({ enforce: true, trialStart: ago(3), now });
assert.deepStrictEqual([p.pro, p.reason, p.daysLeft], [true, 'prueba', 11]);
p = planState({ enforce: true, trialStart: ago(13.5), now });
assert.deepStrictEqual([p.pro, p.daysLeft], [true, 1]);
p = planState({ enforce: true, trialStart: ago(15), now });
assert.deepStrictEqual([p.pro, p.reason], [false, 'caducado']);
console.log('✓ prueba de 14 días: cuenta los días que quedan y caduca');

for (const status of ['active', 'trialing', 'past_due'])
  assert.strictEqual(planState({ enforce: true, trialStart: ago(100), sub: { status, current_period_end: ahead(20) }, now }).reason, 'pagado', status);
console.log('✓ suscripción activa (o con el cobro pendiente) da el plan Familia');

p = planState({ enforce: true, trialStart: ago(100), sub: { status: 'canceled', current_period_end: ahead(5), cancel_at_period_end: true }, now });
assert.strictEqual(p.pro, true);
p = planState({ enforce: true, trialStart: ago(100), sub: { status: 'canceled', current_period_end: ago(1) }, now });
assert.strictEqual(p.pro, false);
p = planState({ enforce: true, trialStart: ago(100), sub: { status: 'unpaid', current_period_end: ago(1) }, now });
assert.strictEqual(p.pro, false);
console.log('✓ cancelada: dura hasta el final del periodo pagado y después se acaba');

// subRow de la Edge Function
const src = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'functions', 'stripe-webhook', 'index.ts'), 'utf8');
const pure = src.split('/* ---- LÓGICA PURA')[1].split('/* ---- FIN LÓGICA PURA')[0].replace(/^[^\n]*\n/, '');
const { subRow, UUID } = new Function(pure + '; return { subRow, UUID };')();
const end = Math.floor(Date.parse('2027-01-20T10:00:00Z') / 1000);
let r = subRow({ id: 'sub_1', status: 'active', customer: 'cus_1', cancel_at_period_end: false, current_period_end: end,
  items: { data: [{ price: { recurring: { interval: 'month' } } }] } });
assert.deepStrictEqual([r.status, r.plan, r.current_period_end, r.stripe_customer, r.stripe_subscription],
  ['active', 'month', '2027-01-20T10:00:00.000Z', 'cus_1', 'sub_1']);
r = subRow({ id: 'sub_2', status: 'active', customer: { id: 'cus_2' }, cancel_at_period_end: true,
  items: { data: [{ current_period_end: end, price: { recurring: { interval: 'year' } } }] } });
assert.deepStrictEqual([r.plan, r.current_period_end, r.stripe_customer, r.cancel_at_period_end], ['year', '2027-01-20T10:00:00.000Z', 'cus_2', true]);
console.log('✓ el webhook entiende las suscripciones de Stripe (también el formato nuevo de la API)');

assert.ok(UUID.test('0b6c7a8e-1f2d-4c3b-9a8e-7d6c5b4a3f21'));
assert.ok(!UUID.test("x'; drop table families; --"));
console.log('✓ sólo acepta identificadores de familia válidos');
console.log('\nTodo OK');
