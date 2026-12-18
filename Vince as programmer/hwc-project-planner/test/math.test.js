import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { toMathML, tex, eq, legend } from '../public/ui/math.js';

test('math: Greek letters, sub/superscripts and fractions', () => {
  const m = toMathML('\\theta_j = \\frac{2 d_j}{v} + \\mu_j t_c');
  assert.match(m, /<msub><mi>θ<\/mi><mi>j<\/mi><\/msub>/);
  assert.match(m, /<mfrac>/);
  assert.match(m, /<msub><mi>μ<\/mi><mi>j<\/mi><\/msub>/);
  assert.match(toMathML('R_i^{\\text{1y}}'), /<msubsup><mi>R<\/mi><mi>i<\/mi><mtext>1y<\/mtext><\/msubsup>/);
});

test('math: big operators and min/max take limits under them, functions get a thin space', () => {
  assert.match(toMathML('\\sum_{i \\in F} \\varphi_i'), /<munder><mo largeop="true"[^>]*>∑<\/mo>/);
  assert.match(toMathML('\\sum_{r=1}^{m} x'), /<munderover>/);
  assert.match(toMathML('\\argmax_{p} G(p)'), /<munder><mi mathvariant="normal">arg max<\/mi><mi>p<\/mi><\/munder><mspace width="0.17em"\/>/);
});

test('math: delimiters — plain brackets do not stretch, \\left…\\right are grouped', () => {
  assert.match(toMathML('k(s)'), /<mo stretchy="false">\(<\/mo>/);
  assert.match(toMathML('\\left( a \\right)'), /<mrow><mo stretchy="true" fence="true">\(<\/mo><mi>a<\/mi><mo stretchy="true" fence="true">\)<\/mo><\/mrow>/);
  assert.match(toMathML('\\left\\{ x \\right\\}'), /fence="true">\{<\/mo>/);
  assert.match(toMathML('\\left\\lceil x \\right\\rceil'), /⌈/);
});

test('math: cases, text spacing, minus sign and escaping', () => {
  const c = toMathML('k = \\cases{ L & a < b \\\\ M & a \\ge b }');
  assert.equal((c.match(/<mtr>/g) ?? []).length, 2);
  assert.match(c, /&lt;/, '< is escaped');
  assert.match(toMathML('s \\text{ is reliable}'), /<mtext>\u00a0is reliable<\/mtext>/);
  assert.match(toMathML('a - b'), /<mo>−<\/mo>/);
  assert.match(tex('x'), /^<math>/);
  assert.match(eq('x', { tag: '(1)' }), /<math display="block">.*\(1\)/s);
  assert.match(legend([['\\rho', 'density']]), /<dt><math>.*ρ.*<\/dt><dd>density<\/dd>/s);
});

test('math: every equation written in the workspace converts without unknown commands', () => {
  const src = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const lits = [...src.matchAll(/(?:eq|tex)\((['`])((?:\\.|(?!\1).)*)\1/g)].map((m) => m[2]);
  assert.ok(lits.length > 30, `found ${lits.length} equations`);
  for (const raw of lits) {
    const s = raw.replace(/\\\\/g, '\\').replace(/\$\{[^}]*\}/g, '1');
    const out = toMathML(s);
    const unknown = [...out.matchAll(/<mtext>([A-Za-z]+)<\/mtext>/g)].map((m) => m[1]);
    const cmds = new Set([...s.matchAll(/\\([A-Za-z]+)/g)].map((m) => m[1]));
    assert.deepEqual(unknown.filter((u) => cmds.has(u) && !/\\text\{[^}]*\}/.test(s)), [], s);
  }
});
