export interface ShippingMethodView {
  id: string;
  name: string;
  code: string;
  description: string | null;
  carrier: string | null;
  price: number;
  freeShippingThreshold: number | null;
  estimatedDaysMin: number;
  estimatedDaysMax: number;
  isActive: boolean;
  sortOrder: number;
}
