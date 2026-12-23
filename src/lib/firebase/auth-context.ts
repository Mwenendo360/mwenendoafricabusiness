import { createContext, useContext } from "react";
import type { User } from "firebase/auth";

export type AuthContextValue = {
  user: User | null;
  authReady: boolean;
  isAdmin: boolean;
  signInWithGoogle: () => Promise<User | null>;
  signOutUser: () => Promise<void>;
};

export const FirebaseAuthContext = createContext<AuthContextValue>({
  user: null,
  authReady: false,
  isAdmin: false,
  signInWithGoogle: async () => null,
  signOutUser: async () => {},
});

export function useFirebaseAuth() {
  return useContext(FirebaseAuthContext);
}
