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
// Cabeceras de seguridad para toda la web (CSP, anti-clickjacking, HSTS...),
// además de la caché. Los orígenes de script-src/style-src/font-src/connect-src
// son justo los que usa la web: GSAP y Lenis por CDN, Google Fonts y Supabase
// (para el área de clientes). Si en el futuro se añade un recurso externo
// nuevo (otro CDN, otra API), hay que añadir aquí su origen o el navegador lo bloqueará.
fs.writeFileSync(path.join(out, '_headers'), `/*
  Cache-Control: public, max-age=0, must-revalidate
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Strict-Transport-Security: max-age=31536000; includeSubDomains; preload
  Permissions-Policy: geolocation=(), camera=(), microphone=(), payment=()
  Content-Security-Policy: default-src 'self'; script-src 'self' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self' https://tehxpaqkrimskaorerys.supabase.co; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'
`);
console.log('✓ dist/ listo');
