import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { blobs } from '@alprints/media-store';
import { GET } from './route';

// /uploads served from the upload volume (MEDIA_STORE unset) and from the
// shared media store; the store run needs the GARAGE_TEST_ENDPOINT and
// MEDIA_STORE_* settings described in local.storage.spec.ts.
const garage = process.env.GARAGE_TEST_ENDPOINT;
const BODY = Buffer.from('0123456789abcdef');

const serve = (key: string, range?: string) =>
  GET(
    new NextRequest(`https://app.test/uploads/${key}`, {
      headers: range ? { range } : {},
    }),
    { params: Promise.resolve({ path: key.split('/') }) }
  );

for (const kind of ['volume', 'store'] as const) {
  describe.skipIf(kind === 'store' && !garage)(`/uploads from the ${kind}`, () => {
    const saved = { ...process.env };
    let dir: string;
    const store = () => blobs(process.env, { diskRoot: process.env.UPLOAD_DIRECTORY });

    beforeAll(async () => {
      dir = mkdtempSync(join(tmpdir(), 'uploads-route-'));
      process.env.UPLOAD_DIRECTORY = dir;
      if (kind === 'store') {
        process.env.MEDIA_STORE = 's3';
        process.env.MEDIA_STORE_ENDPOINT = garage;
        process.env.MEDIA_STORE_ROOT = `/postiz-route-test-${Math.random().toString(16).slice(2, 10)}`;
      } else {
        delete process.env.MEDIA_STORE;
      }
      await store().put('2026/12/26/clip.mp4', BODY, 'video/mp4');
    });
    afterAll(async () => {
      for (const key of await store().list('', true)) await store().remove(key);
      rmSync(dir, { recursive: true, force: true });
      process.env = saved;
    });

    it('serves the whole file', async () => {
      const res = await serve('2026/12/26/clip.mp4');
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('video/mp4');
      expect(res.headers.get('content-length')).toBe(String(BODY.length));
      expect(res.headers.get('accept-ranges')).toBe('bytes');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(Buffer.from(await res.arrayBuffer())).toEqual(BODY);
    });

    it('serves a byte range, as the video platforms ask for', async () => {
      const res = await serve('2026/12/26/clip.mp4', 'bytes=4-7');
      expect(res.status).toBe(206);
      expect(res.headers.get('content-range')).toBe(`bytes 4-7/${BODY.length}`);
      expect(Buffer.from(await res.arrayBuffer()).toString()).toBe('4567');
      expect((await serve('2026/12/26/clip.mp4', `bytes=${BODY.length}-`)).status).toBe(416);
    });

    it('answers 404 for missing files and paths outside the uploads', async () => {
      expect((await serve('2026/12/26/missing.mp4')).status).toBe(404);
      expect((await serve('../../etc/passwd')).status).toBe(404);
      expect((await serve('')).status).toBe(404);
    });
  });
}
