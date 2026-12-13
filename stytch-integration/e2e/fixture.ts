/** Where the browser test's processes listen, and the throwaway Stytch values they share. */
export const PORTS = { app: 3540, dashboard: 3541, stytch: 4540, permit: 7540 } as const;

/** Test values only: the mock Stytch accepts them and nothing else does. */
export const STYTCH = {
  projectId: 'project-test-00000000-0000-0000-0000-0000000e2e00',
  secret: 'e2e-mock-stytch-secret',
  webhookSecret: `whsec_${Buffer.from('e2e-mock-stytch-webhook-key').toString('base64')}`,
} as const;
