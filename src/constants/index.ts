export const ROLES = {
  CUSTOMER: 'CUSTOMER',
  SELLER: 'SELLER',
  ADMIN: 'ADMIN',
} as const;

export type UserRole = (typeof ROLES)[keyof typeof ROLES];

export const PUBLIC_PRODUCT_STATUSES = ['ACTIVE', 'PUBLISHED'] as const;

export const ORDER_STATUS_TRANSITIONS: Record<string, readonly string[]> = {
  PENDING: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PROCESSING', 'CANCELLED'],
  PROCESSING: ['SHIPPED', 'CANCELLED'],
  SHIPPED: ['DELIVERED'],
  DELIVERED: ['RETURNED'],
  CANCELLED: [],
  RETURNED: [],
};

export const CACHE_KEYS = {
  PRODUCTS_LIST_PREFIX: 'catalog:products:list:',
  PRODUCT_DETAIL_PREFIX: 'catalog:product:detail:',
  FEATURED_PRODUCTS: 'catalog:products:featured',
  CATEGORIES_TREE: 'catalog:categories:tree',
  CATEGORY_DETAIL_PREFIX: 'catalog:category:detail:',
  BRANDS_LIST: 'catalog:brands:list',
  BRAND_DETAIL_PREFIX: 'catalog:brand:detail:',
} as const;

export const CACHE_TTL = {
  PRODUCTS_LIST: 120, // 2 minutes
  PRODUCT_DETAIL: 180, // 3 minutes
  FEATURED_PRODUCTS: 300, // 5 minutes
  CATEGORIES: 600, // 10 minutes
  BRANDS: 600, // 10 minutes
} as const;

export const QUEUE_NAMES = {
  EMAIL: 'email-queue',
  NOTIFICATION: 'notification-queue',
  INVENTORY: 'inventory-queue',
  CART: 'cart-queue',
} as const;

export const CART_COOKIE_NAME = 'ecommerce_cart_token';

export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
] as const;

export const MAX_IMAGE_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5MB
export const MAX_IMAGE_UPLOAD_COUNT = 10;
