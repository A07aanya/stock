// Inlines src/engine.js into src/app.html -> index.html (single-file app).
// Also writes public/index.html, the directory Vercel serves.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const html = readFileSync('src/app.html', 'utf8');
const engine = readFileSync('src/engine.js', 'utf8');
const out = html.replace('/*ENGINE*/', () => engine);
writeFileSync('index.html', out);
mkdirSync('public', { recursive: true });
writeFileSync('public/index.html', out);
console.log('index.html built', out.length / 1024 | 0, 'KB');
