import { dealItemLabel } from "./DealFiles";
/**
 * «Светофор» цеха (доработка 6, пп. 13-14).
 *
 * У каждого изделия заказа — свой кружок: по цвету видно, где вещь физически
 * находится прямо сейчас. Серый — грязная зона, красный — мойка, жёлтый —
 * сушка, белый — покраска, зелёный — финиш. Кружок ставит мастер, а
 * администратор видит то же самое, не заходя в цех и не звоня.
 *
 * Панель светофора для карточки заказа и раздела «Цех». Сам кружок живёт
 * в WorkshopDot — его же показывают группы фото «до»/«после».
 */
import { workshopStatus } from "@crmbase/shared";
import { useState } from "react";
import { useSaveWorkshop, useWorkshopDeal } from "../lib/queries";
import type { WorkshopItem } from "../lib/types";
import { PhotoStrip } from "./DealFiles";
import { Loading } from "./ui";
import { toast } from "../lib/toast";
import { StatusDot, StatusLegend } from "./WorkshopDot";

/**
 * Панель светофора заказа: строка на каждое изделие — кружок, комментарий
 * мастера и фото «до»/«после» именно этой вещи.
 *
 * `scope` определяет, откуда грузить фото: мастерам открыт только /workshop.
 */
export function WorkshopPanel({
  dealId,
  scope = "deals",
  compact = false,
}: {
  dealId: string;
  scope?: "deals" | "workshop";
  compact?: boolean;
}) {
  const query = useWorkshopDeal(dealId);
  const save = useSaveWorkshop();
  // Комментарии правим локально и отправляем по уходу фокуса: сохранять
  // на каждую букву — лишние запросы из цеха, где интернет не всегда бодрый
  const [draft, setDraft] = useState<Record<string, string>>({});

  if (query.isLoading) return <Loading />;
  const deal = query.data;
  if (!deal) return null;

  const items = deal.workshop ?? [];
  const commit = (next: WorkshopItem[]) =>
    save.mutate(
      { dealId, items: next },
      {
        onError: () =>
          toast("Не удалось сохранить светофор. Повторите действие.", "error"),
      },
    );

  const patch = (label: string, data: Partial<WorkshopItem>) =>
    commit(items.map((i) => (i.label === label ? { ...i, ...data } : i)));

  return (
    <fieldset disabled={save.isPending} className="min-w-0">
      {save.isPending && (
        <p role="status" className="mb-2 text-xs text-ink-900/60">
          Сохраняем статус…
        </p>
      )}
      <div className="mb-2 flex items-center justify-between gap-3">
        <span className="label mb-0">Светофор</span>
        <span className="text-xs text-ink-900/40">
          изделий в заказе: {items.length}
        </span>
      </div>

      <div className="space-y-2">
        {items.map((item) => {
          const photos = (deal.attachments ?? []).filter(
            (a) => (a.itemLabel ?? "") === item.label,
          );
          const before = photos.filter((a) => a.kind === "BEFORE");
          const after = photos.filter((a) => a.kind === "AFTER");
          const note = draft[item.label] ?? item.note;

          return (
            <div
              key={item.label}
              className="rounded-xl border border-sand-200 bg-sand-50/40 p-3"
            >
              <div className="flex items-start gap-3">
                <StatusDot
                  status={item.status}
                  label={item.label}
                  onChange={(status) => patch(item.label, { status })}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{item.label}</p>
                  {(() => {
                    const matches = deal.items?.filter(
                      (d) =>
                        dealItemLabel(d) === item.label ||
                        (!dealItemLabel(d) && item.label === deal.title),
                    );
                    const x = matches?.length
                      ? {
                          selfCleaned: matches.some((d) => d.selfCleaned),
                          repaired: matches.some((d) => d.repaired),
                          painted: matches.some((d) => d.painted),
                        }
                      : null;
                    return (
                      x && (
                        <p className="text-xs text-ink-900/60">
                          {[
                            x.selfCleaned && "Самостоятельно чистили",
                            x.repaired && "Ранее ремонтировали",
                            x.painted && "Ранее красили",
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      )
                    );
                  })()}
                  <p className="text-xs text-ink-900/45">
                    {workshopStatus(item.status).stage}
                  </p>
                </div>
              </div>

              <input
                className="input mt-2 h-9 text-sm"
                placeholder="Комментарий мастера: что сделали, на что обратить внимание"
                value={note}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, [item.label]: e.target.value }))
                }
                onBlur={() => {
                  const value = draft[item.label];
                  if (value !== undefined && value !== item.note)
                    patch(item.label, { note: value });
                }}
              />

              {!compact && (
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <PhotoStrip
                    title="Фото «до»"
                    attachments={before}
                    scope={scope}
                  />
                  <PhotoStrip
                    title="Фото «после»"
                    attachments={after}
                    scope={scope}
                  />
                </div>
              )}
            </div>
          );
        })}
        {items.length === 0 && (
          <p className="rounded-xl bg-sand-100 px-4 py-3 text-sm text-ink-900/50">
            В заказе нет изделий — добавьте состав заказа.
          </p>
        )}
      </div>

      <StatusLegend />
    </fieldset>
  );
}
