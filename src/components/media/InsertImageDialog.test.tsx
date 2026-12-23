// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
const mocks = vi.hoisted(() => ({
  upload: vi.fn(async () => ({ url: "/uploaded.png" })),
  list: vi.fn(async () => ({ items: [] })),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/inline-images.functions", () => ({
  listImageLibrary: mocks.list,
  uploadInlineImage: mocks.upload,
  importExternalImage: vi.fn(),
}));
import { InsertImageDialog } from "./InsertImageDialog";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
async function openUpload() {
  const onInsert = vi.fn();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <InsertImageDialog onInsert={onInsert} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Insert image" }));
  const tab = screen.getByRole("tab", { name: "Upload" });
  fireEvent.mouseDown(tab, { button: 0, ctrlKey: false });
  await screen.findByLabelText("Picture file");
  return onInsert;
}

describe("Device picture upload", () => {
  it("opens the device chooser before caption and credit are entered", async () => {
    await openUpload();
    const input = screen.getByLabelText("Picture file");
    const click = vi.spyOn(input, "click");
    fireEvent.click(screen.getByRole("button", { name: /Choose a picture from your device/ }));
    expect(click).toHaveBeenCalledOnce();
  });
  it("keeps the chosen file until its details are entered and uploads it with those details", async () => {
    const onInsert = await openUpload();
    const file = new File(["sample"], "test-photo.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("Picture file"), { target: { files: [file] } });
    expect(screen.getByRole("status").textContent).toContain("test-photo.png");
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(
      (screen.getByRole("button", { name: "Upload and use picture" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    fireEvent.change(screen.getByLabelText("Caption (needed for real photos)"), {
      target: { value: "A test photograph of the newsroom." },
    });
    fireEvent.change(screen.getByLabelText("Photo credit (needed for real photos)"), {
      target: { value: "Test photographer" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Upload and use picture" }));
    await waitFor(() =>
      expect(onInsert).toHaveBeenCalledWith(
        expect.objectContaining({
          url: "/uploaded.png",
          caption: "A test photograph of the newsroom.",
          credit: "Test photographer",
          uploaded: true,
        }),
      ),
    );
    expect(mocks.upload).toHaveBeenCalledWith({
      data: expect.objectContaining({
        filename: "test-photo.png",
        content_type: "image/png",
        caption: "A test photograph of the newsroom.",
        credit: "Test photographer",
      }),
    });
  });
  it("shows an invalid file error without uploading", async () => {
    await openUpload();
    fireEvent.change(screen.getByLabelText("Picture file"), {
      target: { files: [new File(["text"], "notes.txt", { type: "text/plain" })] },
    });
    expect(screen.getByRole("alert").textContent).toContain("not a picture");
    expect(mocks.upload).not.toHaveBeenCalled();
  });
});
