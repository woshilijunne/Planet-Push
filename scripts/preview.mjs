import { readWatches, readConfig } from '../src/config.js';
import { createSource } from '../src/sources/index.js';

const selected = process.argv[2] || readWatches()[0]?.id;
const watch = readWatches().find((item) => item.id === selected);
if (!watch) { console.error('WATCH_NOT_FOUND'); process.exitCode = 1; }
else {
  const source = createSource(readConfig(process.env, watch));
  try {
    const result = await source.scan();
    console.log(JSON.stringify({ watchId: selected, fetchedAt: new Date().toISOString(), ...result }, null, 2));
  } catch (error) { console.error(error.code || 'PREVIEW_FAILED'); process.exitCode = 1; }
  finally { await source.close(); }
}
