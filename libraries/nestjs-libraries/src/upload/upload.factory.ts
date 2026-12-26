import { CloudflareStorage } from './cloudflare.storage';
import { IUploadProvider } from './upload.interface';
import { LocalStorage } from './local.storage';
import { blobs } from '@alprints/media-store';
import { IMediaProcessor } from './media.processor.interface';
import { RunPodMediaProcessor } from './runpod.media.processor';
import {
  ClipJob,
  ClipResult,
  IngestJob,
  IngestResult,
} from './clipping.processor.interface';

export class UploadFactory {
  static createStorage(): IUploadProvider {
    const storageProvider = process.env.STORAGE_PROVIDER || 'local';

    switch (storageProvider) {
      case 'local':
        return new LocalStorage(
          process.env.UPLOAD_DIRECTORY!,
          UploadFactory.uploadsStore()
        );
      case 'cloudflare':
        return new CloudflareStorage(
          process.env.CLOUDFLARE_ACCOUNT_ID!,
          process.env.CLOUDFLARE_ACCESS_KEY!,
          process.env.CLOUDFLARE_SECRET_ACCESS_KEY!,
          process.env.CLOUDFLARE_REGION!,
          process.env.CLOUDFLARE_BUCKETNAME!,
          process.env.CLOUDFLARE_BUCKET_URL!
        );
      default:
        throw new Error(`Invalid storage type ${storageProvider}`);
    }
  }

  // Where local storage keeps the files it serves at FRONTEND_URL/uploads/…:
  // the shared Alprints media store (github.com/iozeey/alprints-media-store, on
  // Apache OpenDAL), set with MEDIA_STORE and MEDIA_STORE_* like every Alprints
  // service. Unset, it is the folder UPLOAD_DIRECTORY, as before; with
  // MEDIA_STORE=s3 and MEDIA_STORE_ROOT=/postiz the files live in the postiz/
  // folder of the shared bucket. Keys are the path after /uploads/
  // (YYYY/MM/DD/<name>) either way, so links stay the same when files move.
  // The frontend's /api/uploads route reads it with the same settings.
  static uploadsStore() {
    return blobs(process.env, { diskRoot: process.env.UPLOAD_DIRECTORY });
  }

  // Local uploads are files on this machine, so they can be handed over as paths
  static uploadsOnDisk() {
    return (
      (process.env.STORAGE_PROVIDER || 'local') === 'local' &&
      UploadFactory.uploadsStore().config.scheme === 'fs'
    );
  }

  // Normalization needs presigned URLs, so it is only available on cloud storage
  static processorEnabled() {
    return (
      process.env.STORAGE_PROVIDER === 'cloudflare' &&
      !!process.env.RUNPOD_API_KEY &&
      !!process.env.RUNPOD_ENDPOINT_ID
    );
  }

  static createProcessor(): IMediaProcessor | null {
    if (!UploadFactory.processorEnabled()) {
      return null;
    }

    return new RunPodMediaProcessor(
      process.env.RUNPOD_API_KEY!,
      process.env.RUNPOD_ENDPOINT_ID!
    );
  }

  // Clipping hands presigned URLs to the ingest and clip endpoints and to the
  // transcriber, so it is only available on cloud storage as well
  static clippingEnabled() {
    return (
      process.env.STORAGE_PROVIDER === 'cloudflare' &&
      !!process.env.RUNPOD_API_KEY &&
      !!process.env.RUNPOD_INGEST_ENDPOINT_ID &&
      !!process.env.RUNPOD_CLIPPER_ENDPOINT_ID &&
      !!process.env.DEEPGRAM_API_KEY &&
      // the clips are picked by the model
      !!process.env.OPENAI_API_KEY
    );
  }

  static createIngestProcessor(): IMediaProcessor<
    IngestJob,
    IngestResult
  > | null {
    if (!UploadFactory.clippingEnabled()) {
      return null;
    }

    return new RunPodMediaProcessor<IngestJob, IngestResult>(
      process.env.RUNPOD_API_KEY!,
      process.env.RUNPOD_INGEST_ENDPOINT_ID!
    );
  }

  static createClipProcessor(): IMediaProcessor<ClipJob, ClipResult> | null {
    if (!UploadFactory.clippingEnabled()) {
      return null;
    }

    return new RunPodMediaProcessor<ClipJob, ClipResult>(
      process.env.RUNPOD_API_KEY!,
      process.env.RUNPOD_CLIPPER_ENDPOINT_ID!
    );
  }
}
