import type { Brand } from '../../generated/prisma/client.js';

export interface BrandWithProductCount extends Brand {
  productCount: number;
}
