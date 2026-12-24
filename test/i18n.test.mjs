/** Idioma: el traductor y la coherencia del diccionario (sin navegador). */
import { readFileSync } from 'node:fs';
import { makeTranslator } from '../src/i18n/i18n.js';
import dict from '../src/i18n/en.js';

let fails = 0;
const ok = (name, cond, extra = '') => {
  if (cond) console.log(`  ok   ${name}`);
  else { fails++; console.log(`  FAIL ${name} ${extra}`); }
};

console.log('== traductor ==');
{
  const t = makeTranslator({
    Fault: 'Falla', Delete: 'Eliminar', 'Dip {}°': 'Manteo {}°', '{} of {} selected': '{1} en total, {0} elegidos',
    'Delete {}': 'Eliminar {}', 'Press {} to finish.': 'Presiona {} para terminar.', 'Saved{}.': 'Guardado{}.',
  });
  ok('exacto, conservando los espacios de los bordes', t('  Fault ') === '  Falla ');
  ok('espacios y saltos de línea no importan', t('Fault\n') === 'Falla\n');
  ok('hueco', t('Dip 45°') === 'Manteo 45°');
  ok('huecos numerados', t('3 of 7 selected') === '7 en total, 3 elegidos');
  ok('lo que cae en un hueco también se traduce', t('Delete Fault') === 'Eliminar Falla');
  ok('hueco vacío', t('Saved.') === 'Guardado.');
  ok('trozo de una frase partida por etiquetas', t('to finish.') === 'para terminar.');
  ok('atajo añadido por el código', t('Delete (Del)') === 'Eliminar (Del)');
  ok('frases unidas por el código', t('Fault · Cerro Alto') === 'Falla · Cerro Alto');
  ok('lo desconocido queda igual', t('Formación Lo Valle') === 'Formación Lo Valle');
  ok('números y símbolos, intactos', t(' 12.5 ') === ' 12.5 ');
}

console.log('== diccionario ==');
{
  const holes = (s) => s.match(/\{\d*\}/g) || [];
  const malos = Object.entries(dict).filter(([k, v]) => {
    const n = holes(k).length;
    const hv = holes(v);
    return hv.some((x) => x !== '{}') ? hv.some((x) => Number(x.slice(1, -1)) >= n) : hv.length !== n;
  });
  ok('los huecos coinciden', malos.length === 0, malos.slice(0, 3).join(' | '));
  ok('nada vacío', Object.entries(dict).every(([k, v]) => k.trim() && v.trim()));
  const t = makeTranslator(dict);
  const mal = Object.entries(dict).filter(([k, v]) => !holes(k).length && t(k) !== v);
  ok('cada texto fijo sale como está escrito', mal.length === 0, mal.slice(0, 3).join(' | '));
}

console.log('== index.html ==');
{
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
  const t = makeTranslator(dict);
  const textos = [...html.matchAll(/(?:data-tip|aria-label)="([^"]+)"/g)].map((m) => m[1].trim());
  const faltan = textos.filter((s) => s !== 'Panel' && t(s) === s);
  ok('los globos y nombres de la barra tienen traducción', faltan.length === 0, [...new Set(faltan)].join(' | '));
}

console.log(fails ? `\n${fails} FALLOS` : '\nTodo en orden');
process.exit(fails ? 1 : 0);
