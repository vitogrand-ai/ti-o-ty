import { describe, expect, test } from "bun:test";
import { fileResponse } from "./fileServe";

// Тело не важно — проверяем только заголовки. Blob подходит как BodyInit.
const body = new Blob(["test"]) as unknown as ReturnType<typeof Bun.file>;

function serve(mime: string, name: string, forceDownload = false) {
  const r = fileResponse(body, { mime, name, forceDownload });
  return {
    dispo: r.headers.get("Content-Disposition") || "",
    nosniff: r.headers.get("X-Content-Type-Options"),
    ctype: r.headers.get("Content-Type"),
  };
}

describe("fileResponse", () => {
  test("растровые картинки и PDF показываем inline", () => {
    expect(serve("image/png", "a.png").dispo).toStartWith("inline");
    expect(serve("image/jpeg", "a.jpg").dispo).toStartWith("inline");
    expect(serve("application/pdf", "d.pdf").dispo).toStartWith("inline");
  });

  test("SVG и HTML принудительно attachment (защита от исполнения)", () => {
    expect(serve("image/svg+xml", "x.svg").dispo).toStartWith("attachment");
    expect(serve("text/html", "x.html").dispo).toStartWith("attachment");
    expect(serve("application/octet-stream", "x.bin").dispo).toStartWith(
      "attachment",
    );
  });

  test("nosniff присутствует всегда", () => {
    expect(serve("image/png", "a.png").nosniff).toBe("nosniff");
    expect(serve("text/html", "x.html").nosniff).toBe("nosniff");
  });

  test("?download=1 → attachment даже для картинки", () => {
    expect(serve("image/png", "a.png", true).dispo).toStartWith("attachment");
  });

  test("имя кодируется в filename* (UTF-8)", () => {
    expect(serve("text/plain", "счёт.txt").dispo).toContain(
      "filename*=UTF-8''",
    );
  });

  test("пустой mime → octet-stream и attachment", () => {
    const h = serve("", "x");
    expect(h.ctype).toBe("application/octet-stream");
    expect(h.dispo).toStartWith("attachment");
  });
});

describe("fileResponse: кэш", () => {
  test("вложение кэширует только браузер, надолго", () => {
    const r = fileResponse(body, { mime: "image/jpeg", name: "a.jpg" });
    expect(r.headers.get("Cache-Control")).toBe(
      "private, max-age=31536000, immutable",
    );
  });
});
