import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { LocalStorage } from '@gitroom/nestjs-libraries/upload/local.storage';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';

// The same checks on the upload volume (MEDIA_STORE unset) and on the shared
// media store. The store run needs a Garage with a bucket and a key:
//   GARAGE_TEST_ENDPOINT=http://localhost:3900 MEDIA_STORE_BUCKET=… MEDIA_STORE_REGION=garage \
//   MEDIA_STORE_ACCESS_KEY_ID=… MEDIA_STORE_SECRET_ACCESS_KEY=… \
//   pnpm exec vitest run --config vitest.fork.config.mts uploads
const garage = process.env.GARAGE_TEST_ENDPOINT;
// One pixel PNG, so the type sniffing accepts it
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);
const PREFIX = 'https://app.test/uploads/';
const keyOf = (path: string) => path.slice(PREFIX.length);

for (const kind of ['volume', 'store'] as const) {
  describe.skipIf(kind === 'store' && !garage)(`local storage on the ${kind}`, () => {
    const saved = { ...process.env };
    let dir: string;
    const storage = () => new LocalStorage(dir, UploadFactory.uploadsStore());

    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), 'uploads-'));
      process.env.FRONTEND_URL = 'https://app.test';
      process.env.UPLOAD_DIRECTORY = dir;
      delete process.env.STORAGE_PROVIDER;
      if (kind === 'store') {
        process.env.MEDIA_STORE = 's3';
        process.env.MEDIA_STORE_ENDPOINT = garage;
        process.env.MEDIA_STORE_ROOT = `/postiz-test-${Math.random().toString(16).slice(2, 10)}`;
      } else {
        delete process.env.MEDIA_STORE;
      }
    });
    afterAll(async () => {
      const store = UploadFactory.uploadsStore();
      for (const key of await store.list('', true)) await store.remove(key);
      rmSync(dir, { recursive: true, force: true });
      process.env = saved;
    });

    it('keeps the /uploads/YYYY/MM/DD/<name> links', async () => {
      const file = await storage().uploadFile({ buffer: PNG, mimetype: 'image/png' } as Express.Multer.File);
      expect(file.path).toMatch(/^https:\/\/app\.test\/uploads\/\d{4}\/\d{2}\/\d{2}\/[0-9a-f]+\.png$/);
      // On the volume the file is where nginx serves it from; in the store it isn't on disk at all
      expect(existsSync(join(dir, keyOf(file.path)))).toBe(kind === 'volume');
      expect(await UploadFactory.uploadsStore().get(keyOf(file.path))).toEqual(PNG);
      expect(UploadFactory.uploadsOnDisk()).toBe(kind === 'volume');
    });

    it('streams an upload in, and leaves nothing behind when the stream fails', async () => {
      const done = await storage().uploadStream(Readable.from([PNG]), 'image/png', 'png');
      expect(await UploadFactory.uploadsStore().get(keyOf(done.path))).toEqual(PNG);

      const before = await UploadFactory.uploadsStore().list('', true);
      const failing = new Readable({
        read() {
          this.push(PNG);
          this.destroy(new Error('size cap'));
        },
      });
      await expect(storage().uploadStream(failing, 'video/mp4', 'mp4')).rejects.toThrow('size cap');
      expect(await UploadFactory.uploadsStore().list('', true)).toEqual(before);
    });

    it('removes by link or by path, and only inside the uploads', async () => {
      const a = await storage().uploadFile({ buffer: PNG, mimetype: 'image/png' } as Express.Multer.File);
      const b = await storage().uploadFile({ buffer: PNG, mimetype: 'image/png' } as Express.Multer.File);
      await storage().removeFile(a.path);
      await storage().removeFile(join(dir, keyOf(b.path)));
      expect(await UploadFactory.uploadsStore().has(keyOf(a.path))).toBe(false);
      expect(await UploadFactory.uploadsStore().has(keyOf(b.path))).toBe(false);

      const outside = join(dirname(dir), `${Math.random().toString(16).slice(2)}.png`);
      writeFileSync(outside, PNG);
      await expect(storage().removeFile(outside)).rejects.toThrow('Unsafe file path');
      await expect(storage().removeFile(`${PREFIX}../${outside.split('/').pop()}`)).rejects.toThrow('Unsafe file path');
      expect(existsSync(outside)).toBe(true);
      rmSync(outside);
    });

    it.skipIf(kind === 'volume')('removes the old copy on the volume too', async () => {
      // A file uploaded before the move: on the volume and copied into the store
      const key = '2025/01/02/old.png';
      mkdirSync(join(dir, '2025/01/02'), { recursive: true });
      writeFileSync(join(dir, key), PNG);
      await UploadFactory.uploadsStore().put(key, PNG, 'image/png');
      await storage().removeFile(PREFIX + key);
      expect(await UploadFactory.uploadsStore().has(key)).toBe(false);
      expect(existsSync(join(dir, key))).toBe(false);
    });
  });
}
