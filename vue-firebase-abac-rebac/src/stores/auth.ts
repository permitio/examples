import { initializeApp } from 'firebase/app';
import {
  connectAuthEmulator,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import { defineStore } from 'pinia';
import { computed, shallowRef } from 'vue';
import { authEmulatorUrl, firebaseConfig } from '@/stores/firebase';

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
if (authEmulatorUrl) connectAuthEmulator(auth, authEmulatorUrl, { disableWarnings: true });

/** The signed-in Firebase user, and signing in with Google and out. */
export const useAuthStore = defineStore('auth', () => {
  const currentUser = shallowRef<User | null>(auth.currentUser);
  const isSignedIn = computed(() => currentUser.value !== null);
  onAuthStateChanged(auth, (user) => (currentUser.value = user));

  /** Resolves once Firebase has restored the session (or found none) after a page load. */
  const ready = () => auth.authStateReady();

  /** Opens Google's sign-in popup (the emulator's, in this example). Throws if it fails. */
  const signInWithGoogle = async () => {
    const credential = await signInWithPopup(auth, new GoogleAuthProvider());
    currentUser.value = credential.user;
  };

  const signOut = async () => {
    await auth.signOut();
    currentUser.value = null;
  };

  /** A fresh ID token for the backend, or `undefined` when nobody is signed in. */
  const idToken = async () => (await currentUser.value?.getIdToken()) ?? undefined;

  return { currentUser, idToken, isSignedIn, ready, signInWithGoogle, signOut };
});
