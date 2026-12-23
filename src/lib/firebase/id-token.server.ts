import { createVerify } from "node:crypto";
import firebaseConfig from "../../../firebase-applet-config.json";

const CERTS_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";

type CertCache = {
  certs: Record<string, string>;
  expiresAt: number;
};

let cachedCerts: CertCache | null = null;

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedCerts && cachedCerts.expiresAt > now) {
    return cachedCerts.certs;
  }
  const res = await fetch(CERTS_URL, { signal: AbortSignal.timeout(8_000) });
  if (!res.ok) {
    throw new Error(`Could not fetch Firebase public certificates (${res.status})`);
  }
  const certs = (await res.json()) as Record<string, string>;
  const cc = res.headers.get("cache-control") ?? "";
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3_600_000;
  cachedCerts = { certs, expiresAt: now + Math.max(60_000, ttlMs) };
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const norm = segment.replace(/-/g, "+").replace(/_/g, "/");
  const padded = norm.padEnd(norm.length + ((4 - (norm.length % 4)) % 4), "=");
  return JSON.parse(Buffer.from(padded, "base64").toString("utf8")) as T;
}

export type VerifiedFirebaseClaims = {
  sub: string;
  user_id?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  aud: string;
  iss: string;
  exp: number;
  iat: number;
  auth_time?: number;
  [key: string]: unknown;
};

/**
 * Cryptographically verify a Firebase ID token against Google's official X509 certificates.
 * Works identically in local preview and Cloud Run / Firebase App Hosting with zero IAM required.
 */
export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseClaims> {
  const parts = idToken.trim().split(".");
  if (parts.length !== 3) {
    throw new Error("Unauthorized: Invalid Firebase ID token format");
  }
  const [headerSeg, payloadSeg, sigSeg] = parts as [string, string, string];
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerSeg);
  if (header.alg !== "RS256" || !header.kid) {
    throw new Error("Unauthorized: Unsupported Firebase ID token header");
  }

  const certs = await getFirebasePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error("Unauthorized: Unknown Firebase signing key");
  }

  const verifier = createVerify("RSA-SHA256");
  verifier.update(`${headerSeg}.${payloadSeg}`);
  verifier.end();

  const sigNorm = sigSeg.replace(/-/g, "+").replace(/_/g, "/");
  const sigBuf = Buffer.from(sigNorm, "base64");
  if (!verifier.verify(certPem, sigBuf)) {
    throw new Error("Unauthorized: Invalid Firebase token signature");
  }

  const claims = decodeBase64UrlJson<VerifiedFirebaseClaims>(payloadSeg);
  const nowSec = Math.floor(Date.now() / 1000);
  const projectId = firebaseConfig.projectId;
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;

  if (claims.aud !== projectId) {
    throw new Error("Unauthorized: Token audience mismatch");
  }
  if (claims.iss !== expectedIssuer) {
    throw new Error("Unauthorized: Token issuer mismatch");
  }
  if (!claims.sub || typeof claims.sub !== "string") {
    throw new Error("Unauthorized: Missing token subject");
  }
  if (typeof claims.exp !== "number" || claims.exp <= nowSec) {
    throw new Error("Unauthorized: Firebase session expired");
  }
  if (typeof claims.iat !== "number" || claims.iat > nowSec + 300) {
    throw new Error("Unauthorized: Invalid token issue timestamp");
  }

  return claims;
}
