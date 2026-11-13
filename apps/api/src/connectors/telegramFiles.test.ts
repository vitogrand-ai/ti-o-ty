import { expect, test, spyOn } from "bun:test";
import { sendTelegramFiles } from "./telegram";

test("один оригинал отправляется документом без изменения байтов", async () => {
  const previous = process.env.TELEGRAM_BOT_TOKEN;
  process.env.TELEGRAM_BOT_TOKEN = "qa-test-token";
  const requests: { url: string; body: FormData }[] = [];
  const mock = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      async (
        url: Parameters<typeof fetch>[0],
        init?: Parameters<typeof fetch>[1],
      ) => {
        requests.push({ url: String(url), body: init?.body as FormData });
        return Response.json({ ok: true, result: {} });
      },
      { preconnect: fetch.preconnect },
    ),
  );
  try {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    expect(
      await sendTelegramFiles(
        "-100test",
        [{ blob: new Blob([bytes]), name: "original.png", isImage: true }],
        "До",
        true,
      ),
    ).toBe(1);
    expect(requests[0].url).toEndWith("/sendDocument");
    const sent = requests[0].body.get("document") as File;
    expect(new Uint8Array(await sent.arrayBuffer())).toEqual(bytes);
  } finally {
    mock.mockRestore();
    if (previous === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = previous;
  }
});
test("оригиналы группируются документами до и после, без sendPhoto", async () => {
  const previous = process.env.TELEGRAM_BOT_TOKEN;
  process.env.TELEGRAM_BOT_TOKEN = "qa-test-token";
  let media: any[] = [];
  const mock = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      async (
        _url: Parameters<typeof fetch>[0],
        init?: Parameters<typeof fetch>[1],
      ) => {
        if (!(init?.body instanceof FormData))
          throw new Error("Ожидался FormData");
        media = JSON.parse(init.body.get("media") as string);
        return Response.json({ ok: true, result: [] });
      },
      { preconnect: fetch.preconnect },
    ),
  );
  try {
    await sendTelegramFiles(
      "-100test",
      [1, 2].map((i) => ({
        blob: new Blob(["original" + i]),
        name: i + ".jpg",
        isImage: true,
      })),
      "После",
      true,
    );
    expect(media.map((m) => m.type)).toEqual(["document", "document"]);
    expect(media[0].caption).toBe("После");
  } finally {
    mock.mockRestore();
    if (previous === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = previous;
  }
});
