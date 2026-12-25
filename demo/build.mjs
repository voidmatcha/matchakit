import { build } from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const root = new URL('./', import.meta.url);
const result = await build({
  entryPoints: [fileURLToPath(new URL('app.js', root))],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['es2022'],
  minify: true,
  write: false,
  legalComments: 'none',
});
const js = result.outputFiles[0].text.replaceAll('</script', '<\\/script');
const html = (await readFile(new URL('index.html', root), 'utf8')).replace(
  '<!-- APP -->',
  '<script>' + js + '</script>',
);
await mkdir(new URL('dist/', root), { recursive: true });
await writeFile(new URL('dist/index.html', root), html);
console.log('Offline playground', Buffer.byteLength(html), 'bytes');
