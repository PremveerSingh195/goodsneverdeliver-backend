import type { Category } from '../../generated/prisma/client.js';

export interface CategoryTreeNode extends Category {
  productCount: number;
  children: CategoryTreeNode[];
}
