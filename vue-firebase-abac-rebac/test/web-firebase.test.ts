import { afterEach, describe, expect, it, vi } from 'vitest';

const load = async () => {
  vi.resetModules();
  return import('@/stores/firebase');
};

afterEach(() => vi.unstubAllEnvs());

describe('the Firebase web config', () => {
  it("defaults to the Auth Emulator's demo project", async () => {
    vi.stubEnv('VITE_FIREBASE_API_KEY', '');
    vi.stubEnv('VITE_FIREBASE_PROJECT_ID', '');
    vi.stubEnv('VITE_FIREBASE_AUTH_EMULATOR_URL', 'http://localhost:9099');

    const { authEmulatorUrl, firebaseConfig } = await load();

    expect(firebaseConfig).toEqual({
      apiKey: 'demo-api-key',
      authDomain: 'demo-food-delivery.firebaseapp.com',
      projectId: 'demo-food-delivery',
    });
    expect(authEmulatorUrl).toBe('http://localhost:9099');
  });

  it('uses a real project from the VITE_FIREBASE_* variables, without the emulator', async () => {
    vi.stubEnv('VITE_FIREBASE_API_KEY', 'web-key');
    vi.stubEnv('VITE_FIREBASE_AUTH_DOMAIN', 'my-app.firebaseapp.com');
    vi.stubEnv('VITE_FIREBASE_PROJECT_ID', 'my-app');
    vi.stubEnv('VITE_FIREBASE_APP_ID', '1:2:web:3');
    vi.stubEnv('VITE_FIREBASE_AUTH_EMULATOR_URL', '');

    const { authEmulatorUrl, firebaseConfig } = await load();

    expect(firebaseConfig).toEqual({
      apiKey: 'web-key',
      authDomain: 'my-app.firebaseapp.com',
      projectId: 'my-app',
      appId: '1:2:web:3',
    });
    expect(authEmulatorUrl).toBeUndefined();
  });
});
