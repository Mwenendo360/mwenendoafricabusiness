import { describe, expect, it, vi } from "vitest";

const upload = vi.hoisted(() => vi.fn(async () => ({ error: null })));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate = (data: unknown) => data;
    const chain = {
      middleware: () => chain,
      inputValidator: (fn: typeof validate) => {
        validate = fn;
        return chain;
      },
      handler: (fn: (args: unknown) => unknown) => async (data: unknown) =>
        fn({
          data: validate(data),
          context: {
            userId: "editor",
            db: {
              storage: {
                from: () => ({
                  upload,
                  createSignedUrl: async () => ({
                    data: { signedUrl: "https://media.example/clip.ogv" },
                    error: null,
                  }),
                }),
              },
            },
          },
        }),
    };
    return chain;
  },
}));
vi.mock("./admin.server", () => ({
  assertAdmin: async (_userId: unknown, _claims: unknown, db: unknown) => db,
}));
vi.mock("@/lib/firebase/auth-middleware", () => ({ requireFirebaseAuth: {} }));
import { saveQueueReelClip } from "./social-control.functions";

describe("Editors decide which uploaded video clips have acceptable quality", () => {
  it("An editor saves an Ogg video without it being relabelled as an MP4", async () => {
    const result = await saveQueueReelClip({
      id: "11111111-1111-4111-8111-111111111111",
      data_base64: btoa("footage".repeat(20)),
      mime: "video/ogg",
      extension: "ogv",
    } as never);
    expect(result.url).toBe("https://media.example/clip.ogv");
    expect(upload).toHaveBeenCalledWith(expect.stringMatching(/\.ogv$/), expect.any(Blob), {
      contentType: "video/ogg",
      upsert: false,
    });
  });
});
