import { NextResponse } from 'next/server';
import { getAuthContext } from '@/lib/auth/context';
import { readMedia } from '@/modules/media/storage';
import { isAppError } from '@/lib/errors/app-error';
import { logger } from '@/lib/logging/logger';

/**
 * GET /api/media/:id — streams stored image bytes.
 *
 * Authentication is required: the console is internal, and product images of
 * unlaunched/draft items must not be publicly enumerable. Files are served with a
 * restrictive content type, a long private cache and `X-Content-Type-Options: nosniff`
 * so a mislabelled upload cannot execute as HTML/JS.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getAuthContext();
  if (!session) {
    return new NextResponse('Unauthorized', { status: 401 });
  }

  const { id } = await params;
  try {
    const { data, mimeType, originalName } = await readMedia(id);
    return new NextResponse(new Uint8Array(data), {
      status: 200,
      headers: {
        'Content-Type': mimeType,
        'Content-Length': String(data.byteLength),
        'Cache-Control': 'private, max-age=86400, stale-while-revalidate=604800',
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': `inline; filename="${(originalName ?? 'image').replace(/["\\]/g, '')}"`,
      },
    });
  } catch (error) {
    if (isAppError(error) && error.status === 404) return new NextResponse('Not found', { status: 404 });
    logger.warn('media.read_failed', { id, error: String(error) });
    return new NextResponse('Unable to load image', { status: 500 });
  }
}
