// Tiny TeX-subset → MathML converter, so equations can be written readably in code and shown as
// typeset math by the browser (MathML Core, no external library).
//
// Supported: letters/digits/operators, x_{..}, x^{..}, \frac{a}{b}, \sqrt{a}, \text{..}, \mathrm{..},
// \bar{x}, \hat{x}, \left( \right), \cases{a & b \\ c & d}, \sum_{..}^{..}, \min_{..}, \argmax_{..},
// Greek letters (\alpha … \Omega, or typed directly), common symbols (\le \ge \cdot \in \to …),
// spacing (\, \; \quad \qquad).

const GREEK = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ',
  kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', upsilon: 'υ',
  phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  ell: 'ℓ',
};
const SYMS = {
  le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈', equiv: '≡', cdot: '·', times: '×', div: '÷',
  in: '∈', notin: '∉', to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', iff: '⇔', mapsto: '↦',
  uparrow: '↑', downarrow: '↓', infty: '∞', pm: '±', lceil: '⌈', rceil: '⌉', lfloor: '⌊', rfloor: '⌋',
  ldots: '…', cdots: '⋯', forall: '∀', exists: '∃', cap: '∩', cup: '∪', subseteq: '⊆', setminus: '∖',
  mid: '∣', lVert: '‖', rVert: '‖', langle: '⟨', rangle: '⟩', vert: '|', land: '∧', lor: '∨', neg: '¬',
  lbrace: '{', rbrace: '}', prime: '′', circ: '∘', bullet: '•', star: '⋆', sim: '∼',
};
const BIGOPS = { sum: '∑', prod: '∏', int: '∫' };
const FUNCS = { min: 'min', max: 'max', argmin: 'arg min', argmax: 'arg max', median: 'median', ln: 'ln', log: 'log', exp: 'exp', lim: 'lim', mean: 'mean' };
const LIMIT_FUNCS = new Set(['min', 'max', 'argmin', 'argmax', 'lim']);
const SPACES = { ',': '0.17em', ':': '0.22em', ';': '0.28em', ' ': '0.28em', quad: '1em', qquad: '2em', '!': '0em' };
const BB = { Z: 'ℤ', R: 'ℝ', N: 'ℕ', Q: 'ℚ' };

const xml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const mrow = (a) => (a.length === 1 ? a[0] : `<mrow>${a.join('')}</mrow>`);

class Parser {
  constructor(src) {
    this.s = src;
    this.i = 0;
  }

  peek() {
    return this.s[this.i];
  }

  skipSpace() {
    while (this.i < this.s.length && /\s/.test(this.s[this.i])) this.i++;
  }

  /** Raw text inside the next {...}, respecting nested braces. */
  rawGroup() {
    this.skipSpace();
    if (this.peek() !== '{') return '';
    let depth = 0;
    const start = this.i + 1;
    for (; this.i < this.s.length; this.i++) {
      if (this.s[this.i] === '{') depth++;
      else if (this.s[this.i] === '}' && --depth === 0) break;
    }
    const out = this.s.slice(start, this.i);
    this.i++;
    return out;
  }

  group() {
    this.skipSpace();
    if (this.peek() === '{') {
      this.i++;
      const nodes = this.list('}');
      this.i++;
      return { xml: mrow(nodes.length ? nodes : ['<mrow></mrow>']) };
    }
    return this.atom();
  }

  list(stop, untilRight = false) {
    const out = [];
    for (;;) {
      this.skipSpace();
      if (this.i >= this.s.length || this.peek() === stop) break;
      if (untilRight && this.s.startsWith('\\right', this.i)) break;
      const a = this.atom();
      if (!a) continue;
      out.push(this.scripts(a));
    }
    return out;
  }

  /** Delimiter after \left or \right: a character or a symbol command; "." means none. */
  delimiter() {
    this.skipSpace();
    let d = this.s[this.i++] ?? '.';
    if (d === '\\') {
      const mm = /^([A-Za-z]+|.)/.exec(this.s.slice(this.i));
      this.i += mm[0].length;
      d = SYMS[mm[0]] ?? (mm[0].length === 1 ? mm[0] : '');
    }
    return d === '.' || d === '' ? '' : `<mo stretchy="true" fence="true">${xml(d)}</mo>`;
  }

  /** Attaches _{...} and ^{...} to an atom; big operators and min/max put them under/over. */
  scripts(a) {
    const out = this.attachScripts(a);
    // Thin space between a function name (min, arg max, ln …) and its argument.
    return a.func ? `${out}<mspace width="0.17em"/>` : out;
  }

  attachScripts(a) {
    let sub = null;
    let sup = null;
    for (;;) {
      this.skipSpace();
      const c = this.peek();
      if (c === '_' && sub == null) {
        this.i++;
        sub = this.group().xml;
      } else if (c === '^' && sup == null) {
        this.i++;
        sup = this.group().xml;
      } else break;
    }
    if (sub == null && sup == null) return a.xml;
    if (a.limits) {
      if (sub != null && sup != null) return `<munderover>${a.xml}${sub}${sup}</munderover>`;
      return sub != null ? `<munder>${a.xml}${sub}</munder>` : `<mover>${a.xml}${sup}</mover>`;
    }
    if (sub != null && sup != null) return `<msubsup>${a.xml}${sub}${sup}</msubsup>`;
    return sub != null ? `<msub>${a.xml}${sub}</msub>` : `<msup>${a.xml}${sup}</msup>`;
  }

