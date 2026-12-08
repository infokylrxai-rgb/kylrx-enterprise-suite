// One-off normaliser (kept so it can be re-run on new pages): calmer text across the app.
//  - font-weight 800/900 -> 700 (still bold, no longer "black")
//  - text-transform: uppercase -> none (labels show as written: "Total Provisioning")
//  - positive letter-spacing -> normal (the wide tracking only suited capitals); negative kept
// Skips vendor bundles, generated Tailwind snapshots, tests and the netlify copy.
const fs = require('fs');
const { execSync } = require('child_process');
const dry = process.argv.includes('--dry');
const files = execSync('git ls-files "*.html" "*.css" "*.js" "*.mjs"', { cwd: __dirname + '/..' }).toString().split('\n').filter(Boolean)
  .filter(f => !/^(netlify_site|tests|node_modules|assets\/vendor)\//.test(f) && !/\.min\.|\.tailwind\.css$|^lucide|\.test\.|^tools\/calm-type\.js$/.test(f));
const counts = { weight: 0, upper: 0, spacing: 0, files: 0 };
for (const f of files) {
  const p = __dirname + '/../' + f;
  const src = fs.readFileSync(p, 'utf8');
  let out = src
    .replace(/font-weight:(\s*)(800|900)\b/g, (m, s) => { counts.weight++; return 'font-weight:' + s + '700'; })
    .replace(/fontWeight(\s*=\s*)(['"])(800|900)\2/g, (m, s, q) => { counts.weight++; return 'fontWeight' + s + q + '700' + q; })
    .replace(/text-transform:(\s*)uppercase\b/g, (m, s) => { counts.upper++; return 'text-transform:' + s + 'none'; })
    .replace(/letter-spacing:(\s*)(\d*\.?\d+)(em|px|rem)\b/g, (m, s, n, u) => {
      if (parseFloat(n) === 0) return m;
      counts.spacing++; return 'letter-spacing:' + s + 'normal';
    });
  if (out !== src) { counts.files++; if (!dry) fs.writeFileSync(p, out); }
}
console.log(counts);
