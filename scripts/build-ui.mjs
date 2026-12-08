import { build } from 'esbuild';

await build({ entryPoints: ['ui/app.js'], outfile: 'public/assets/app.js', bundle: true, minify: true,
  format: 'esm', target: ['chrome110', 'safari16'], legalComments: 'eof' });
console.log('Console assets built.');
