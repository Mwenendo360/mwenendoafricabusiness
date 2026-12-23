import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFirebaseAuth } from "@/lib/firebase/auth-middleware";
import { assertAdmin } from "./admin.server";
import { speakSlides } from "./reel-narration.server";
import { REEL_VOICES } from "./reel-narration";

const voiceIds = REEL_VOICES.map((v) => v.id) as [
  (typeof REEL_VOICES)[number]["id"],
  ...Array<(typeof REEL_VOICES)[number]["id"]>,
];

/** Makes the narrator's reading of a video script: one clip for each text sent, normally the whole script in one take. Runs only when an editor asks for it. */
export const narrateReelSlides = createServerFn({ method: "POST" })
  .middleware([requireFirebaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        texts: z.array(z.string().trim().min(1).max(1600)).min(1).max(8),
        voice: z.enum(voiceIds),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context.userId);
    return speakSlides(data.texts, data.voice);
  });
