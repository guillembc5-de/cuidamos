// Prueba de la lógica de la Edge Function «avisos»: qué tomas tocan ahora.
// Ejecutar: node test/avisos.test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const src = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'functions', 'avisos', 'index.ts'), 'utf8');
const pure = src.split('/* ---- LÓGICA PURA')[1].split('/* ---- FIN LÓGICA PURA')[0].replace(/^[^\n]*\n/, '');
const { localNow, dueDoses } = new Function(pure + '; return { localNow, dueDoses };')();

const items = [
  { kind: 'med', id: 'm1', data: { name: 'Sintrom', dose: '1', times: ['08:00', '21:00'], active: true } },
  { kind: 'med', id: 'm2', data: { name: 'Viejo', times: ['21:00'], active: false } },
  { kind: 'dose', id: '2026-12-07|m1|08:00', data: { by: 'a', at: '08:02' } },
];
// 21:05 en Madrid (invierno, UTC+1) = 20:05 UTC
const at = iso => new Date(iso);
assert.deepStrictEqual(localNow(at('2026-12-07T20:05:00Z'), 'Europe/Madrid'), { date: '2026-12-07', hm: '21:05' });
assert.deepStrictEqual(localNow(at('2026-07-07T19:05:00Z'), 'Europe/Madrid'), { date: '2026-07-07', hm: '21:05' }, 'horario de verano');
assert.deepStrictEqual(localNow(at('2026-12-07T23:30:00Z'), 'Europe/Madrid').date, '2026-12-08', 'cambio de día');

let d = dueDoses(items, at('2026-12-07T20:05:00Z'), 'Europe/Madrid', 15);
assert.deepStrictEqual(d.map(x => x.key), ['2026-12-07|m1|21:00']);
console.log('✓ avisa de la toma de las 21:00 a las 21:05, y no de un medicamento desactivado');

assert.strictEqual(dueDoses(items, at('2026-12-07T19:59:00Z'), 'Europe/Madrid', 15).length, 0);
assert.strictEqual(dueDoses(items, at('2026-12-07T20:15:00Z'), 'Europe/Madrid', 15).length, 0);
console.log('✓ ni antes de la hora ni pasados 15 minutos');

assert.strictEqual(dueDoses(items, at('2026-12-07T07:01:00Z'), 'Europe/Madrid', 15).length, 0);
console.log('✓ no avisa si la toma ya está marcada');

d = dueDoses(items, at('2026-12-07T20:00:00Z'), 'Atlantic/Canary', 15); // 20:00 en Canarias
assert.strictEqual(d.length, 0);
d = dueDoses(items, at('2026-12-07T21:00:00Z'), 'Atlantic/Canary', 15);
assert.deepStrictEqual(d.map(x => x.key), ['2026-12-07|m1|21:00']);
console.log('✓ respeta la zona horaria de cada móvil (Canarias)');
console.log('\nTodo OK');
