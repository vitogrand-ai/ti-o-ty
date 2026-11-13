/**
 * Безопасная отдача загруженных файлов.
 *
 * Два правила против исполнения загруженного контента в origin API:
 *  - `X-Content-Type-Options: nosniff` — браузер не «угадывает» тип по содержимому
 *    (иначе файл, сохранённый с безобидным mime, может быть прочитан как HTML/скрипт).
 *  - `inline` разрешаем ТОЛЬКО для заведомо безопасных для предпросмотра типов
 *    (растровые картинки и PDF). Всё остальное — включая SVG (может нести скрипт),
 *    HTML, документы — отдаём как `attachment` (принудительное скачивание).
 *
 * `?download=1` — всегда `attachment`.
 */

/** Типы, которые безопасно показывать прямо в браузере (не исполняются как разметка). */
const INLINE_SAFE = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/bmp",
  "application/pdf",
  "video/mp4",
  "video/webm",
  "video/quicktime",
]);

/** Строит безопасный Response для отдачи файла с диска. */
export function fileResponse(
  file: ReturnType<typeof Bun.file>,
  opts: { mime: string; name: string; forceDownload?: boolean },
): Response {
  const mime = opts.mime || "application/octet-stream";
  const inline = !opts.forceDownload && INLINE_SAFE.has(mime.toLowerCase());
  const dispo = inline ? "inline" : "attachment";
  const name = opts.name || "file";
  return new Response(file, {
    headers: {
      "Content-Type": mime,
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": `${dispo}; filename*=UTF-8''${encodeURIComponent(name)}`,
      // Вложение по id не меняется (новый файл — новый id), поэтому браузер
      // держит его в своём кэше и не качает заново после перезагрузки.
      // private — только кэш браузера, не общие прокси.
      "Cache-Control": "private, max-age=31536000, immutable",
    },
  });
}
