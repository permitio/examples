/** A folder of documents. In Permit it is an instance of the `Category` resource. */
export interface Category {
  id: string;
  name: string;
}

/** What `GET /api/categories` answers for each category the user may list. */
export interface CategorySummary extends Category {
  documentCount: number;
}

/**
 * A document in one category. In Permit it is an instance of the `Document` resource, and its
 * category is its `parent`.
 */
export interface Document {
  id: string;
  name: string;
  categoryId: string;
  content: string;
}

/** The roles a user can have on one category (Category#Admin, Category#Editor, Category#Viewer). */
export const CATEGORY_ROLES = ['Admin', 'Editor', 'Viewer'] as const;
export type CategoryRole = (typeof CATEGORY_ROLES)[number];

/** The body of every error the API answers. */
export interface ApiError {
  error: string;
}
