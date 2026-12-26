import { NextRequest, NextResponse } from 'next/server';
import { Readable } from 'stream';
// @ts-ignore
import mime from 'mime';
import { blobs, checkKey, parseRange } from '@alprints/media-store';

// Serves FRONTEND_URL/uploads/… from wherever the uploads are kept: the disk
// folder UPLOAD_DIRECTORY, or the shared media store (UploadFactory.uploadsStore
// in libraries/nestjs-libraries/src/upload/upload.factory.ts, same settings). nginx
// serves a file that is still on its disk itself and sends the rest here.
export const GET = async (
  request: NextRequest,
  context: {
    params: Promise<{
      path?: string[];
    }>;
  }
) => {
  const { path } = await context.params;
  // The store refuses any key that is not a plain path, so `..` and absolute
  // paths (including URL-decoded ones) never leave the uploads.
  let key: string;
  try {
    key = checkKey((path ?? []).join('/'));
  } catch {
    return new NextResponse('Not found', { status: 404 });
  }

  const store = blobs(process.env, { diskRoot: process.env.UPLOAD_DIRECTORY });
  const meta = await store.stat(key);
  if (!meta) {
    return new NextResponse('Not found', { status: 404 });
  }
  const contentType = mime.getType(key) || 'application/octet-stream';

  // Honor ranged requests: providers that push video in chunks (TikTok,
  // YouTube, LinkedIn, X) fetch byte windows with a Range header and reject
  // anything but a 206, so ignoring Range breaks their uploads.
  const range = parseRange(request.headers.get('range'), meta.size);
  if (range === 'unsatisfiable') {
    return new NextResponse(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${meta.size}` },
    });
  }

  const opened = await store.open(key, range ?? undefined);
  if (!opened) {
    return new NextResponse('Not found', { status: 404 });
  }
  const start = range ? range.start : 0;
  const end = range ? range.end : meta.size - 1;

  return new Response(Readable.toWeb(opened.body) as ReadableStream, {
    status: range ? 206 : 200,
    headers: {
      'Content-Type': contentType,
      'Content-Length': (end - start + 1).toString(),
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Accept-Ranges': 'bytes',
      // Same as nginx sends for files on its disk: uploads are never run as a page
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy':
        "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'none'; script-src 'none'; frame-ancestors 'none'; sandbox",
      ...(range
        ? { 'Content-Range': `bytes ${start}-${end}/${meta.size}` }
        : {}),
    },
  });
};
