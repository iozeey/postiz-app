import { IUploadProvider, UploadedStream } from './upload.interface';
import { resolve, sep } from 'path';
import { Readable } from 'stream';
import { BlobStore } from '@alprints/media-store';
import { unlink } from 'fs/promises';
import { isSafePublicHttpsUrl } from '@gitroom/nestjs-libraries/dtos/webhooks/webhook.url.validator';
import { ssrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';
import { parseDataUrl } from '@gitroom/nestjs-libraries/upload/data.url';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { fileTypeFromBuffer } = require('file-type');

const LOCAL_STORAGE_ALLOWED_MIME = new Set<string>([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/bmp',
  'image/tiff',
  'video/mp4',
  'audio/mpeg',
  'audio/mp4',
  'audio/wav',
  'audio/ogg',
]);
export class LocalStorage implements IUploadProvider {
  // The store holds the bytes (UploadFactory.uploadsStore): the folder
  // uploadDirectory itself, or the shared media store
  constructor(private uploadDirectory: string, private store: BlobStore) {}

  // Files are keyed YYYY/MM/DD/<random name>
  private newFilePath(ext: string) {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');

    const randomName = Array(32)
      .fill(null)
      .map(() => Math.round(Math.random() * 16).toString(16))
      .join('');

    const filename = `${randomName}.${ext}`;
    const key = `${year}/${month}/${day}/${filename}`;
    return {
      filename,
      key,
      path: process.env.FRONTEND_URL + '/uploads/' + key,
    };
  }

  async uploadSimple(path: string) {
    const dataUrl = path.startsWith('data:') ? parseDataUrl(path) : null;

    let body: Buffer;
    if (dataUrl) {
      body = dataUrl.buffer;
    } else {
      if (!(await isSafePublicHttpsUrl(path))) {
        throw new Error('Unsafe URL');
      }
      const loadImage = await fetch(path, {
        // @ts-ignore — undici option, not in lib.dom fetch types
        dispatcher: ssrfSafeDispatcher,
      });
      body = Buffer.from(await loadImage.arrayBuffer());
    }

    // Never trust the claimed mime/extension (data URL header, remote
    // content-type, or URL path): sniff the real type from the bytes and
    // only accept the allow-list, otherwise an attacker could write an
    // arbitrary file (e.g. .html/.svg with embedded script) into the
    // publicly served uploads directory on the app's own origin.
    const detected = await fileTypeFromBuffer(body);
    if (!detected || !LOCAL_STORAGE_ALLOWED_MIME.has(detected.mime)) {
      throw new Error('Unsupported file type.');
    }

    const { key, path: publicUrl } = this.newFilePath(detected.ext);
    await this.store.put(key, body, detected.mime);

    return publicUrl;
  }

  async uploadFile(file: Express.Multer.File): Promise<any> {
    try {
      const detected = await fileTypeFromBuffer(file.buffer);
      if (!detected || !LOCAL_STORAGE_ALLOWED_MIME.has(detected.mime)) {
        throw new Error('Unsupported file type.');
      }
      const safeMime = detected.mime;

      const { filename, key, path } = this.newFilePath(detected.ext);
      await this.store.put(key, file.buffer, safeMime);

      return {
        filename,
        path,
        mimetype: safeMime,
        originalname: filename,
      };
    } catch (err) {
      console.error('Error uploading file to Local Storage:', err);
      throw err;
    }
  }

  async uploadStream(
    stream: Readable,
    mimetype: string,
    ext: string
  ): Promise<UploadedStream> {
    try {
      if (!LOCAL_STORAGE_ALLOWED_MIME.has(mimetype)) {
        throw new Error('Unsupported file type.');
      }

      const { filename, key, path } = this.newFilePath(ext);
      // Goes through a temporary file, so a failed stream (size cap hit,
      // remote closed, ...) leaves nothing behind in the store
      await this.store.putStream(key, stream, mimetype);

      return {
        filename,
        path,
        mimetype,
        originalname: filename,
      };
    } catch (err) {
      console.error('Error streaming file to Local Storage:', err);
      throw err;
    }
  }

  // Accepts either the public URL or the filesystem path. Callers can pass a
  // stored media name or path, so only a file inside the upload directory is
  // ever deleted: resolve() collapses any `..` segments before the comparison,
  // and the store refuses any key that is not a plain path
  async removeFile(filePath: string): Promise<void> {
    const publicPrefix = process.env.FRONTEND_URL + '/uploads/';
    const base = resolve(String(this.uploadDirectory));
    const localPath = resolve(
      base,
      filePath.startsWith(publicPrefix)
        ? filePath.slice(publicPrefix.length)
        : filePath
    );
    if (!localPath.startsWith(base + sep)) {
      throw new Error('Unsafe file path');
    }
    const key = localPath.slice(base.length + 1).split(sep).join('/');
    await this.store.remove(key);

    // Files uploaded before the move to the shared store still have a copy on
    // the volume, which nginx serves first; remove it as well
    if (this.store.config.scheme !== 'fs' && this.uploadDirectory) {
      await unlink(localPath).catch(() => {});
    }
  }
}
