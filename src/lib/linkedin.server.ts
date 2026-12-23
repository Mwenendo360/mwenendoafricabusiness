// Server-only LinkedIn publishing helper — supports text, image upload, and
// ARTICLE share so the post renders with a real preview. Used by both the
// manual scheduled-post publisher and the auto-poster cron route.
import { normalizeOutboundUrl, stripUrlsForRichPreview } from "./social-url";

const LINKEDIN_API = "https://api.linkedin.com";

function headers() {
  const token = process.env.LINKEDIN_API_KEY?.trim();
  if (!token) throw new Error("LINKEDIN_API_KEY missing — connect LinkedIn first");
  return {
    base: { Authorization: `Bearer ${token}`, "X-Restli-Protocol-Version": "2.0.0" },
    json: {
      Authorization: `Bearer ${token}`,
      "X-Restli-Protocol-Version": "2.0.0",
      "Content-Type": "application/json",
    },
  };
}

async function memberUrn(h: ReturnType<typeof headers>): Promise<string> {
  const r = await fetch(`${LINKEDIN_API}/v2/userinfo`, { headers: h.base });
  if (!r.ok) throw new Error(`LinkedIn userinfo failed (${r.status})`);
  const j = await r.json();
  if (!j.sub) throw new Error("LinkedIn returned no member id");
  return `urn:li:person:${j.sub}`;
}

export interface LinkedInPostInput {
  text: string;
  share_url?: string | null;
  image_url?: string | null;
  link_title?: string | null;
  link_description?: string | null;
}

export async function publishToLinkedIn(
  input: LinkedInPostInput,
): Promise<{ id: string; media: string }> {
  const h = headers();
  const author = await memberUrn(h);
  const shareUrl = normalizeOutboundUrl(input.share_url);

  // Build commentary WITHOUT the raw URL — we only append it when the post
  // would otherwise have no rich preview (no image / no article card).
  const baseCommentary = stripUrlsForRichPreview((input.text ?? "").trim(), [
    input.share_url,
    shareUrl,
  ]);

  let shareContent: Record<string, unknown> | null = null;

  // 1) Try to attach the image as a native LinkedIn IMAGE asset so a real
  //    preview renders (the image IS the visual; we omit the raw URL).
  if (input.image_url) {
    try {
      const imgRes = await fetch(input.image_url);
      if (!imgRes.ok) throw new Error(`image fetch ${imgRes.status}`);
      const contentType = imgRes.headers.get("content-type") || "image/png";
      const bytes = new Uint8Array(await imgRes.arrayBuffer());

      const reg = await fetch(`${LINKEDIN_API}/v2/assets?action=registerUpload`, {
        method: "POST",
        headers: h.json,
        body: JSON.stringify({
          registerUploadRequest: {
            recipes: ["urn:li:digitalmediaRecipe:feedshare-image"],
            owner: author,
            serviceRelationships: [
              { relationshipType: "OWNER", identifier: "urn:li:userGeneratedContent" },
            ],
          },
        }),
      });
      if (!reg.ok) throw new Error(`registerUpload ${reg.status}`);
      const regJson = await reg.json();
      const uploadUrl: string | undefined =
        regJson?.value?.uploadMechanism?.[
          "com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest"
        ]?.uploadUrl;
      const asset: string | undefined = regJson?.value?.asset;
      if (!uploadUrl || !asset) throw new Error("registerUpload missing fields");

      const up = await fetch(uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": contentType, ...h.base },
        body: bytes,
      });
      if (!up.ok) throw new Error(`binary upload ${up.status}`);

      shareContent = {
        shareCommentary: { text: baseCommentary.slice(0, 2950) },
        shareMediaCategory: "IMAGE",
        media: [
          {
            status: "READY",
            media: asset,
            ...(shareUrl ? { originalUrl: shareUrl } : {}),
            ...(input.link_title ? { title: { text: input.link_title.slice(0, 200) } } : {}),
            ...(input.link_description
              ? { description: { text: input.link_description.slice(0, 400) } }
              : {}),
          },
        ],
      };
    } catch (e) {
      console.error("LinkedIn image upload failed, falling back", e);
    }
  }

  // 2) Otherwise share the URL as an ARTICLE so LinkedIn unfurls the OG card.
  if (!shareContent && shareUrl) {
    shareContent = {
      shareCommentary: { text: baseCommentary.slice(0, 2950) },
      shareMediaCategory: "ARTICLE",
      media: [
        {
          status: "READY",
          originalUrl: shareUrl,
          ...(input.link_title ? { title: { text: input.link_title.slice(0, 200) } } : {}),
          ...(input.link_description
            ? { description: { text: input.link_description.slice(0, 400) } }
            : {}),
        },
      ],
    };
  }

  // 3) Last resort: plain text — include the raw URL inline so it's at least
  //    clickable.
  if (!shareContent) {
    let commentary = baseCommentary;
    if (shareUrl && !commentary.includes(shareUrl)) {
      commentary = `${commentary.trimEnd()}\n\n${shareUrl}`;
    }
    if (commentary.length > 2950) commentary = commentary.slice(0, 2950);
    shareContent = {
      shareCommentary: { text: commentary },
      shareMediaCategory: "NONE",
    };
  }

  const r = await fetch(`${LINKEDIN_API}/v2/ugcPosts`, {
    method: "POST",
    headers: h.json,
    body: JSON.stringify({
      author,
      lifecycleState: "PUBLISHED",
      specificContent: { "com.linkedin.ugc.ShareContent": shareContent },
      visibility: { "com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC" },
    }),
  });
  if (!r.ok) {
    const t = await r.text().catch(() => "");
    throw new Error(`LinkedIn publish failed (${r.status}): ${t.slice(0, 200)}`);
  }
  const j = await r.json().catch(() => ({}));
  return { id: j.id ?? "unknown", media: shareContent.shareMediaCategory as string };
}
