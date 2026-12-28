import { getApp, getApps, initializeApp } from "firebase/app";
import { getDownloadURL, getStorage, ref, uploadBytes } from "firebase/storage";
import { auth, firebaseConfig } from "@/lib/firebase/client";
import { uploadClientMediaChunk } from "@/lib/media-upload.functions";
import { displayNewsMediaUrl, newsMediaUrl } from "@/lib/newsroom/media-url";

const CHUNK_RAW_BYTES = 351_000; // Multiple of 3 -> clean 468,000-char base64 slices (< 480k rule limit)
const MAX_FALLBACK_BYTES = 26 * 1024 * 1024;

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
        `Upload failed (${msg}). Files larger than 26 MB require direct Firebase Storage access.`,
      );
    }
    const totalChunks = Math.max(1, Math.ceil(bytes.byteLength / CHUNK_RAW_BYTES));
    const sendChunk = async (idx: number) => {
      const slice = bytes.subarray(idx * CHUNK_RAW_BYTES, (idx + 1) * CHUNK_RAW_BYTES);
      return uploadClientMediaChunk({
        data: {
          path: cleanPath,
          content_type: contentType || "application/octet-stream",
          byte_length: bytes.byteLength,
          chunk_index: idx,
          total_chunks: totalChunks,
          data_b64: bytesToBase64(slice),
        },
      });
    };
    let finalUrl = displayNewsMediaUrl(newsMediaUrl(cleanPath));
    // Send chunks 0..totalChunks-2 in small parallel batches; send the last chunk alone so the manifest is written last.
    const lastIdx = totalChunks - 1;
    for (let start = 0; start < lastIdx; start += 3) {
      const batch = Array.from({ length: Math.min(3, lastIdx - start) }, (_, offset) =>
        sendChunk(start + offset),
      );
      await Promise.all(batch);
    }
    const lastRes = await sendChunk(lastIdx);
    finalUrl = lastRes.url;
    return { path: cleanPath, url: finalUrl };
  }
}
