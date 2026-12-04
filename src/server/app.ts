// The local server: the web client's files and the same /api that runs on Vercel.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createApi, services, type Services, type Setup } from './api.ts';
import { SECURITY_HEADERS } from './headers.ts';

export interface Options extends Setup {
  port: number;
  publicDir: string;
}

const FILES: Record<string, [string, string]> = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/privacy': ['privacy.html', 'text/html; charset=utf-8'],
};

export async function startServer(options: Options): Promise<{ port: number; services: Services; close: () => Promise<void> }> {
  const made = services(options);
  const api = createApi(made);

  const http = createServer(async (request, response) => {
    const path = (request.url ?? '/').split('?')[0]!;
    if (path === '/health') request.url = '/api/health';
    if (path.startsWith('/api/') || path === '/health') return api(request, response);
    const file = FILES[path];
    if (!file) {
      response.writeHead(404).end('Not found');
      return;
    }
    try {
      const body = await readFile(join(options.publicDir, file[0]));
      response.writeHead(200, { ...SECURITY_HEADERS, 'content-type': file[1], 'cache-control': 'no-cache' });
      response.end(body);
    } catch {
      response.writeHead(500).end('The client has not been built. Run: npm run build');
    }
  });

  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(options.port, resolve);
  });
  const address = http.address();

  return {
    port: typeof address === 'object' && address ? address.port : options.port,
    services: made,
    close: async () => {
      http.closeAllConnections();
      await new Promise<void>((resolve) => http.close(() => resolve()));
      await made.db?.close();
    },
  };
}
