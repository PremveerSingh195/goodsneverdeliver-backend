export interface WishlistItemView {
  id: string;
  productId: string;
  variantId: string | null;
  productName: string;
  productSlug: string;
  price: number;
  compareAtPrice: number | null;
  imageUrl: string | null;
  inStock: boolean;
  addedAt: Date;
}
