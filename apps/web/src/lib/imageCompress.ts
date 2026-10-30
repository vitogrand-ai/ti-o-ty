/**
 * Сжатие фото в браузере перед загрузкой.
 *
 * Снимок с телефона весит 3–8 МБ, а CRM показывает его миниатюрой и на
 * экране планшета. Уменьшаем длинную сторону до MAX_SIDE и пережимаем в
 * JPEG — файл становится в 10–20 раз легче, детали изделия видны.
 * Если сжать не вышло (старый браузер, HEIC, битый файл) — грузим оригинал:
 * потерять фото хуже, чем потратить трафик.
 */

const MAX_SIDE = 2000;
const QUALITY = 0.82;
/** Мелкие файлы не трогаем — выигрыша нет, а качество потеряем. */
const MIN_SIZE = 400 * 1024;
const COMPRESSIBLE = new Set(["image/jpeg", "image/png", "image/webp"]);

export async function compressImage(file: File): Promise<File> {
  if (!COMPRESSIBLE.has(file.type) || file.size < MIN_SIZE) return file;
  try {
    // createImageBitmap по умолчанию учитывает EXIF-поворот
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * scale);
    const h = Math.round(bmp.height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    // У PNG может быть прозрачность — в JPEG она стала бы чёрной
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const blob = await new Promise<Blob | null>((r) =>
      canvas.toBlob(r, "image/jpeg", QUALITY),
    );
    if (!blob || blob.size >= file.size) return file;
    const name = file.name.replace(/\.[^.]+$/, "") + ".jpg";
    return new File([blob], name, {
      type: "image/jpeg",
      lastModified: file.lastModified,
    });
  } catch {
    return file;
  }
}
