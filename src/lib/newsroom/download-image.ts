// Browser-side helper: save a queue image (picture post or Data Focus card)
// to the editor's machine. Falls back to opening the image when the browser
// blocks the direct fetch.

function safeName(name: string) {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 70) || "mwenendo-post"
  );
}

export async function downloadImage(url: string, name: string) {
  const extension = (
    url.split("?")[0]?.match(/\.(png|jpe?g|webp|gif)$/i)?.[1] ?? "png"
  ).toLowerCase();
  const filename = `${safeName(name)}.${extension === "jpg" ? "jpg" : extension}`;
  try {
    const response = await fetch(url, { mode: "cors" });
    if (!response.ok) throw new Error(`status ${response.status}`);
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 4000);
    return true;
  } catch {
    window.open(url, "_blank", "noopener,noreferrer");
    return false;
  }
}
