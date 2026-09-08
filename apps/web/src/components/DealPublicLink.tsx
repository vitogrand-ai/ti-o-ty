/**
 * Ссылка на заказ для клиента.
 *
 * Одна ссылка вместо десяти сообщений «ну что там мои кеды»: клиент открывает
 * страницу без входа в CRM и видит этап, срок готовности и остаток к оплате,
 * а вопрос со страницы падает в «Диалоги». Саму страницу отдаёт API
 * (`apps/api/src/routes/publicOrder.ts`).
 *
 * Ссылка выдаётся по кнопке, а не заводится всем заказам сразу: пока менеджер
 * её не отправил, снаружи никакой страницы не существует. Отзыв закрывает
 * доступ мгновенно.
 */
import { useState } from "react";
import { dateTime } from "../lib/format";
import { useIssueDealLink, useRevokeDealLink } from "../lib/queries";
import { toast } from "../lib/toast";
import type { Deal } from "../lib/types";
import { ConfirmDialog } from "./Modal";

/** Полный адрес страницы заказа — короткий путь /o/<токен> проксирует nginx. */
function publicUrl(token: string): string {
  return `${window.location.origin}/o/${token}`;
}

export function DealPublicLink({ deal }: { deal: Deal }) {
  const issue = useIssueDealLink();
  const revoke = useRevokeDealLink();
  const [confirmRevoke, setConfirmRevoke] = useState(false);

  const token = deal.publicToken ?? null;
  const url = token ? publicUrl(token) : "";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast("Ссылка скопирована — отправьте её клиенту");
    } catch {
      // Буфер обмена недоступен (не HTTPS, старый браузер) — не тупик:
      // ссылка и так лежит в поле, её можно выделить и скопировать руками.
      toast("Скопируйте ссылку из поля вручную", "error");
    }
  };

  return (
    <div className="rounded-xl border border-sand-200 p-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">Ссылка для клиента</h3>
        {token && (deal.publicViewCount ?? 0) > 0 && (
          <span className="text-xs text-ink-900/45">
            открывали {deal.publicViewCount} раз
            {deal.publicViewedAt ? ` · ${dateTime(deal.publicViewedAt)}` : ""}
          </span>
        )}
      </div>

      {token ? (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input
              aria-label="Ссылка на страницу заказа"
              className="input min-w-0 flex-1 font-mono text-xs"
              readOnly
              value={url}
              onFocus={(e) => e.currentTarget.select()}
            />
            <button type="button" className="btn-outline" onClick={copy}>
              Копировать
            </button>
            <a
              className="btn-outline"
              href={url}
              target="_blank"
              rel="noreferrer"
            >
              Открыть
            </a>
            <button
              type="button"
              className="btn-ghost text-rose-600"
              onClick={() => setConfirmRevoke(true)}
            >
              Отозвать
            </button>
          </div>
          <p className="mt-2 text-xs text-ink-900/45">
            {(deal.publicViewCount ?? 0) === 0
              ? "Клиент ещё не открывал страницу."
              : "Клиент видит этап, срок готовности и остаток к оплате. Вопрос со страницы придёт в «Диалоги»."}
          </p>
        </>
      ) : (
        <div className="mt-3">
          <button
            type="button"
            className="btn-outline"
            disabled={issue.isPending}
            onClick={async () => {
              await issue.mutateAsync(deal.id);
              toast("Ссылка создана");
            }}
          >
            Создать ссылку
          </button>
          <p className="mt-2 text-xs text-ink-900/45">
            Клиент откроет статус заказа без входа в CRM — не придётся отвечать
            на «когда будет готово».
          </p>
        </div>
      )}

      <ConfirmDialog
        open={confirmRevoke}
        title="Отозвать ссылку?"
        message="Страница перестанет открываться. Если отправите ссылку снова — она будет новой, старая работать не станет."
        confirmLabel="Отозвать"
        loading={revoke.isPending}
        onCancel={() => setConfirmRevoke(false)}
        onConfirm={async () => {
          await revoke.mutateAsync(deal.id);
          setConfirmRevoke(false);
          toast("Ссылка отозвана");
        }}
      />
    </div>
  );
}
