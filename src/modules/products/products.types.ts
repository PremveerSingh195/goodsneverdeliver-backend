import type { ProductStatus } from '../../generated/prisma/client.js';

export interface ProductVariantView {
  id: string;
  productId: string;
  sku: string;
  name: string;
  color: string | null;
  size: string | null;
  attributes: unknown;
  price: number;
  compareAtPrice: number | null;
  stockQuantity: number;
  reservedQuantity: number;
  availableQuantity: number;
  lowStockThreshold: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProductImageView {
  id: string;
  url: string;
  optimizedUrl: string;
  publicId: string;
  altText: string | null;
  sortOrder: number;
  isPrimary: boolean;
}

export interface ProductView {
  id: string;
  name: string;
  slug: string;
  description: string;
  shortDescription: string | null;
  sku: string;
  price: number;
  compareAtPrice: number | null;
  stockQuantity: number;
  reservedQuantity: number;
  availableQuantity: number;
  lowStockThreshold: number;
  category: { id: string; name: string; slug: string };
  brand: { id: string; name: string; slug: string } | null;
  seller: {
    id: string;
    sellerCode: string;
    storeName: string;
    storeSlug: string;
    logoUrl: string | null;
  } | null;
  status: ProductStatus;
  isFeatured: boolean;
  averageRating: number;
  reviewCount: number;
  soldCount: number;
  images: ProductImageView[];
  variants: ProductVariantView[];
  attributes: Array<{ id: string; name: string; value: string; sortOrder: number }>;
  createdAt: Date;
  updatedAt: Date;
}
