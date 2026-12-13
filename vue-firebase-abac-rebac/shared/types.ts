// Types the Vue app and the server share.

export const ROLES = ['customer', 'vendor', 'rider', 'admin'] as const;
export type Role = (typeof ROLES)[number];

/** The resources in the Permit policy. */
export type Resource = 'Meal' | 'Order';

/** The delivery fee, waived when Permit allows `create-with-free-delivery` on the order. */
export const DELIVERY_FEE = 50;

/**
 * The order cost from which customers get free delivery and riders need experience. Permit holds
 * the rules (the `free-delivery-order` resource set); the cart uses this only to show the fee.
 */
export const FREE_DELIVERY_FROM = 500;

/** The rides that make a rider eligible for free-delivery orders (the `eligible_riders` set). */
export const ELIGIBLE_RIDER_RIDES = 500;

/** What a vendor sends to create a meal. The vendor is the caller. */
export interface NewMeal {
  name: string;
  price: number;
}

export interface Meal extends NewMeal {
  id: string;
  vendor: string;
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
  id: number;
  meals: MealInOrder[];
  totalPrice: number;
  deliveryFee: number;
  grandTotal: number;
  orderTime: string;
  vendor: string;
  customer: string;
  fulfilledTime?: string;
  riderAssignedTime?: string;
  admin?: string;
  rider?: string;
  deliveredTime?: string;
}

/** Every API answer: `data` on success, a `message` for people on failure. */
export type ApiResponse<T> =
  | { success: true; data: T; message?: string }
  | { success: false; message: string };