  atom() {
    this.skipSpace();
    const c = this.peek();
    if (c == null) return null;
    if (c === '{') return this.group();
    if (c === '\\') return this.command();
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(this.s[this.i + 1] ?? ''))) {
      const m = /^[0-9]*\.?[0-9]+/.exec(this.s.slice(this.i));
      this.i += m[0].length;
      return { xml: `<mn>${m[0]}</mn>` };
    }
    this.i++;
    if (/\p{L}/u.test(c)) return { xml: `<mi>${xml(c)}</mi>` };
    if (c === "'") return { xml: '<mo>′</mo>' };
    if (c === '-') return { xml: '<mo>−</mo>' };
    // Plain brackets keep their size; only \left … \right delimiters stretch.
    if ('()[]|'.includes(c)) return { xml: `<mo stretchy="false">${c}</mo>` };
    return { xml: `<mo>${xml(c)}</mo>` };
  }

  command() {
    this.i++; // backslash
    const m = /^([A-Za-z]+|.)/.exec(this.s.slice(this.i));
    const name = m[0];
    this.i += name.length;
    if (name === '\\') return { xml: '<mspace linebreak="newline"/>' };
    if (SPACES[name] != null) return { xml: `<mspace width="${SPACES[name]}"/>` };
    if (GREEK[name]) return { xml: `<mi>${GREEK[name]}</mi>` };
    if (BIGOPS[name]) return { xml: `<mo largeop="true" movablelimits="false">${BIGOPS[name]}</mo>`, limits: true };
    if (FUNCS[name]) return { xml: `<mi mathvariant="normal">${FUNCS[name]}</mi>`, limits: LIMIT_FUNCS.has(name), func: true };
    if (SYMS[name]) {
      const stretch = ['lceil', 'rceil', 'lfloor', 'rfloor', 'lVert', 'rVert', 'vert'].includes(name);
      return { xml: `<mo${stretch ? ' stretchy="true"' : ''}>${SYMS[name]}</mo>` };
    }
    switch (name) {
      case 'frac':
      case 'dfrac': {
        const a = this.group().xml;
        const b = this.group().xml;
        return { xml: `<mfrac>${a}${b}</mfrac>` };
      }
      case 'sqrt':
        return { xml: `<msqrt>${this.group().xml}</msqrt>` };
      case 'text':
        // MathML trims spaces at the edges of <mtext>; keep them as non-breaking spaces.
        return { xml: `<mtext>${xml(this.rawGroup()).replace(/^ +| +$/g, (m) => '\u00a0'.repeat(m.length))}</mtext>` };
      case 'mathrm':
      case 'operatorname':
        return { xml: `<mi mathvariant="normal">${xml(this.rawGroup())}</mi>` };
      case 'mathbf':
        return { xml: `<mi mathvariant="bold">${xml(this.rawGroup())}</mi>` };
      case 'mathbb': {
        const t = this.rawGroup();
        return { xml: `<mi>${BB[t] ?? xml(t)}</mi>` };
      }
      case 'bar':
        return { xml: `<mover accent="true">${this.group().xml}<mo>¯</mo></mover>` };
      case 'hat':
        return { xml: `<mover accent="true">${this.group().xml}<mo>^</mo></mover>` };
      case 'left': {
        // Group the fenced content so the delimiters stretch to it, not to the whole equation.
        const open = this.delimiter();
        const inner = this.list(undefined, true);
        if (this.s.startsWith('\\right', this.i)) this.i += '\\right'.length;
        const close = this.delimiter();
        return { xml: `<mrow>${open}${inner.join('')}${close}</mrow>` };
      }
      case 'right':
        return { xml: this.delimiter() };
      case 'cases': {
        const rows = splitTop(this.rawGroup(), '\\\\').map((r) =>
          `<mtr>${splitTop(r, '&').map((cell) => `<mtd>${toMathML(cell.trim())}</mtd>`).join('')}</mtr>`,
        );
        return { xml: `<mrow><mo stretchy="true">{</mo><mtable columnalign="left left" columnspacing="1.2em">${rows.join('')}</mtable></mrow>` };
      }
      default:
        return { xml: `<mtext>${xml(name)}</mtext>` };
    }
  }
}

/** Splits at a separator that is not inside braces. */
function splitTop(s, sep) {
  const out = [];
  let depth = 0;
  let last = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '{') depth++;
    else if (s[i] === '}') depth--;
    else if (depth === 0 && s.startsWith(sep, i)) {
      out.push(s.slice(last, i));
      last = i + sep.length;
      i += sep.length - 1;
    }
  }
  out.push(s.slice(last));
  return out;
}

export function toMathML(src) {
  const p = new Parser(src);
  return mrow(p.list(undefined));
}

/** Inline math. */
export const tex = (src) => `<math>${toMathML(src)}</math>`;

/** Display equation, optionally with a tag (e.g. "(1)") and a short caption. */
export function eq(src, { tag = '', caption = '' } = {}) {
  return `<div class="eq"><div class="eq-body"><math display="block">${toMathML(src)}</math></div>${tag ? `<span class="eq-tag">${tag}</span>` : ''}${caption ? `<div class="eq-caption">${caption}</div>` : ''}</div>`;
}

/** Symbol legend: rows of [tex symbol, description html]. */
export function legend(rows) {
  return `<dl class="symbols">${rows.map(([s, d]) => `<dt>${tex(s)}</dt><dd>${d}</dd>`).join('')}</dl>`;
}
