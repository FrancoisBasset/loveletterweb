import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = path.join(root, 'dist');
const threeLicense = await readFile(path.join(root, 'node_modules/three/LICENSE'), 'utf8');
await build({
  absWorkingDir: root,
  entryPoints: ['src/table-scene.js'],
  outfile: path.join(dist, 'table-scene.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  banner: { js: `/*! Three.js\n${threeLicense.trim()}\n*/` },
});

const mime = { '.webmanifest': 'application/manifest+json; charset=utf-8', '.webp': 'image/webp', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.html': 'text/html; charset=utf-8' };
const paths = [
  ...(await readdir(dist)).filter(file => /\.(html|js|css|webmanifest)$/.test(file)),
  ...(await readdir(path.join(dist, 'assets'))).filter(file => /\.(webp|json)$/.test(file)).map(file => 'assets/' + file),
].sort();
const files = await Promise.all(paths.map(async file => {
  const bytes = await readFile(path.join(dist, file));
  const ext = path.extname(file);
  const binary = ext === '.webp';
  return ['/' + file, {
    mime: mime[ext], binary,
    etag: '"' + createHash('sha256').update(bytes).digest('hex').slice(0, 32) + '"',
    content: bytes.toString(binary ? 'base64' : 'utf8'),
  }];
}));
await build({
  absWorkingDir: root,
  stdin: { contents: "import { createSite } from './server/site.js'; import assets from 'game:assets'; export default createSite(assets);", resolveDir: root, sourcefile: 'loveletter-worker.js' },
  plugins: [{ name: 'public-game-files', setup(builder) {
    builder.onResolve({ filter: /^game:assets$/ }, () => ({ path: 'public', namespace: 'game' }));
    builder.onLoad({ filter: /.*/, namespace: 'game' }, () => ({ contents: JSON.stringify(Object.fromEntries(files)), loader: 'json' }));
  } }],
  bundle: true, format: 'esm', platform: 'browser', target: 'es2022', outfile: path.join(dist, 'server/index.js'),
});
await mkdir(path.join(dist, '.openai'), { recursive: true });
await copyFile(path.join(root, '.openai/hosting.json'), path.join(dist, '.openai/hosting.json'));
console.log('Worker et ' + files.length + ' ressources du jeu prêts.');
