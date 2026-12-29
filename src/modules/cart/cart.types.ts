export interface CartItemView {
  id: string;
  productId: string;
  variantId: string | null;
  productName: string;
  productSlug: string;
  variantName: string | null;
  sku: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  availableStock: number;
  isAvailable: boolean;
  imageUrl: string | null;
}

export interface CartView {
  id: string;
  items: CartItemView[];
  itemCount: number;
  subtotal: number;
  discount: number;
  shipping: number;
  total: number;
  currency: string;
  appliedCoupon: {
    code: string;
    discountAmount: number;
  } | null;
  couponWarning: string | null;
  selectedShippingMethod: {
    id: string;
    name: string;
    code: string;
    price: number;
  } | null;
}
