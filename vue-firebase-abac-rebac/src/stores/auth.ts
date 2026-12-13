import { initializeApp } from 'firebase/app';
import {
  connectAuthEmulator,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';
import { DEMO_PASSWORD } from '#shared/demo';
import type { Profile } from '#shared/types';
import { apiRequest } from '@/lib/request';
import { authEmulatorUrl, firebaseConfig } from '@/stores/firebase';

/**
 * The signed-in Firebase user. After each sign-in it tells the backend (POST /api/session), which
 * syncs the user to Permit and answers with their roles.
 */
export const useAuthStore = defineStore('auth', () => {
  const app = initializeApp(firebaseConfig);
  const auth = getAuth(app);
  if (authEmulatorUrl) connectAuthEmulator(auth, authEmulatorUrl, { disableWarnings: true });

  const currentUser = shallowRef<User | null>(auth.currentUser);
  const isSignedIn = computed(() => currentUser.value !== null);
  const profile = ref<Profile | null>(null);
  const sessionError = ref('');

  /** The ID token the backend verifies; the SDK refreshes it when it is about to expire. */
  const idToken = async () => currentUser.value?.getIdToken();

  const startSession = async (user: User) => {
    sessionError.value = '';
    const result = await apiRequest<Profile>(await user.getIdToken(), 'POST', '/session');
    if (result.ok) {
      profile.value = result.data;
    } else {
      profile.value = null;
      sessionError.value = result.message;
    }
  };

  // Resolves once Firebase knows whether someone is signed in, and the session has started.
  let settle: () => void;
  const ready = new Promise<void>((resolve) => (settle = resolve));
  onAuthStateChanged(auth, async (user) => {
    currentUser.value = user;
    if (user) await startSession(user);
    else profile.value = null;
    settle();
  });

  /** Throws Firebase's error (closed popup, disabled provider...) for the page to show. */
  const signInWithGoogle = async () => {
    await signInWithPopup(auth, new GoogleAuthProvider());
  };

  /** Auth Emulator only: signs in as one of the demo users setup created. */
  const signInAsDemoUser = async (email: string) => {
    await signInWithEmailAndPassword(auth, email, DEMO_PASSWORD);
  };

  // Clears the user right away, so the router guard already sees them signed out.
  const signOut = async () => {
    await auth.signOut();
    currentUser.value = null;
    profile.value = null;
  };

  /** Asks the backend for the profile again, as after a delivery changes the rides. */
  const refreshProfile = async () => {
    if (currentUser.value) await startSession(currentUser.value);
  };

  return {
    currentUser,
    idToken,
    isEmulator: authEmulatorUrl !== undefined,
    isSignedIn,
    profile,
    ready,
    refreshProfile,
    sessionError,
    signInAsDemoUser,
    signInWithGoogle,
    signOut,
  };
});
