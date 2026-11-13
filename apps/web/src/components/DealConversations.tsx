import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { api } from "../lib/api";
import { CHANNEL_LABELS, type ChannelType } from "@crmbase/shared";

export function DealConversations({ dealId }: { dealId: string }) {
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
  if (query.isLoading)
    return <p className="text-xs text-ink-900/60">Загружаем диалоги…</p>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {query.data?.length ? (
        query.data.map((c) => (
          <Link
            key={c.id}
            to="/inbox"
            search={{ open: c.id }}
            className="btn-outline"
          >
            Открыть диалог · {CHANNEL_LABELS[c.channel] ?? c.channel}
          </Link>
        ))
      ) : (
        <span className="text-xs text-ink-900/60">
          Диалог с клиентом ещё не привязан
        </span>
      )}
    </div>
  );
}
