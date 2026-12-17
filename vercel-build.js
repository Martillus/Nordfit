#!/usr/bin/env node
/* Despliegue en Vercel → genera dist/
   · /            la web real (carpeta app/): web pública, área de clientes y /admin, conectada a Supabase
   · /demo/       la portada con las tres entradas y, en /demo/web/, la maqueta con datos de ejemplo
   Uso: node vercel-build.js */
const fs = require('fs');
const path = require('path');

const root = __dirname;
const out = path.join(root, 'dist');
const copy = (from, to) => {
  const skip = new Set(['src', 'build.js', 'README.md'].map(f => path.join(from, f)));
  fs.cpSync(from, to, { recursive: true, filter: p => !skip.has(p) });
};

fs.rmSync(out, { recursive: true, force: true });
copy(path.join(root, 'app'), out);
copy(path.join(root, 'prototipo-reservas'), path.join(out, 'demo', 'web'));
fs.copyFileSync(path.join(root, 'vercel', 'lanzador.html'), path.join(out, 'demo', 'index.html'));

// Cada despliegue lleva su propia versión en los CSS y JS (?v=...) para que el
// navegador nunca use una copia antigua guardada
const version = Date.now().toString(36);
for (const dir of [out, path.join(out, 'demo', 'web')]) {
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.html'))) {
    const file = path.join(dir, f);
    const html = fs.readFileSync(file, 'utf8').replace(/((?:src|href)="assets\/[^"?]+\.(?:js|css))"/g, `$1?v=${version}"`);
    fs.writeFileSync(file, html);
  }
}
// Cloudflare Pages: mismas rutas que vercel.json (/admin y /demo ya funcionan solos)
fs.writeFileSync(path.join(out, '_redirects'), '/web /demo/web/index.html 301\n/web/* /demo/web/:splat 301\n');
fs.writeFileSync(path.join(out, '_headers'), '/*\n  Cache-Control: public, max-age=0, must-revalidate\n');
console.log('✓ dist/ listo');
