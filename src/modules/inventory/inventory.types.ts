export interface StockItemRequest {
  productId: string;
  variantId: string | null;
  quantity: number;
}

export interface LowStockItemView {
  kind: 'PRODUCT' | 'VARIANT';
  productId: string;
  variantId: string | null;
  sku: string;
  name: string;
  stockQuantity: number;
  reservedQuantity: number;
  availableQuantity: number;
  lowStockThreshold: number;
}
