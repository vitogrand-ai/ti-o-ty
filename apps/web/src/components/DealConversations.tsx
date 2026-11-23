import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CHANNEL_LABELS, type ChannelType } from "@crmbase/shared";
import { api } from "../lib/api";
import { ThreadView } from "../pages/InboxPage";
export function DealConversations({ dealId }: { dealId: string }) {
  const [selected, setSelected] = useState<string>();
  const query = useQuery({
    queryKey: ["deal-conversations", dealId],
    queryFn: () =>
      api.get<{ id: string; channel: ChannelType }[]>(
        `/deals/${dealId}/conversations`,
      ),
  });
  if (query.isError)
    return (
      <button
        type="button"
        className="btn-outline"
        onClick={() => void query.refetch()}
      >
        Повторить загрузку диалогов
      </button>
    );
  if (query.isLoading) return <p role="status">Загружаем диалоги…</p>;
  const active = query.data?.some((c) => c.id === selected)
    ? selected
    : query.data?.[0]?.id;
  return (
    <section className="min-w-0">
      <h3 className="mb-2 font-semibold">Диалоги клиента</h3>
      {query.data?.length ? (
        <>
          <div className="mb-2 flex flex-wrap gap-2">
            {query.data.map((c) => (
              <button
                key={c.id}
                type="button"
                className={c.id === active ? "btn-primary" : "btn-outline"}
                onClick={() => setSelected(c.id)}
              >
                {CHANNEL_LABELS[c.channel] ?? c.channel}
              </button>
            ))}
          </div>
          <div className="flex h-[65dvh] min-h-80 min-w-0 flex-col overflow-hidden rounded-xl border border-sand-200">
            <ThreadView
              embedded
              key={active}
              id={active}
              onOpenClient={() => {}}
            />
          </div>
          <Link
            to="/inbox"
            search={{ open: active }}
            className="btn-ghost mt-2"
          >
            Открыть в разделе «Диалоги»
          </Link>
        </>
      ) : (
        <p className="text-sm text-ink-900/60">
          Диалог с клиентом ещё не привязан
        </p>
      )}
    </section>
  );
}
