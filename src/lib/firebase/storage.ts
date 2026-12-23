import { getApp, getApps, initializeApp } from "firebase/app";
import { getDownloadURL, getStorage, ref, uploadBytes } from "firebase/storage";
import { auth, firebaseConfig } from "@/lib/firebase/client";
import { uploadClientMediaChunk } from "@/lib/media-upload.functions";
import { displayNewsMediaUrl, newsMediaUrl } from "@/lib/newsroom/media-url";

const CHUNK_RAW_BYTES = 324_000; // Multiple of 3 -> clean 432,000-char base64 slices (< 450k)
const MAX_FALLBACK_BYTES = 15 * 1024 * 1024;

function storageInstance() {
  const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
  return getStorage(app);
}

function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    out += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(out);
}

async function toUint8Array(data: Blob | Uint8Array | ArrayBuffer): Promise<Uint8Array> {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return new Uint8Array(await data.arrayBuffer());
}

/** Upload a media asset to Firebase Cloud Storage with automatic chunked server fallback. */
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
  const bytes = await toUint8Array(data);

  try {
    const storageRef = ref(storageInstance(), cleanPath);
    await uploadBytes(storageRef, bytes, {
      contentType,
      cacheControl: "public, max-age=31536000",
    });
    const url = await getDownloadURL(storageRef);
    return { path: cleanPath, url };
  } catch (storageErr) {
    if (bytes.byteLength > MAX_FALLBACK_BYTES) {
      const msg = storageErr instanceof Error ? storageErr.message : String(storageErr);
      throw new Error(
        `Upload failed (${msg}). Files larger than 15 MB require Firebase Storage rules access.`,
      );
    }
    const totalChunks = Math.max(1, Math.ceil(bytes.byteLength / CHUNK_RAW_BYTES));
    let finalUrl = displayNewsMediaUrl(newsMediaUrl(cleanPath));
    for (let idx = 0; idx < totalChunks; idx += 1) {
      const slice = bytes.subarray(idx * CHUNK_RAW_BYTES, (idx + 1) * CHUNK_RAW_BYTES);
      const res = await uploadClientMediaChunk({
        data: {
          path: cleanPath,
          content_type: contentType || "application/octet-stream",
          byte_length: bytes.byteLength,
          chunk_index: idx,
          total_chunks: totalChunks,
          data_b64: bytesToBase64(slice),
        },
      });
      finalUrl = res.url;
    }
    return { path: cleanPath, url: finalUrl };
  }
}
