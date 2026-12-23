import { getApp, getApps, initializeApp } from "firebase/app";
import { getDownloadURL, getStorage, ref, uploadBytes } from "firebase/storage";
import { auth, firebaseConfig } from "@/lib/firebase/client";

function storageInstance() {
  const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
  return getStorage(app);
}

/** Upload a media asset directly to Firebase Cloud Storage under the signed-in user's prefix or provided path. */
export async function uploadToFirebaseStorage(
  path: string,
  data: Blob | Uint8Array | ArrayBuffer,
  contentType: string,
): Promise<{ path: string; url: string }> {
  if (typeof window === "undefined") {
    throw new Error("uploadToFirebaseStorage can only run in the browser.");
  }
  const user = auth.currentUser;
  if (!user) {
    throw new Error("You are signed out. Sign in with Google before uploading media.");
  }
  const cleanPath = path.replace(/^\/+/, "");
  const storageRef = ref(storageInstance(), cleanPath);
  const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
  await uploadBytes(storageRef, bytes, {
    contentType,
    cacheControl: "public, max-age=31536000",
  });
  const url = await getDownloadURL(storageRef);
  return { path: cleanPath, url };
}
