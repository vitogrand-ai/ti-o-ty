import type { MessageAttachment } from "@crmbase/shared";

export function providerAttachment(message: {
  contentUri?: string;
  type?: string;
  fileName?: string;
}): MessageAttachment[] {
  if (!message.contentUri) return [];
  return [
    {
      url: message.contentUri,
      kind:
        message.type === "image"
          ? "image"
          : message.type === "video"
            ? "video"
            : "file",
      name: message.fileName,
    },
  ];
}

export function safeMediaUrl(raw: string): URL | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" || u.username || u.password || u.port)
      return null;
    const hosts = [
      "userapi.com",
      "vkuserphoto.ru",
      "vkuseraudio.net",
      "vkuserlive.net",
      "vk.com",
      "wazzup24.com",
      "wazzup.com",
      "wazzup24.ru",
      "wazzup24.net",
      "cdninstagram.com",
      "fbcdn.net",
      "avito.ru",
      "avito.st",
      "okcdn.ru",
      "oneme.ru",
      "max.ru",
    ];
    return hosts.some((h) => u.hostname === h || u.hostname.endsWith("." + h))
      ? u
      : null;
  } catch {
    return null;
  }
}
