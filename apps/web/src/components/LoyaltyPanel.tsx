/**
 * Программа лояльности в карточке клиента: баланс, уровень с прогрессом,
 * персональный промокод, ближайшее сгорание и история операций.
 * Руководство может поправить баланс вручную — операция остаётся в журнале.
 */
import { formatPhone } from "@crmbase/shared";
import { useState } from "react";
import { ApiError } from "../lib/api";
import { date, money, num } from "../lib/format";
import { useAuth } from "../lib/auth";
import {
  useAdjustLoyalty,
  useJoinLoyalty,
  useLinkReferral,
  useLoyalty,
  useReviewBonus,
  useWelcomeBonus,
} from "../lib/queries";
import { toast } from "../lib/toast";
import type { LoyaltyTxn } from "../lib/types";
import { Loading } from "./ui";

/** Человеческие названия операций для истории. */
const TXN_LABELS: Record<LoyaltyTxn["type"], string> = {
  EARN: "Кэшбэк за заказ",
  REDEEM: "Оплата бонусами",
  EXPIRE: "Сгорание",
  WELCOME: "Приветственные баллы",
  BIRTHDAY: "Подарок ко дню рождения",
  REFERRAL: "Реферальные баллы",
  REVIEW: "Бонусы за отзыв",
  ADJUST: "Корректировка",
};

