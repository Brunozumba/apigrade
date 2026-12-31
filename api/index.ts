import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from '../server.ts';
import { store } from '../src/server/store.ts';
import { assertEncryptionKeyReady } from '../src/server/crypto.ts';

let initPromise: Promise<ReturnType<typeof createApp>> | null = null;

async function getReadyApp() {
  if (!initPromise) {
    initPromise = (async () => {
      assertEncryptionKeyReady();
      await store.init();
      return createApp({ serveStaticFrontend: false });
    })();
  }
  return initPromise;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const app = await getReadyApp();
  await new Promise<void>((resolve) => {
    res.once('finish', resolve);
    res.once('close', resolve);
    app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
  });
  // Vercel may freeze the function immediately after the response. Flush any
  // state mutation before the invocation is allowed to finish.
  await store.flushPending();
}
