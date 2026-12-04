import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './app.ts';

const here = dirname(fileURLToPath(import.meta.url));
const server = await startServer({ port: Number(process.env.PORT) || 3000, publicDir: join(here, 'public') });
console.log(`Settled is ready on http://localhost:${server.port}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => void server.close().then(() => process.exit(0)));
}
