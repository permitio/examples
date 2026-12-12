/** Where the end-to-end test's processes listen. */
export const PORTS = { app: 3390, lambda: 3392, permit: 7390 };

/**
 * The functions' environment in the end-to-end test: Permit is e2e/mock-permit.js, DynamoDB is
 * DynamoDB Local at DYNAMODB_ENDPOINT (CI runs it as a service container), and the JWT secret is a
 * throwaway.
 */
export const APP_ENV = {
  PERMIT_SDK_TOKEN: 'e2e-api-key',
  PERMIT_PDP_URL: `http://127.0.0.1:${PORTS.permit}`,
  PERMIT_API_URL: `http://127.0.0.1:${PORTS.permit}`,
  JWT_SECRET: 'e2e-only-secret-that-signs-nothing-real',
  DYNAMODB_ENDPOINT: process.env['DYNAMODB_ENDPOINT'] ?? 'http://127.0.0.1:8001',
};
