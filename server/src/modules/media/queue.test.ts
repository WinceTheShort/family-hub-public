import { describe, expect, it } from 'vitest';
import { createQueue } from './queue.js';

/** Jobs that wait until the test lets them finish. */
function jobs() {
  const started: string[] = [];
  const finish = new Map<string, (fail?: Error) => void>();
  const job = (name: string) => () => {
    started.push(name);
    return new Promise<string>((resolve, reject) => {
      finish.set(name, (fail) => (fail ? reject(fail) : resolve(name)));
    });
  };
  return { started, finish, job };
}

/** Lets everything that's ready to run do so. */
const settle = () => new Promise((resolve) => setImmediate(resolve));
const staying = () => new AbortController().signal;

describe('createQueue', () => {
  it('runs only so many at once, in the order asked', async () => {
    const enqueue = createQueue<string>(2);
    const { started, finish, job } = jobs();
    const results = ['a', 'b', 'c', 'd'].map((name) =>
      enqueue(name, staying(), job(name)),
    );

    await settle();
    expect(started).toEqual(['a', 'b']);
    finish.get('b')!();
    await settle();
    expect(started).toEqual(['a', 'b', 'c']);
    finish.get('a')!();
    await settle();
    expect(started).toEqual(['a', 'b', 'c', 'd']);
    finish.get('c')!();
    finish.get('d')!();
    expect(await Promise.all(results)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('shares a job that is waiting or running', async () => {
    const enqueue = createQueue<string>(1);
    const { started, finish, job } = jobs();
    const running = [
      enqueue('a', staying(), job('a')),
      enqueue('a', staying(), job('a')),
    ];
    const waiting = [
      enqueue('b', staying(), job('b')),
      enqueue('b', staying(), job('b')),
    ];

    await settle();
    finish.get('a')!();
    await settle();
    finish.get('b')!();

    expect(await Promise.all([...running, ...waiting])).toEqual([
      'a',
      'a',
      'b',
      'b',
    ]);
    expect(started).toEqual(['a', 'b']);
  });

  it('runs a key again once its job is over', async () => {
    const enqueue = createQueue<number>(1);
    let runs = 0;
    const run = async () => ++runs;

    expect(await enqueue('a', staying(), run)).toBe(1);
    await settle();
    expect(await enqueue('a', staying(), run)).toBe(2);
  });

  it('drops a waiting job that nobody wants any more', async () => {
    const enqueue = createQueue<string>(1);
    const { started, finish, job } = jobs();
    const leaving = new AbortController();
    const first = enqueue('a', staying(), job('a'));
    const dropped = enqueue('b', leaving.signal, job('b'));
    const after = enqueue('c', staying(), job('c'));

    await settle();
    leaving.abort();
    finish.get('a')!();
    await settle();
    expect(started).toEqual(['a', 'c']);
    finish.get('c')!();

    expect(await Promise.all([first, dropped, after])).toEqual([
      'a',
      undefined,
      'c',
    ]);
  });

  it('keeps a job that someone still wants', async () => {
    const enqueue = createQueue<string>(1);
    const { started, finish, job } = jobs();
    const leaving = new AbortController();
    void enqueue('a', staying(), job('a'));
    const left = enqueue('b', leaving.signal, job('b'));
    const stayed = enqueue('b', staying(), job('b'));

    await settle();
    leaving.abort();
    finish.get('a')!();
    await settle();
    finish.get('b')!();

    expect(await stayed).toBe('b');
    expect(await left).toBe('b');
    expect(started).toEqual(['a', 'b']);
  });

  it('finishes a job that has started, even if everyone leaves', async () => {
    const enqueue = createQueue<string>(1);
    const { finish, job } = jobs();
    const leaving = new AbortController();
    const result = enqueue('a', leaving.signal, job('a'));

    await settle();
    leaving.abort();
    finish.get('a')!();

    expect(await result).toBe('a');
  });

  it('carries on after a job fails, even one that throws at once', async () => {
    const enqueue = createQueue<string>(1);
    const { finish, job } = jobs();
    const failing = enqueue('a', staying(), job('a'));
    const throwing = enqueue('b', staying(), () => {
      throw new Error('at once');
    });
    const fine = enqueue('c', staying(), job('c'));
    const outcomes = Promise.allSettled([failing, throwing, fine]);

    await settle();
    finish.get('a')!(new Error('later'));
    await settle();
    finish.get('c')!();

    expect(await outcomes).toMatchObject([
      { status: 'rejected', reason: { message: 'later' } },
      { status: 'rejected', reason: { message: 'at once' } },
      { status: 'fulfilled', value: 'c' },
    ]);
  });
});
