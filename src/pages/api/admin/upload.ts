import type { APIRoute } from 'astro';
import { uploadImageBuffer, deleteStorageImage } from '../../../lib/cloudinary';

export const POST: APIRoute = async ({ request }) => {
  try {
    const formData = await request.formData();
    const file = formData.get('file') as File;
    const folder = (formData.get('folder') as string) || 'gentha-portfolio';

    if (!file) {
      return new Response(JSON.stringify({ error: 'File gambar wajib disertakan' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/svg+xml'];
    if (!allowedTypes.includes(file.type)) {
      return new Response(
        JSON.stringify({ error: 'Format file tidak didukung. Gunakan JPG, PNG, WebP, GIF, AVIF, atau SVG.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const maxSizeBytes = 10 * 1024 * 1024; // 10 MB
    if (file.size > maxSizeBytes) {
      return new Response(
        JSON.stringify({ error: 'Ukuran file maksimal adalah 10 MB.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const result = await uploadImageBuffer(buffer, folder, file.type, file.name);

    return new Response(JSON.stringify({ success: true, ...result }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (error: any) {
    console.error('Object Storage upload error:', error);
    return new Response(
      JSON.stringify({ error: error.message || 'Gagal mengunggah gambar ke Object Storage' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};

export const DELETE: APIRoute = async ({ url }) => {
  try {
    const publicId = url.searchParams.get('public_id');

    if (!publicId) {
      return new Response(JSON.stringify({ error: 'public_id is required' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const success = await deleteStorageImage(publicId);
    return new Response(JSON.stringify({ success }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (error: any) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};
