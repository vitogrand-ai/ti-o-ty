import { expect, test } from "bun:test";
import { providerAttachment, safeMediaUrl } from "./incomingMedia";
test("сохраняет фотографию и видео Wazzup", () => {
  expect(
    providerAttachment({
      contentUri: "https://cdn.wazzup24.com/a.mp4",
      type: "video",
    })[0].kind,
  ).toBe("video");
  expect(providerAttachment({ type: "image" })).toEqual([]);
});
test("медиапрокси блокирует внутреннюю сеть и похожие домены", () => {
  for (const url of [
    "http://cdn.wazzup24.com/a",
    "https://127.0.0.1/a",
    "https://userapi.com.evil.test/a",
    "https://user:pass@userapi.com/a",
    "https://userapi.com:5432/a",
    "file:///etc/passwd",
  ])
    expect(safeMediaUrl(url)).toBeNull();
  expect(safeMediaUrl("https://sun9.userapi.com/a.jpg")?.hostname).toBe(
    "sun9.userapi.com",
  );
});
