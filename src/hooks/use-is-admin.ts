import { useFirebaseAuth } from "@/lib/firebase/auth-context";

/** True once Firebase Auth confirms the signed-in user has admin privileges. */
export function useIsAdmin(): boolean {
  const { isAdmin } = useFirebaseAuth();
  return isAdmin;
}
