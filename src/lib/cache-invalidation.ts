import { CACHE_KEYS } from '../constants/index.js';
import { cacheDelete, cacheDeleteByPattern } from './redis.js';

export async function invalidateProductCaches(productId?: string, slug?: string): Promise<void> {
  const deletions: Array<Promise<void>> = [
    cacheDeleteByPattern(`${CACHE_KEYS.PRODUCTS_LIST_PREFIX}*`),
    cacheDeleteByPattern(`${CACHE_KEYS.FEATURED_PRODUCTS}*`),
  ];
  if (productId) {
    deletions.push(cacheDelete(`${CACHE_KEYS.PRODUCT_DETAIL_PREFIX}${productId}`));
  }
  if (slug) {
    deletions.push(cacheDelete(`${CACHE_KEYS.PRODUCT_DETAIL_PREFIX}slug:${slug}`));
  }
  await Promise.all(deletions);
}

export async function invalidateCategoryCaches(id?: string, slug?: string): Promise<void> {
  const deletions: Array<Promise<void>> = [
    cacheDelete(CACHE_KEYS.CATEGORIES_TREE),
    cacheDeleteByPattern(`${CACHE_KEYS.PRODUCTS_LIST_PREFIX}*`),
  ];
  if (id) {
    deletions.push(cacheDelete(`${CACHE_KEYS.CATEGORY_DETAIL_PREFIX}${id}`));
  }
  if (slug) {
    deletions.push(cacheDelete(`${CACHE_KEYS.CATEGORY_DETAIL_PREFIX}${slug}`));
  }
  await Promise.all(deletions);
}

export async function invalidateBrandCaches(id?: string, slug?: string): Promise<void> {
  const deletions: Array<Promise<void>> = [
    cacheDelete(CACHE_KEYS.BRANDS_LIST),
    cacheDeleteByPattern(`${CACHE_KEYS.PRODUCTS_LIST_PREFIX}*`),
  ];
  if (id) {
    deletions.push(cacheDelete(`${CACHE_KEYS.BRAND_DETAIL_PREFIX}${id}`));
  }
  if (slug) {
    deletions.push(cacheDelete(`${CACHE_KEYS.BRAND_DETAIL_PREFIX}${slug}`));
  }
  await Promise.all(deletions);
}
