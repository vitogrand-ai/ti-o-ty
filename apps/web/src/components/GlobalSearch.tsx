import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { money } from "../lib/format";
import { useGlobalSearch } from "../lib/queries";
import { Spinner, StageBadge } from "./ui";

/** Глобальный поиск по сделкам, клиентам и каталогу (Ctrl+K). */
export function GlobalSearch({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const results = useGlobalSearch(q);
  const navigate = useNavigate();

  useEffect(() => {
    if (open) setQ("");
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const r = results.data;
  const empty =
    q.trim().length >= 2 &&
    !results.isFetching &&
    r &&
    !r.deals.length &&
    !r.clients.length &&
    !r.products.length;

  const openDeal = (id: string) => {
    navigate({ to: "/deals", search: { open: id } });
    onClose();
  };
  const openClient = (id: string) => {
    navigate({ to: "/clients", search: { open: id } });
    onClose();
  };
  const openProduct = (name: string) => {
    navigate({ to: "/products", search: { q: name } });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center p-4 pt-[12vh]">
      <button
        type="button"
        aria-label="Закрыть поиск"
        className="fixed inset-0 bg-ink-950/40 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="relative w-full max-w-xl overflow-hidden rounded-2xl bg-white shadow-float animate-fade-up">
        <div className="flex items-center gap-2 border-b border-sand-200 px-4">
          <span className="text-ink-900/35">🔍</span>
          <input
            autoFocus
            className="flex-1 bg-transparent py-3.5 text-sm outline-none placeholder:text-ink-900/35"
            placeholder="Поиск: сделка, клиент, товар/услуга…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          {results.isFetching && <Spinner className="h-4 w-4" />}
          <kbd className="rounded bg-sand-100 px-1.5 py-0.5 text-[11px] text-ink-900/40">
            Esc
          </kbd>
        </div>

        <div className="max-h-[60vh] overflow-y-auto">
          {q.trim().length < 2 && (
            <p className="px-4 py-8 text-center text-sm text-ink-900/40">
              Введите минимум 2 символа
            </p>
          )}
          {empty && (
            <p className="px-4 py-8 text-center text-sm text-ink-900/40">
              Ничего не найдено
            </p>
          )}

          {!!r?.deals.length && (
            <Section title="Сделки">
              {r.deals.map((d) => (
                <button
                  type="button"
                  key={d.id}
                  className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-sand-50"
                  onClick={() => openDeal(d.id)}
                >
                  <span className="font-mono text-xs font-semibold text-ink-900/40">
                    №{d.number}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {d.title}
                    <span className="ml-2 text-xs text-ink-900/40">
                      {d.clientName}
                    </span>
                  </span>
                  <StageBadge
                    name={d.stage.name}
                    kind={d.stage.kind}
                    color={d.stage.color}
                  />
                  <span className="text-sm font-semibold">
                    {money(d.amount)}
                  </span>
                </button>
              ))}
            </Section>
          )}

          {!!r?.clients.length && (
            <Section title="Клиенты">
              {r.clients.map((c) => (
                <button
                  type="button"
                  key={c.id}
                  className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-sand-50"
                  onClick={() => openClient(c.id)}
                >
                  <span className="text-base">👤</span>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">
                    {c.name}
                    {c.company ? ` · ${c.company}` : ""}
                  </span>
                  <span className="text-xs text-ink-900/45">{c.phone}</span>
                </button>
              ))}
            </Section>
          )}

          {!!r?.products.length && (
            <Section title="Каталог">
              {r.products.map((p) => (
                <button
                  type="button"
                  key={p.id}
                  className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-sand-50"
                  onClick={() => openProduct(p.name)}
                >
                  <span className="text-base">📦</span>
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {p.name}
                    <span className="ml-2 text-xs text-ink-900/40">
                      {p.category}
                    </span>
                  </span>
                  <span className="text-sm font-semibold">
                    {money(p.price)}
                  </span>
                </button>
              ))}
            </Section>
          )}
        </div>
      </div>
    </div>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <p className="px-4 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-ink-900/40">
        {title}
      </p>
      {children}
    </div>
  );
}
