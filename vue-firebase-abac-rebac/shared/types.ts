// Types the Vue app and the backend share.

export const ROLES = ['customer', 'vendor', 'rider', 'admin'] as const;
export type Role = (typeof ROLES)[number];

/** What a vendor sends to create a meal. The vendor is the signed-in user. */
export interface NewMeal {
  name: string;
  price: number;
}

export interface Meal extends NewMeal {
  id: string;
  /** The Firebase user ID of the vendor who created the meal. */
  vendor: string;
  vendorName: string;
}

/** One line of an order, as the customer sends it. */
export interface OrderLine {
  id: string;
  quantity: number;
}

/** One line of a placed order: the meal as it was when ordered. */
export interface MealInOrder extends Meal {
  quantity: number;
}

export interface Order {
  /** Also the order's resource instance key in Permit (`Order:<id>`). */
  id: string;
  meals: MealInOrder[];
  /** What the meals cost: the `cost` attribute of the ABAC checks. */
  totalPrice: number;
  /** 0 when Permit allowed `create-with-free-delivery`. */
  deliveryFee: number;
  grandTotal: number;
  orderTime: string;
  vendor: string;
  vendorName: string;
  customer: string;
  customerName: string;
  fulfilledTime?: string;
  riderAssignedTime?: string;
  admin?: string;
  rider?: string;
  deliveredTime?: string;
  deliveredBy?: string;
}

/** The signed-in user, as the backend knows them. */
export interface Profile {
  uid: string;
  name: string;
  roles: string[];
  numberOfRides: number;
}

/** Every API answer: `data` on success, a `message` for people on failure. */
export type ApiResponse<T> =
  | { success: true; data: T; message?: string }
  | { success: false; message: string };
