import { Readable } from 'node:stream';
import type { UploadApiErrorResponse, UploadApiResponse } from 'cloudinary';
import { cloudinary, cloudinaryFolder } from '../config/cloudinary.js';
import { env } from '../config/env.js';
import { ExternalServiceError } from '../utils/errors.js';

export interface UploadedImageResult {
  publicId: string;
  url: string;
  optimizedUrl: string;
  width?: number;
  height?: number;
  format?: string;
}

export function getOptimizedImageUrl(
  publicId: string,
  options?: { width?: number; height?: number },
): string {
  return cloudinary.url(publicId, {
    secure: true,
    fetch_format: 'auto',
    quality: 'auto',
    ...(options?.width || options?.height
      ? {
          crop: 'limit',
          width: options.width,
          height: options.height,
        }
      : {}),
  });
}

export async function uploadImageBuffer(
  buffer: Buffer,
  options?: { folder?: string; publicId?: string },
): Promise<UploadedImageResult> {
  if (!env.CLOUDINARY_ENABLED) {
    throw new ExternalServiceError(
      'Cloudinary is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.',
    );
  }

  const folder = options?.folder ?? cloudinaryFolder;

  const result = await new Promise<UploadApiResponse>((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder,
        resource_type: 'image',
        ...(options?.publicId ? { public_id: options.publicId, overwrite: true } : {}),
        transformation: [{ quality: 'auto', fetch_format: 'auto' }],
      },
      (error: UploadApiErrorResponse | undefined, uploadResult: UploadApiResponse | undefined) => {
        if (error) {
          reject(new ExternalServiceError(`Cloudinary upload failed: ${error.message}`, error));
          return;
        }
        if (!uploadResult) {
          reject(new ExternalServiceError('Cloudinary returned an empty upload result'));
          return;
        }
        resolve(uploadResult);
      },
    );

    Readable.from(buffer).pipe(stream);
  });

  return {
    publicId: result.public_id,
    url: result.secure_url,
    optimizedUrl: getOptimizedImageUrl(result.public_id),
    width: result.width,
    height: result.height,
    format: result.format,
  };
}

export async function deleteCloudinaryImage(publicId: string): Promise<void> {
  if (!env.CLOUDINARY_ENABLED) {
    return;
  }

  try {
    await cloudinary.uploader.destroy(publicId, {
      resource_type: 'image',
      invalidate: true,
    });
  } catch (err) {
    throw new ExternalServiceError('Failed to delete image from Cloudinary', err);
  }
}
