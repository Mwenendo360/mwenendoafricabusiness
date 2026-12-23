import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";

/**
 * Editor's request: link this draft to earlier Mwenendo stories, on a
 * descriptive phrase or on the name of a person, company or organisation those
 * stories mention. Free (no AI) and nothing is saved: the editor reviews the
 * returned body in the form.
 */
export const linkEarlierCoverage = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        title: z.string().max(300).default(""),
        body: z.string().min(1).max(200_000),
        tags: z.array(z.string().max(80)).max(30).default([]),
        slug: z.string().max(200).optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const { newsroomRoleOf } = await import("./admin.server");
    if (!(await newsroomRoleOf(context.userId, context.claims, context.db)))
      throw new Error("You need a newsroom role to edit articles.");
    const { addInternalLinks } = await import("./internal-links.server");
    const { linkCounts } = await import("./structure-guard");
    const out = await addInternalLinks(
      data.body,
      { headline: data.title, body_md: data.body, tags: data.tags },
      3,
      2,
      { ai: false, lastResort: false, ...(data.slug ? { excludeSlug: data.slug } : {}) },
    );
    return { body: out.body, links: out.links, total: linkCounts(out.body).internal };
  });
