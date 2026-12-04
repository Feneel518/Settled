import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './app.ts';

const here = dirname(fileURLToPath(import.meta.url));
const server = await startServer({ port: Number(process.env.PORT) || 3000, publicDir: join(here, 'public') });
const { accounts, auth, live } = server.services;
console.log(`Settled is ready on http://localhost:${server.port}`);
console.log(`database: ${accounts ? 'on' : 'off (rooms are kept in memory)'}, sign-in: ${auth ? 'on' : 'off'}, live updates: ${live ? 'on' : 'off (browsers ask repeatedly)'}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => void server.close().then(() => process.exit(0)));
}
