// Builds three things:
//   dist/public/        the web client served by the room server (online play on)
//   dist/settled.html     one self-contained file: computer and pass-and-play games
//   dist/server.js      the room server
import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

// Fonts (SIL Open Font License) are embedded, so the game looks right even offline.
const LATIN = 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD';
async function face(family, pack, weight) {
  const data = await readFile(`node_modules/@fontsource/${pack}/files/${pack}-latin-${weight}-normal.woff2`);
  return `@font-face{font-family:'${family}';font-weight:${weight};font-display:swap;src:url(data:font/woff2;base64,${data.toString('base64')}) format('woff2');unicode-range:${LATIN}}`;
}
const faces = await Promise.all([
  ...[500, 600, 700].map((weight) => face('Fredoka', 'fredoka', weight)),
  ...[600, 700, 800].map((weight) => face('Nunito', 'nunito', weight)),
]);
const css = faces.join('\n') + '\n' + (await readFile('src/client/styles.css', 'utf8'));

async function client(online) {
  const result = await build({
    entryPoints: ['src/client/main.tsx'],
    bundle: true,
    minify: true,
    format: 'iife',
    target: 'es2022',
    jsx: 'automatic',
    jsxImportSource: 'preact',
    define: { __ONLINE__: String(online) },
    legalComments: 'eof',
    loader: { '.webp': 'dataurl' },
    write: false,
  });
  return result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
}

const head = (style) => `<title>Settled</title>
<style>${style}</style>`;

const page = (body) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="description" content="Settled: build roads, raise forts and rule a bright island. A strategy board game for 2 to 4 players.">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Cpath d='M16 1 29 8.5v15L16 31 3 23.5v-15Z' fill='%23ff7a00'/%3E%3Cpath d='M9 22v-9h3v3h2.500v-3h3v3H20v-3h3v9Z' fill='%23ffffff'/%3E%3C/svg%3E">
${body}
</html>`;

await mkdir('dist/public', { recursive: true });

const online = await client(true);
await writeFile('dist/public/app.js', online);
await writeFile('dist/public/index.html', page(`${head(css)}\n</head>\n<body>\n<div id="settled"></div>\n<script src="/app.js"></script>\n</body>`));

const offline = await client(false);
// A bare fragment for hosts that add their own page skeleton, and a full page to double-click.
// The panels keep clear of a phone's side bars, so the fragment may run edge to edge.
await writeFile('dist/settled.fragment.html', `<meta name="claude:viewport-fit-sides" content="cover">\n${head(css)}\n<div id="settled"></div>\n<script>${offline}</script>\n`);
await writeFile('dist/settled.html', page(`${head(css)}\n</head>\n<body>\n<div id="settled"></div>\n<script>${offline}</script>\n</body>`));

await build({
  entryPoints: ['src/server/index.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  packages: 'external',
  outfile: 'dist/server.js',
});

console.log(`built: client ${(online.length / 1024).toFixed(0)} KB, single file ${(offline.length / 1024).toFixed(0)} KB`);
