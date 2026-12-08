// Inlines src/engine.js into src/app.html -> index.html (single-file deploy).
import { readFileSync, writeFileSync } from 'node:fs';
const html = readFileSync('src/app.html', 'utf8');
const engine = readFileSync('src/engine.js', 'utf8');
writeFileSync('index.html', html.replace('/*ENGINE*/', () => engine));
console.log('index.html built', (html.length + engine.length) / 1024 | 0, 'KB');
