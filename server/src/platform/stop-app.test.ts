import http from 'node:http';
import net from 'node:net';
import { PassThrough } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { CUT_AFTER_MS, stopApp } from './stop-app.js';

// Real connections to a listening server: `inject` has none, and they're what
// stopping is about.
describe('stopping the API', () => {
  let app: FastifyInstance;
  let port: number;
  /** The answer to `/slow`: it ends when a test ends it. */
  let answer: PassThrough;
  let closed: boolean;
  const cleanUp: (() => void)[] = [];

  async function start() {
    app = Fastify();
    closed = false;
    app.addHook('onClose', async () => void (closed = true));
    app.get('/slow', (_request, reply) => {
      answer = new PassThrough();
      answer.write('first');
      return reply.send(answer);
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    port = (app.server.address() as net.AddressInfo).port;
  }

  afterEach(async () => {
    // Also after a failed test, so that nothing keeps the run waiting.
    app.server.closeAllConnections();
    for (const done of cleanUp.splice(0)) done();
    await app.close();
  });

  /**
   * Asks for `/slow` over a connection that's kept for reuse, as browsers do.
   * Returns when the answer has started.
   */
  async function download() {
    const agent = new http.Agent({ keepAlive: true });
    cleanUp.push(() => agent.destroy());
    const response = await new Promise<http.IncomingMessage>(
      (resolve, reject) => {
        http
          .get({ host: '127.0.0.1', port, path: '/slow', agent }, resolve)
          .on('error', reject);
      },
    );
    let text = '';
    response.on('data', (chunk: Buffer) => (text += chunk.toString()));
    response.on('error', () => {});
    const ended = new Promise<{ text: string; complete: boolean }>((resolve) =>
      response.on('close', () =>
        resolve({ text, complete: response.complete }),
      ),
    );
    return { ended };
  }

  it('stops soon after a request that was under way has finished', async () => {
    await start();
    const { ended } = await download();

    // A long limit, so that only closing the finished connection can help here.
    const began = Date.now();
    const stopped = stopApp(app, { cutAfterMs: 60_000 });
    await sleep(100);
    answer.end(' last');
    await stopped;

    expect(await ended).toEqual({ text: 'first last', complete: true });
    // Without it, the connection stays for 72 seconds.
    expect(Date.now() - began).toBeLessThan(4000);
    expect(closed).toBe(true);
  }, 10_000);

  it('gives a request time to finish before cutting it off', async () => {
    await start();
    const { ended } = await download();

    const stopped = stopApp(app, { cutAfterMs: 3000 });
    await sleep(1500);
    expect(closed).toBe(false);
    answer.end(' last');
    await stopped;

    expect(await ended).toEqual({ text: 'first last', complete: true });
  }, 10_000);

  it("cuts off a download that doesn't finish", async () => {
    await start();
    const { ended } = await download();

    await stopApp(app, { cutAfterMs: 300 });

    expect(await ended).toEqual({ text: 'first', complete: false });
    expect(closed).toBe(true);
  }, 10_000);

  it('cuts off half a request', async () => {
    await start();
    const socket = net.connect(port, '127.0.0.1');
    cleanUp.push(() => socket.destroy());
    socket.on('error', () => {});
    await new Promise((resolve) => socket.once('connect', resolve));
    socket.write('GET /slow HTTP/1.1\r\nHost: x\r\n');
    await sleep(100);

    await stopApp(app, { cutAfterMs: 300 });

    expect(closed).toBe(true);
  }, 10_000);

  it("finishes well before Docker's 10 seconds are up", () => {
    expect(CUT_AFTER_MS).toBeLessThanOrEqual(5000);
  });
});
