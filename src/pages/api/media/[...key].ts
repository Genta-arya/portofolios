import type { APIRoute } from 'astro';
import { getObjectFromS3, EXT_TO_MIME } from '../../../lib/s3';

export const GET: APIRoute = async ({ params, request }) => {
  const rawKey = params.key || '';
  if (!rawKey || rawKey.includes('..')) {
    return new Response('Not Found', { status: 404 });
  }

  try {
    const s3Res = await getObjectFromS3(rawKey);
    if (!s3Res.ok || !s3Res.body) {
      return new Response('Media Not Found', { status: s3Res.status === 404 ? 404 : 502 });
    }

    const etag = s3Res.headers.get('etag');
    if (etag && request.headers.get('if-none-match') === etag) {
      return new Response(null, {
        status: 304,
        headers: {
          ETag: etag,
          'Cache-Control': 'public, max-age=31536000, s-maxage=31536000, immutable',
        },
      });
    }

    const ext = rawKey.split('.').pop()?.toLowerCase() || '';
    const contentType = s3Res.headers.get('content-type') || EXT_TO_MIME[ext] || 'application/octet-stream';
    const headers: Record<string, string> = {
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=31536000, s-maxage=31536000, immutable',
    };

    const contentLength = s3Res.headers.get('content-length');
    if (contentLength) headers['Content-Length'] = contentLength;
    if (etag) headers['ETag'] = etag;

    return new Response(s3Res.body, {
      status: 200,
      headers,
    });
  } catch (err) {
    console.error('S3 media proxy error:', err);
    return new Response('Internal Media Error', { status: 500 });
  }
};
