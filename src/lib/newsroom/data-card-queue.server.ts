import {
  dataCardExplainerLead,
  dataCardLeadForPlatform,
  validateDataCardSpec,
  type DataCardSpec,
} from "./data-card";
import { specFromRow } from "./data-card.functions";
import { mergeConfig } from "./config";

/** Clears a verified Data Card into the paced social queue. Shared by the desk and the connected agent. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function queueDataCardRows(
  db: any,
  data: { id: string; platforms: readonly string[] },
) {
  const { data: card } = await db
    .from("newsroom_data_cards")
    .select("*")
    .eq("id", data.id)
    .maybeSingle();
  if (!card) throw new Error("Data Card not found.");
  const spec = specFromRow(card as Record<string, unknown>);
  const issues = validateDataCardSpec(spec);
  if (issues.length) throw new Error(issues.join(" "));
  const { data: intelligence } = await db
    .from("newsroom_intelligence")
    .select("summary, what_happened, why_it_matters")
    .eq("id", card.intelligence_id)
    .maybeSingle();
  if (intelligence) {
    spec.narrative = {
      summary: intelligence.summary ? String(intelligence.summary) : null,
      whatHappened: intelligence.what_happened ? String(intelligence.what_happened) : null,
      whyItMatters: intelligence.why_it_matters ? String(intelligence.why_it_matters) : null,
    };
  }
  // A card may be queued before its artwork is drawn: the newsroom fills the
  // image in on the queued rows as soon as it is ready.
  const imageUrl = card.image_url as string | null;
  const { data: destinations } = data.platforms.includes("whatsapp")
    ? await db.from("newsroom_whatsapp_destinations").select("id").eq("enabled", true)
    : { data: [] as Array<{ id: string }> };
  // When the filed intelligence also produced a published article, the card
  // carries the usual short link as the first comment (Facebook/LinkedIn) or
  // in the body elsewhere. With no article the card stays standalone.
  const { resolveDataCardArticleLink } = await import("./data-card.server");
  const { usesLinkComment, composeLinkComment } = await import("./autopost.server");
  const articleLink = await resolveDataCardArticleLink(db, card.id);
  const { data: settings } = await db
    .from("newsroom_settings")
    .select("config")
    .eq("id", "default")
    .maybeSingle();
  const autopost = mergeConfig(settings?.config as object | undefined).autopost;
  void autopost;
  // Queuing a verified card clears it: cleared cards always run in AUTO and
  // go out at the platform spacing.
  const controlMode = "auto";
  const approvalState = "not_required";
  const rows = data.platforms.flatMap((platform) => {
    const asComment = articleLink ? usesLinkComment(platform, true) : false;
    const base = {
      data_card_id: card.id,
      post_id: articleLink?.postId ?? null,
      lead_id: null,
      slug: articleLink?.slug ?? null,
      headline: card.headline,
      platform,
      post_kind: "data",
      channel: platform === "whatsapp" ? "whatsapp" : "publer",
      status: "pending",
      text: (card as Record<string, unknown>).social_lead
        ? dataCardLeadForPlatform(String((card as Record<string, unknown>).social_lead), platform)
        : dataCardExplainerLead(spec, platform),
      image_url: imageUrl,
      image_aspect: "1200x1416",
      image_text: card.primary_value,
      link_url: articleLink?.url ?? null,
      link_in_comment: asComment,
      comment_text:
        articleLink && asComment ? composeLinkComment(platform, articleLink.url, "data") : null,
      comment_status: articleLink && asComment ? "pending" : "none",
      card_spec: spec,
      control_mode: controlMode,
      approval_state: approvalState,
      paused: false,
      repost_seq: 0,
    };
    if (platform !== "whatsapp") return [base];
    return (destinations ?? []).map((destination: { id: string }) => ({
      ...base,
      destination_id: destination.id,
    }));
  });
  for (const row of rows) {
    let duplicateQuery = db
      .from("newsroom_social_queue")
      .select("id")
      .eq("data_card_id", card.id)
      .eq("platform", row.platform)
      .eq("repost_seq", 0);
    if ("destination_id" in row && typeof row.destination_id === "string")
      duplicateQuery = duplicateQuery.eq("destination_id", row.destination_id);
    const { data: exists } = await duplicateQuery.maybeSingle();
    if (!exists) {
      const { error } = await db.from("newsroom_social_queue").insert(row as never);
      if (error) throw new Error(error.message);
    }
  }
  await db
    .from("newsroom_data_cards")
    .update({
      status: "pending_review",
      submitted_for_review_at: new Date().toISOString(),
    } as never)
    .eq("id", card.id);
  return { ok: true };
}
