// Parse each script with acorn and print its syntax tree without positions or raw spellings,
// so two files that differ only in layout, quotes or comments give the same tree.
const acorn = require('acorn'), fs = require('fs');
const scripts = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const strip = (n) => {
  if (Array.isArray(n)) return n.map(strip);
  if (!n || typeof n !== 'object') return n;
  const o = {};
  for (const k of Object.keys(n).sort()) {
    if (k === 'start' || k === 'end' || k === 'loc' || k === 'range' || k === 'raw') continue;
    if (k === 'value' && n.type === 'Literal' && n.regex) continue;   // regex value is an object; pattern/flags are kept
    if (k === 'value' && n.type === 'TemplateElement') { o.value = { cooked: n.value.cooked }; continue; }
    o[k] = strip(n[k]);
  }
  return o;
};
const out = scripts.map((s) => {
  try { return JSON.stringify(strip(acorn.parse(s, { ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true }))); }
  catch (e) { return 'PARSE ERROR: ' + e.message; }
});
fs.writeFileSync(process.argv[3], JSON.stringify(out));
