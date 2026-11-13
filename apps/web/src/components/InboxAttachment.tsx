import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { MessageAttachment } from "../lib/types";

export function InboxAttachment({
  messageId,
  index,
  attachment,
}: {
  messageId: string;
  index: number;
  attachment: MessageAttachment;
}) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    let object = "";
    setError(false);
    void api
      .getBlob("/inbox-media/" + messageId + "/" + index)
      .then((b) => {
        object = URL.createObjectURL(b);
        if (live) setUrl(object);
        else URL.revokeObjectURL(object);
      })
      .catch(() => {
        if (live) setError(true);
      });
    return () => {
      live = false;
      if (object) URL.revokeObjectURL(object);
    };
  }, [messageId, index, attempt]);
  if (error)
    return (
      <button
        type="button"
        className="btn-outline text-xs"
        onClick={() => setAttempt((a) => a + 1)}
      >
        Повторить загрузку: {attachment.name ?? "вложение"}
      </button>
    );
  if (!url) return <span className="p-2 text-xs">Загружаем вложение…</span>;
  if (attachment.kind === "video")
    return (
      <video
        controls
        preload="metadata"
        className="max-h-72 max-w-full rounded-lg"
        src={url}
      >
        <track kind="captions" />
        Видео
      </video>
    );
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      download={attachment.kind === "file" ? attachment.name : undefined}
      className="block rounded-lg border border-sand-200"
    >
      {attachment.kind === "image" ? (
        <img
          src={url}
          alt={attachment.name ?? "Фото от клиента"}
          className="h-32 w-32 rounded-lg object-cover"
        />
      ) : (
        <span className="block p-2 text-xs">
          {attachment.name ?? "Скачать файл"}
        </span>
      )}
    </a>
  );
}
