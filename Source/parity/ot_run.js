// Live-editing rules, browser side: read the cases written by ot_parity.py, answer with transform() and apply() from live.js.
const { Op } = require('../src/engine/live.js');
const fs = require('fs');
const cases = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const out = cases.map(({ text, a, b }) => {
  try {
    const A = new Op(a), B = new Op(b), [ap, bp] = Op.transform(A, B);
    return { ap: ap.ops, bp: bp.ops, x: bp.apply(A.apply(text)), y: ap.apply(B.apply(text)), norm: [A.ops, B.ops] };
  } catch (e) { return { error: String(e.message || e) }; }
});
fs.writeFileSync(process.argv[3], JSON.stringify(out));