export function LoyaltyPanel({ clientId }: { clientId: string }) {
  const { user } = useAuth();
  const info = useLoyalty(clientId);
  const join = useJoinLoyalty();
  const adjust = useAdjustLoyalty();
  const review = useReviewBonus();
  const referral = useLinkReferral();
  const welcomeBonus = useWelcomeBonus();
  // «Привёл друг»: админ вписывает номер того, кто привёл клиента —
  // и при подключении, и позже в карточке участника
  const [friendPhone, setFriendPhone] = useState("");
  // Приветственные баллы админ выбирает при подключении: пресет или своя сумма
  const [welcome, setWelcome] = useState("");
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjustAmount, setAdjustAmount] = useState("");
  const [adjustNote, setAdjustNote] = useState("");
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewNote, setReviewNote] = useState("");

  // Правка баланса вручную — прерогатива руководства
  const canAdjust = user?.role === "ADMIN" || user?.role === "DIRECTOR";

  if (info.isLoading) return <Loading />;
  const data = info.data;
  if (!data) return null;

  // ── Клиент ещё не в программе ──
  if (!data.enrolled) {
    const presets = data.settings.welcomePresets ?? [];
    // Пустое поле = значение по умолчанию из настроек программы
    const welcomeNum = welcome.trim() === "" ? null : Number(welcome);
    const welcomeBad =
      welcomeNum !== null && (!Number.isFinite(welcomeNum) || welcomeNum < 0);

    return (
      <div className="rounded-xl border border-dashed border-sand-300 p-4">
        <p className="text-sm font-medium">Не участвует в программе</p>
        <p className="mt-1 text-xs text-ink-900/45">
          Выберите приветственные бонусы или впишите свою сумму. Если клиента
          привёл друг — укажите его телефон: другу начислим{" "}
          {num(data.settings.referralInviter)} бонусов, а клиенту достанется
          скидка {data.settings.referralInviteeDiscountPct}% на первый заказ.
        </p>

        <div className="mt-3">
          <span className="label">Приветственные бонусы</span>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            {presets.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setWelcome(String(p))}
                className={`rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${
                  welcome === String(p)
                    ? "border-brand-500 bg-brand-50 text-brand-700"
                    : "border-sand-200 hover:bg-sand-50"
                }`}
              >
                {num(p)}
              </button>
            ))}
            <input
              className="input max-w-32"
              inputMode="numeric"
              placeholder={`своя (${num(data.settings.welcomeBonus)})`}
              value={welcome}
              onChange={(e) => setWelcome(e.target.value)}
              aria-label="Своя сумма приветственных бонусов"
            />
          </div>
          {welcomeBad && (
            <p className="mt-1 text-xs text-rose-600">
              Бонусы — целое число не меньше нуля
            </p>
          )}
        </div>

        {/* Реферальная программа: вместо промокода админ вписывает телефон
            того, кто привёл клиента (доработка 8, п. 3). Номер не нашёлся в
            базе — подключение не проходит целиком, чтобы его поправили */}
        <div className="mt-3">
          <span className="label">Кто привёл клиента</span>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <input
              className="input max-w-52"
              inputMode="tel"
              placeholder="+7 (___) ___-__-__"
              aria-label="Телефон пригласившего"
              value={friendPhone}
              onChange={(e) => setFriendPhone(e.target.value)}
            />
            <button
              type="button"
              className="btn-primary"
              disabled={join.isPending || welcomeBad}
              onClick={async () => {
                try {
                  await join.mutateAsync({
                    clientId,
                    inviterPhone: friendPhone.trim() || undefined,
                    welcomeBonus:
                      welcomeNum === null ? undefined : Math.trunc(welcomeNum),
                  });
                  setFriendPhone("");
                  toast(
                    friendPhone.trim()
                      ? `Клиент в программе · другу начислено ${num(data.settings.referralInviter)} бонусов`
                      : "Клиент в программе лояльности",
                  );
                } catch (e) {
                  toast(
                    e instanceof ApiError ? e.message : "Не удалось подключить",
                    "error",
                  );
                }
              }}
            >
              {join.isPending ? "Подключаем…" : "Подключить"}
            </button>
          </div>
          <p className="mt-1 text-xs text-ink-900/40">
            Не по рекомендации — оставьте поле пустым
          </p>
        </div>
      </div>
    );
  }

  const acc = data.account;
  if (!acc) return null;
  const txns = acc.txns ?? [];

  return (
    <div className="space-y-4">
      {canAdjust && !txns.some((t) => t.type === "WELCOME") && (
        <div className="rounded-xl border border-sand-200 p-4">
          <p className="mb-2 text-sm font-semibold">Приветственные бонусы</p>
          <div className="flex flex-wrap gap-2">
            {data.settings.welcomePresets.map((amount) => (
              <button
                key={amount}
                type="button"
                className="btn-outline"
                onClick={() => setWelcome(String(amount))}
              >
                {amount}
              </button>
            ))}
            <input
              className="input max-w-36"
              aria-label="Сумма приветственных бонусов"
              inputMode="numeric"
              placeholder="Своя сумма"
              value={welcome}
              onChange={(e) => setWelcome(e.target.value)}
            />
            <button
              type="button"
              className="btn-primary"
              disabled={
                welcomeBonus.isPending ||
                !Number.isInteger(Number(welcome)) ||
                Number(welcome) <= 0
              }
              onClick={() =>
                welcomeBonus.mutate(
                  { clientId, amount: Number(welcome) },
                  {
                    onError: (e) =>
                      toast(
                        e instanceof ApiError
                          ? e.message
                          : "Не удалось начислить бонусы",
                        "error",
                      ),
                  },
                )
              }
            >
              Начислить
            </button>
          </div>
        </div>
      )}
      {/* Баланс, уровень и промокод */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-sand-200 px-4 py-3">
          <p className="text-xs text-ink-900/50">Баланс</p>
          <p className="mt-0.5 font-display text-2xl font-semibold">
            {num(acc.balance)}
          </p>
          <p className="text-xs text-ink-900/40">
            1 бонус = 1 ₽ · до {data.settings.redeemCapPct}% заказа
          </p>
        </div>
        {/* Ставка едина для всех: 7% с каждой покупки (доработка 6, п. 6) */}
        <div className="rounded-xl border border-sand-200 px-4 py-3">
          <p className="text-xs text-ink-900/50">Кэшбэк</p>
          <p className="mt-0.5 font-display text-2xl font-semibold">
            {data.rate ?? data.settings.cashbackPct}%
          </p>
          <p className="text-xs text-ink-900/40">
            с каждой покупки · бонусы живут {data.settings.ttlDays} дней
          </p>
        </div>
        <div className="rounded-xl border border-sand-200 px-4 py-3">
          <p className="text-xs text-ink-900/50">Промокод</p>
          <p className="mt-0.5 font-display text-lg font-semibold">
            {acc.referralCode}
          </p>
          <p className="text-xs text-ink-900/40">
            другу скидка {data.settings.referralInviteeDiscountPct}%, вам{" "}
            {num(data.settings.referralInviter)} бонусов
          </p>
        </div>
      </div>

      {/* Ставка кэшбэка теперь одна на всех, поэтому шкала уровней убрана —
          осталось то, что действительно интересно: сколько клиент оставил */}
      <p className="text-xs text-ink-900/45">
        потрачено {money(acc.lifetimeSpend)} за всё время
      </p>

      {/* Ближайшее сгорание — повод напомнить клиенту */}
      {data.nextExpiry &&
        new Date(data.nextExpiry.expiresAt).getTime() - Date.now() <=
          30 * 86400000 && (
          <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3">
            <p className="text-sm">
              <span className="font-medium">
                {num(data.nextExpiry.remaining)} бонусов
              </span>{" "}
              сгорят {date(data.nextExpiry.expiresAt)}
            </p>
            <p className="mt-0.5 text-xs text-ink-900/50">
              Хороший повод предложить чистку или уход
            </p>
          </div>
        )}

      {/* Скидка приглашённому: висит до первого заказа */}
      {(acc.inviteDiscountPct ?? 0) > 0 && !acc.inviteDiscountUsedAt && (
        <div className="rounded-xl border border-brand-200 bg-brand-50/60 px-4 py-3">
          <p className="text-sm">
            Клиент пришёл по рекомендации — скидка{" "}
            <span className="font-medium">{acc.inviteDiscountPct}%</span> на
            первый заказ
          </p>
          <p className="mt-0.5 text-xs text-ink-900/50">
            Применим сами, когда создадите заказ с позициями
          </p>
        </div>
      )}

      {/* Кто привёл клиента: админ вписывает номер друга — тому сразу уходят
          реферальные бонусы, а клиенту достаётся скидка на первый заказ */}
      <div className="rounded-xl border border-sand-200 p-3">
        <p className="text-sm font-medium">Привёл друг</p>
        {acc.referredById ? (
          <p className="mt-1 text-xs text-ink-900/50">
            Пригласивший уже указан — бонусы начислены.
          </p>
        ) : (
          <>
            <p className="mt-1 text-xs text-ink-900/45">
              Введите номер того, кто привёл клиента: ему —{" "}
              {num(data.settings.referralInviter)} бонусов, клиенту — скидка{" "}
              {data.settings.referralInviteeDiscountPct}% на первый заказ.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                className="input max-w-52"
                inputMode="tel"
                placeholder="+7 (___) ___-__-__"
                aria-label="Телефон пригласившего"
                value={friendPhone}
                onChange={(e) => setFriendPhone(e.target.value)}
              />
              <button
                type="button"
                className="btn-outline"
                disabled={referral.isPending || friendPhone.trim().length < 5}
                onClick={async () => {
                  try {
                    const res = await referral.mutateAsync({
                      clientId,
                      phone: friendPhone.trim(),
                    });
                    setFriendPhone("");
                    toast(
                      `${res.inviter.name} (${formatPhone(friendPhone)}) получил ${num(res.awarded)} бонусов`,
                    );
                  } catch (e) {
                    toast(
                      e instanceof ApiError
                        ? e.message
                        : "Не удалось начислить бонусы",
                      "error",
                    );
                  }
                }}
              >
                Начислить другу
              </button>
            </div>
          </>
        )}
      </div>

      {/* Бонусы за отзыв — начисляет менеджер, когда отзыв появился */}
      <div>
        {reviewOpen ? (
          <div className="rounded-xl border border-sand-200 p-3">
            <div className="flex flex-wrap items-end gap-2">
              <div className="flex-1">
                <label className="label" htmlFor="rev-note">
                  Где оставлен отзыв
                </label>
                <input
                  id="rev-note"
                  className="input"
                  placeholder="Яндекс Карты"
                  value={reviewNote}
                  onChange={(e) => setReviewNote(e.target.value)}
                />
              </div>
              <button
                type="button"
                className="btn-primary"
                disabled={review.isPending}
                onClick={async () => {
                  try {
                    await review.mutateAsync({
                      clientId,
                      note: reviewNote.trim()
                        ? `Отзыв: ${reviewNote.trim()}`
                        : undefined,
                    });
                    toast(
                      `Начислено ${num(data.settings.reviewBonus)} бонусов за отзыв`,
                    );
                    setReviewOpen(false);
                    setReviewNote("");
                  } catch (e) {
                    toast(
                      e instanceof ApiError
                        ? e.message
                        : "Не удалось начислить",
                      "error",
                    );
                  }
                }}
              >
                {review.isPending ? "Начисляем…" : "Начислить"}
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => setReviewOpen(false)}
              >
                Отмена
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="btn-ghost"
            onClick={() => setReviewOpen(true)}
          >
            Начислить {num(data.settings.reviewBonus)} за отзыв
          </button>
        )}
      </div>

      {/* Ручная корректировка — только руководство */}
      {canAdjust && (
        <div>
          {adjustOpen ? (
            <div className="rounded-xl border border-sand-200 p-3">
              <div className="flex flex-wrap items-end gap-2">
                <div>
                  <label className="label" htmlFor="adj-amount">
                    Бонусы (+/−)
                  </label>
                  <input
                    id="adj-amount"
                    className="input max-w-32"
                    placeholder="−500"
                    value={adjustAmount}
                    onChange={(e) => setAdjustAmount(e.target.value)}
                  />
                </div>
                <div className="flex-1">
                  <label className="label" htmlFor="adj-note">
                    Причина
                  </label>
                  <input
                    id="adj-note"
                    className="input"
                    placeholder="Компенсация за задержку заказа"
                    value={adjustNote}
                    onChange={(e) => setAdjustNote(e.target.value)}
                  />
                </div>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={adjust.isPending}
                  onClick={async () => {
                    const amount = Number(adjustAmount.replace(",", "."));
                    if (!Number.isFinite(amount) || amount === 0) {
                      toast("Укажите ненулевое число бонусов", "error");
                      return;
                    }
                    try {
                      await adjust.mutateAsync({
                        clientId,
                        amount: Math.trunc(amount),
                        note: adjustNote,
                      });
                      toast("Баланс скорректирован");
                      setAdjustOpen(false);
                      setAdjustAmount("");
                      setAdjustNote("");
                    } catch (e) {
                      toast(
                        e instanceof ApiError
                          ? e.message
                          : "Не удалось скорректировать",
                        "error",
                      );
                    }
                  }}
                >
                  Провести
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setAdjustOpen(false)}
                >
                  Отмена
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="btn-ghost"
              onClick={() => setAdjustOpen(true)}
            >
              Скорректировать баланс
            </button>
          )}
        </div>
      )}

      {/* История операций */}
      <div>
        <p className="label mb-1.5">История</p>
        {txns.length === 0 ? (
          <p className="text-sm text-ink-900/40">Операций пока нет</p>
        ) : (
          <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
            {txns.map((t) => (
              <div
                key={t.id}
                className="flex items-baseline justify-between gap-3 rounded-lg border border-sand-100 px-3 py-2 text-sm"
              >
                <div className="min-w-0">
                  <p className="truncate">{TXN_LABELS[t.type]}</p>
                  <p className="text-xs text-ink-900/40">
                    {date(t.createdAt)}
                    {t.note ? ` · ${t.note}` : ""}
                    {t.author ? ` · ${t.author}` : ""}
                  </p>
                </div>
                <span
                  className={`shrink-0 tabular-nums font-medium ${
                    t.amount > 0 ? "text-emerald-600" : "text-ink-900/60"
                  }`}
                >
                  {t.amount > 0 ? "+" : ""}
                  {num(t.amount)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
