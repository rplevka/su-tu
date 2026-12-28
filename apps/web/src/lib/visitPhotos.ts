/** Client-side visit photo helpers: cap 1024 px long edge before upload. */

export const MAX_VISIT_PHOTOS = 5;
export const VISIT_PHOTO_MAX_EDGE = 1024;
export const VISIT_PHOTO_JPEG_QUALITY = 0.82;

export type VisitPhotoDraft = {
  image_base64: string;
  preview_url: string;
};

export function fitVisitPhotoDimensions(
  width: number,
  height: number,
): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= VISIT_PHOTO_MAX_EDGE) return { width, height };
  const scale = VISIT_PHOTO_MAX_EDGE / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export function dataUrlToBase64(dataUrl: string): string {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) throw new Error("Invalid data URL");
  return dataUrl.slice(comma + 1);
}

export async function fileToVisitPhoto(file: File): Promise<VisitPhotoDraft> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Not an image file");
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not load image"));
      el.src = objectUrl;
    });
    const { width, height } = fitVisitPhotoDimensions(
      image.naturalWidth || image.width,
      image.naturalHeight || image.height,
    );
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(image, 0, 0, width, height);
    const dataUrl = canvas.toDataURL("image/jpeg", VISIT_PHOTO_JPEG_QUALITY);
    return {
      image_base64: dataUrlToBase64(dataUrl),
      preview_url: dataUrl,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
