// Stands in for Nuxt's `#imports` in the tests, which run the server code without Nuxt. Nuxt fills
// the runtime config from the NUXT_PERMIT_* variables; this reads the same variables.

export function useRuntimeConfig() {
  return {
    permitToken: process.env['NUXT_PERMIT_TOKEN'] ?? '',
    permitPdp: process.env['NUXT_PERMIT_PDP'] ?? 'http://localhost:7766',
    permitApiUrl: process.env['NUXT_PERMIT_API_URL'] ?? 'https://api.permit.io',
  };
}
