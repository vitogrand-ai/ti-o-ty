/** Канал общения и источник привлечения — разные справочники. */
export const ACQUISITION_SOURCES = [
  "Instagram",
  "Яндекс карты",
  "2Гис",
  "Вконтакте",
  "Рекомендация",
  "Сайт СЕО",
  "Сайт Директ",
  "Партнеры",
] as const;

export function isPartnerBusinessName(
  name: string | null | undefined,
): boolean {
  const compact = (name ?? "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  return ["сникерклин", "sneakerclean", "двабрата"].some((n) =>
    compact.includes(n),
  );
}

export function acquisitionSource(channel: string): string | null {
  return (
    (
      { INSTAGRAM: "Instagram", VK: "Вконтакте", WEB: "Сайт СЕО" } as Record<
        string,
        string
      >
    )[channel] ?? null
  );
}

/** Точное совпадение контакта партнёра. Одно имя «Василий» не блокирует тёзок. */
export function samePartnerContact(
  contact: { name?: string | null; phone?: string | null },
  partner: { name: string; contact?: string | null; phoneNorm?: string | null },
): boolean {
  const compact = (s: string) =>
    s
      .toLowerCase()
      .replace(/ё/g, "е")
      .replace(/[^\p{L}\p{N}]/gu, "");
  const phone = contact.phone?.replace(/\D/g, "").replace(/^8(?=\d{10}$)/, "7");
  if (phone && partner.phoneNorm && phone === partner.phoneNorm) return true;
  const name = compact(contact.name ?? "");
  return (
    name.length >= 5 &&
    [partner.name, partner.contact].some((s) => s && compact(s) === name)
  );
}

export function clientOrderStep(stage: {
  name: string;
  kind: string;
  isWorkshop?: boolean;
  revenueStart?: boolean;
}): number | null {
  if (stage.kind === "LOST") return null;
  if (stage.kind === "WON") return 3;
  if (/выдач|готов/i.test(stage.name)) return 2;
  if (stage.isWorkshop || /цех|работ/i.test(stage.name)) return 1;
  return 0;
}
