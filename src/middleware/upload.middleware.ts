import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_IMAGE_FILE_SIZE_BYTES,
  MAX_IMAGE_UPLOAD_COUNT,
} from '../constants/index.js';
import { BadRequestError } from '../utils/errors.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_IMAGE_FILE_SIZE_BYTES,
    files: MAX_IMAGE_UPLOAD_COUNT,
  },
  fileFilter: (_req, file, cb) => {
    if (
      !ALLOWED_IMAGE_MIME_TYPES.includes(file.mimetype as (typeof ALLOWED_IMAGE_MIME_TYPES)[number])
    ) {
      cb(
        new BadRequestError(
          `Unsupported image format "${file.mimetype}". Allowed formats: JPEG, PNG, WebP, AVIF`,
        ),
      );
      return;
    }
    cb(null, true);
  },
});

/**
 * Verifies image file headers (magic bytes) to prevent MIME-spoofed uploads.
 */
function hasValidImageMagicBytes(buffer: Buffer, mimetype: string): boolean {
  if (buffer.length < 12) {
    return false;
  }

  switch (mimetype) {
    case 'image/jpeg':
      return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case 'image/png':
      return buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
    case 'image/webp':
      return (
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    case 'image/avif':
      return buffer.subarray(4, 8).toString('ascii') === 'ftyp';
    default:
      return false;
  }
}

export function validateUploadedImages(req: Request, _res: Response, next: NextFunction): void {
  const files: Express.Multer.File[] = [];
  if (req.file) {
    files.push(req.file);
  }
  if (Array.isArray(req.files)) {
    files.push(...req.files);
  }

  if (files.length === 0) {
    next(new BadRequestError('At least one image file must be uploaded'));
    return;
  }

  for (const file of files) {
    if (!hasValidImageMagicBytes(file.buffer, file.mimetype)) {
      next(
        new BadRequestError(
          `File "${file.originalname}" content does not match declared MIME type "${file.mimetype}"`,
        ),
      );
      return;
    }
  }

  next();
}

export const uploadSingleProductImage = upload.single('image');
export const uploadMultipleProductImages = upload.array('images', MAX_IMAGE_UPLOAD_COUNT);
