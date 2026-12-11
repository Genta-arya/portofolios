import { uploadBufferToS3, deleteObjectFromS3 } from './s3';

export interface UploadResult {
  secure_url: string;
  public_id: string;
  width?: number;
  height?: number;
  format?: string;
}

export async function uploadImageBuffer(
  buffer: Buffer,
  folder: string = 'gentha-portfolio',
  mimeType: string = 'image/png',
  originalName?: string
): Promise<UploadResult> {
  return uploadBufferToS3(buffer, folder, mimeType, originalName);
}

export async function deleteCloudinaryImage(publicId: string): Promise<boolean> {
  return deleteObjectFromS3(publicId);
}

export const deleteStorageImage = deleteObjectFromS3;

export function getOptimizedImageUrl(url: string, _width?: number): string {
  return url;
}
