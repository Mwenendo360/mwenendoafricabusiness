import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from "firebase/auth";
import { doc, getDoc, runTransaction, serverTimestamp } from "firebase/firestore";
import { ADMIN_EMAIL, auth, db, handleFirestoreError, OperationType } from "@/lib/firebase/client";
import { type AuthContextValue, FirebaseAuthContext } from "@/lib/firebase/auth-context";

const inFlightUserSyncs = new Map<string, Promise<void>>();
const lastSyncedSignatures = new Map<string, string>();

async function performUserRecordSync(user: User, signature: string) {
  const email = user.email?.trim().toLowerCase();
  if (!user.emailVerified || !email) return;

  await user.getIdToken();

  const userPath = `users/${user.uid}`;
  const privatePath = `users/${user.uid}/private/info`;
  const userRef = doc(db, "users", user.uid);
  const privateRef = doc(db, "users", user.uid, "private", "info");

  const displayName = (user.displayName || email.split("@")[0] || "Reader").slice(0, 120);
  const photoURL = user.photoURL ? user.photoURL.slice(0, 1024) : null;

  let userOp = OperationType.GET;
  try {
    await runTransaction(db, async (tx) => {
      userOp = OperationType.GET;
      const existingProfile = await tx.get(userRef);
      if (!existingProfile.exists()) {
        userOp = OperationType.CREATE;
        tx.set(userRef, {
          uid: user.uid,
          displayName,
          photoURL,
          role: "reader",
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const data = existingProfile.data();
        if (data.displayName !== displayName || (data.photoURL ?? null) !== photoURL) {
          userOp = OperationType.UPDATE;
          tx.update(userRef, {
            displayName,
            photoURL,
            updatedAt: serverTimestamp(),
          });
        }
      }
    });
  } catch (error) {
    handleFirestoreError(error, userOp, userPath);
  }

  let privateOp = OperationType.GET;
  try {
    await runTransaction(db, async (tx) => {
      privateOp = OperationType.GET;
      const existingPrivate = await tx.get(privateRef);
      if (!existingPrivate.exists()) {
        privateOp = OperationType.CREATE;
        tx.set(privateRef, {
          uid: user.uid,
          email,
          alertsActive: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else if (existingPrivate.data().email !== email) {
        privateOp = OperationType.UPDATE;
        tx.update(privateRef, {
          email,
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    handleFirestoreError(error, privateOp, privatePath);
  }

  lastSyncedSignatures.set(user.uid, signature);
}

function syncUserRecords(user: User): Promise<void> {
  const email = user.email?.trim().toLowerCase();
  if (!user.emailVerified || !email) return Promise.resolve();

  const displayName = (user.displayName || email.split("@")[0] || "Reader").slice(0, 120);
  const photoURL = user.photoURL ? user.photoURL.slice(0, 1024) : null;
  const signature = `${displayName}\n${photoURL ?? ""}\n${email}`;

  if (lastSyncedSignatures.get(user.uid) === signature) {
    return Promise.resolve();
  }

  const existing = inFlightUserSyncs.get(user.uid);
  if (existing) {
    return existing;
  }

  const task = performUserRecordSync(user, signature).finally(() => {
    if (inFlightUserSyncs.get(user.uid) === task) {
      inFlightUserSyncs.delete(user.uid);
    }
  });
  inFlightUserSyncs.set(user.uid, task);
  return task;
}

export function FirebaseAuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isAdminDoc, setIsAdminDoc] = useState(false);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);

      if (!nextUser) {
        setIsAdminDoc(false);
        return;
      }

      void syncUserRecords(nextUser).catch(() => {
        /* logged by handleFirestoreError if fatal */
      });

      const normalizedEmail = nextUser.email?.trim().toLowerCase() ?? "";
      if (nextUser.emailVerified && normalizedEmail === ADMIN_EMAIL.toLowerCase()) {
        setIsAdminDoc(true);
      } else {
        try {
          const snap = await getDoc(doc(db, "admins", nextUser.uid));
          setIsAdminDoc(snap.exists());
        } catch {
          setIsAdminDoc(false);
        }
      }
    });
    return unsubscribe;
  }, []);

  const signInWithGoogle = useCallback(async () => {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    const cred = await signInWithPopup(auth, provider);
    if (cred.user) {
      await syncUserRecords(cred.user);
    }
    return cred.user ?? null;
  }, []);

  const signOutUser = useCallback(async () => {
    lastSyncedSignatures.clear();
    inFlightUserSyncs.clear();
    await signOut(auth);
  }, []);

  const isAdmin = useMemo(() => {
    if (!user) return false;
    const normalizedEmail = user.email?.trim().toLowerCase() ?? "";
    return (
      isAdminDoc || (Boolean(user.emailVerified) && normalizedEmail === ADMIN_EMAIL.toLowerCase())
    );
  }, [isAdminDoc, user]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      authReady,
      isAdmin,
      signInWithGoogle,
      signOutUser,
    }),
    [user, authReady, isAdmin, signInWithGoogle, signOutUser],
  );

  return <FirebaseAuthContext.Provider value={value}>{children}</FirebaseAuthContext.Provider>;
}
