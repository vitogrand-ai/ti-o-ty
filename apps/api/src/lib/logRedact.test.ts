import { describe, expect, test } from "bun:test";
import { redactSecrets } from "./logRedact";

describe("redactSecrets", () => {
  test("прячет секрет телеграма в пути (входящая и исходящая строки)", () => {
    expect(redactSecrets("  <-- POST /api/inbox/telegram/SUPERSECRET")).toBe(
      "  <-- POST /api/inbox/telegram/***",
    );
    expect(
      redactSecrets("  --> POST /api/inbox/telegram/SUPERSECRET 200 3ms"),
    ).toBe("  --> POST /api/inbox/telegram/*** 200 3ms");
  });

  test("прячет ?secret= в query", () => {
    expect(redactSecrets("  <-- POST /api/inbox/wazzup?secret=abc123")).toBe(
      "  <-- POST /api/inbox/wazzup?secret=***",
    );
  });

  test("прячет hub.verify_token, не трогая challenge", () => {
    expect(
      redactSecrets(
        "  <-- GET /api/inbox/whatsapp?hub.mode=subscribe&hub.verify_token=tok9&hub.challenge=xyz",
      ),
    ).toBe(
      "  <-- GET /api/inbox/whatsapp?hub.mode=subscribe&hub.verify_token=***&hub.challenge=xyz",
    );
  });

  test("обычные пути и query не меняются", () => {
    const s = "  <-- GET /api/orders?status=NEW&limit=50";
    expect(redactSecrets(s)).toBe(s);
  });
});
