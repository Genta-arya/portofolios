import crypto from 'node:crypto';
import * as dotenv from 'dotenv';
dotenv.config();

function getS3Config() {
  const endpoint = (process.env.S3_ENDPOINT || '').replace(/\/+$/, '');
  const region = process.env.S3_REGION || 'auto';
  const bucket = process.env.S3_BUCKET || '';
  const accessKeyId = process.env.S3_ACCESS_KEY_ID || '';
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY || '';
  const publicBaseUrl = (process.env.S3_PUBLIC_URL || '').replace(/\/+$/, '');

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw new Error('Konfigurasi S3 Object Storage belum lengkap di environment variables.');
  }

  return { endpoint, region, bucket, accessKeyId, secretAccessKey, publicBaseUrl };
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function encodeS3Path(pathStr: string): string {
  return pathStr
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
    .join('/');
}

function signS3Request(params: {
  method: 'GET' | 'PUT' | 'DELETE' | 'HEAD';
  key: string;
  body?: Buffer;
  extraHeaders?: Record<string, string>;
}) {
  const { endpoint, region, bucket, accessKeyId, secretAccessKey } = getS3Config();
  const urlObj = new URL(endpoint);
  const host = urlObj.host;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);

  const payloadHash = params.body ? sha256Hex(params.body) : sha256Hex('');
  const encodedKey = encodeS3Path(params.key);
  const canonicalUri = `/${encodeURIComponent(bucket)}/${encodedKey}`;

  const headers: Record<string, string> = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };

  if (params.extraHeaders) {
    for (const [k, v] of Object.entries(params.extraHeaders)) {
      headers[k.toLowerCase()] = v.trim();
    }
  }

  const sortedHeaderKeys = Object.keys(headers).sort();
  const canonicalHeaders = sortedHeaderKeys.map((k) => `${k}:${headers[k]}\n`).join('');
  const signedHeaders = sortedHeaderKeys.join(';');

  const canonicalRequest = [
    params.method,
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const algorithm = 'AWS4-HMAC-SHA256';
  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    algorithm,
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const authorization = `${algorithm} Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const fetchHeaders: Record<string, string> = {
    ...headers,
    Authorization: authorization,
  };
  delete fetchHeaders.host;

  return {
    url: `${endpoint}${canonicalUri}`,
    headers: fetchHeaders,
  };
}

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
};

export const EXT_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  svg: 'image/svg+xml',
};

export interface S3UploadResult {
  secure_url: string;
  public_id: string;
  format?: string;
}

export async function uploadBufferToS3(
  buffer: Buffer,
  folder: string = 'gentha-portfolio',
  mimeType: string = 'image/png',
  originalName?: string
): Promise<S3UploadResult> {
  const { publicBaseUrl } = getS3Config();
  const cleanFolder = folder.replace(/^\/+|\/+$/g, '') || 'gentha-portfolio';

  const extFromName = originalName?.split('.').pop()?.toLowerCase();
  const ext = (extFromName && EXT_TO_MIME[extFromName] ? extFromName : MIME_TO_EXT[mimeType]) || 'png';
  const baseSlug = originalName
    ? originalName
        .replace(/\.[^/.]+$/, '')
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48)
    : 'img';

  const uniqueSuffix = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const key = `${cleanFolder}/${baseSlug || 'img'}-${uniqueSuffix}.${ext}`;

  const signed = signS3Request({
    method: 'PUT',
    key,
    body: buffer,
    extraHeaders: {
      'Content-Type': mimeType,
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });

  const res = await fetch(signed.url, {
    method: 'PUT',
    headers: signed.headers,
    body: new Uint8Array(buffer),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`S3 PUT gagal (${res.status}): ${errText.slice(0, 200)}`);
  }

  const secureUrl = publicBaseUrl ? `${publicBaseUrl}/${key}` : `/api/media/${key}`;

  return {
    secure_url: secureUrl,
    public_id: key,
    format: ext,
  };
}

export async function getObjectFromS3(key: string): Promise<Response> {
  const cleanKey = key.replace(/^\/+/, '');
  const signed = signS3Request({
    method: 'GET',
    key: cleanKey,
  });

  return fetch(signed.url, {
    method: 'GET',
    headers: signed.headers,
  });
}

export async function deleteObjectFromS3(key: string): Promise<boolean> {
  try {
    const cleanKey = key.replace(/^\/+/, '');
    if (!cleanKey) return false;

    const signed = signS3Request({
      method: 'DELETE',
      key: cleanKey,
    });

    const res = await fetch(signed.url, {
      method: 'DELETE',
      headers: signed.headers,
    });

    return res.ok || res.status === 204 || res.status === 404;
  } catch (err) {
    console.error('Failed to delete S3 object:', err);
    return false;
  }
}
