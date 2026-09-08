import { CHANNEL_LABELS, type ChannelType } from "@crmbase/shared";
import { Link } from "@tanstack/react-router";
import clsx from "clsx";
import { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Loading, PageHeader, SourceTag } from "../components/ui";
import { money, num } from "../lib/format";
import {
  useByOwner,
  useBySource,
  useDialogQuality,
  useFunnelStats,
  usePipelines,
  useResponseTime,
  useTopProducts,
} from "../lib/queries";
import type { DialogQualityStats, ResponseTimeStats } from "../lib/types";

export function ReportsPage() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const period = {
    from: from || undefined,
    to: to ? `${to}T23:59:59` : undefined,
  };

  const pipelines = usePipelines();
  const [pipelineId, setPipelineId] = useState<string | undefined>();
  const activePipeline =
    pipelines.data?.find((p) => p.id === pipelineId) ??
    pipelines.data?.find((p) => p.isDefault) ??
    pipelines.data?.[0];

  const funnel = useFunnelStats(activePipeline?.id, period);
  const bySource = useBySource(period);
  const byOwner = useByOwner(period);
  const topProducts = useTopProducts(period);
  const response = useResponseTime(period);
  const quality = useDialogQuality(period);

  return (
    <div>
      <PageHeader
        title="Отчёты"
        subtitle="Конверсия воронки, источники, менеджеры, топ каталога"
        actions={
          <div className="flex items-center gap-2">
            <input
              aria-label="Период с"
              type="date"
              className="input w-40"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
            <span className="text-ink-900/40">—</span>
            <input
              aria-label="Период по"
              type="date"
              className="input w-40"
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </div>
        }
      />

      <div className="grid gap-6 xl:grid-cols-2">
        {/* Воронка */}
        <div className="card p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold">Воронка по этапам</h2>
            {(pipelines.data ?? []).length > 1 && (
              <select
                aria-label="Воронка"
                className="input w-44"
                value={activePipeline?.id ?? ""}
                onChange={(e) => setPipelineId(e.target.value)}
              >
                {(pipelines.data ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          {funnel.isLoading ? (
            <Loading />
          ) : (
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={funnel.data ?? []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e9e7e0" />
                <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} allowDecimals={false} />
                <Tooltip
                  formatter={(v: number, name: string) =>
                    name === "Сумма" ? money(v) : num(v)
                  }
                />
                <Bar
                  dataKey="count"
                  name="Сделок"
                  fill="#3d47f0"
                  radius={[6, 6, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          )}
          <div className="mt-3 grid gap-1 text-sm">
            {(funnel.data ?? []).map((s) => (
              <div key={s.stageId} className="flex justify-between">
                <span className="text-ink-900/60">{s.name}</span>
                <span>
                  {num(s.count)} · {money(s.amount)}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Источники */}
        <div className="card p-5">
          <h2 className="mb-4 text-lg font-semibold">Источники (выиграно)</h2>
          {bySource.isLoading ? (
            <Loading />
          ) : (
            <div className="space-y-2">
              {(bySource.data ?? []).map((s) => (
                <div
                  key={s.name}
                  className="flex items-center justify-between rounded-xl border border-sand-200 px-4 py-2.5"
                >
                  <SourceTag name={s.name} color={s.color} />
                  <span className="text-sm">
                    {num(s.count)} ·{" "}
                    <span className="font-semibold">{money(s.revenue)}</span>
                  </span>
                </div>
              ))}
              {(bySource.data ?? []).length === 0 && (
                <p className="text-sm text-ink-900/40">Нет данных за период.</p>
              )}
            </div>
          )}
        </div>

        {/* Менеджеры */}
        <div className="card p-5">
          <h2 className="mb-4 text-lg font-semibold">KPI по менеджерам</h2>
          {byOwner.isLoading ? (
            <Loading />
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-sand-200 text-left text-xs uppercase tracking-wide text-ink-900/40">
                  <th className="py-2">Менеджер</th>
                  <th className="py-2 text-right">Выиграно</th>
                  <th className="py-2 text-right">Выручка</th>
                </tr>
              </thead>
              <tbody>
                {(byOwner.data ?? []).map((o) => (
                  <tr
                    key={o.name}
                    className="border-b border-sand-100 last:border-0"
                  >
                    <td className="py-2">{o.name}</td>
                    <td className="py-2 text-right">{num(o.count)}</td>
                    <td className="py-2 text-right font-semibold">
                      {money(o.revenue)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Топ каталога */}
        <div className="card p-5">
          <h2 className="mb-4 text-lg font-semibold">Топ товаров и услуг</h2>
          {topProducts.isLoading ? (
            <Loading />
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-sand-200 text-left text-xs uppercase tracking-wide text-ink-900/40">
                  <th className="py-2">Позиция</th>
                  <th className="py-2 text-right">Кол-во</th>
                  <th className="py-2 text-right">Выручка</th>
                </tr>
              </thead>
              <tbody>
                {(topProducts.data ?? []).map((p) => (
                  <tr
                    key={p.name}
                    className="border-b border-sand-100 last:border-0"
                  >
                    <td className="py-2">{p.name}</td>
                    <td className="py-2 text-right">
                      {num(p.quantity)}
                      {p.unit ? ` ${p.unit}` : ""}
                    </td>
                    <td className="py-2 text-right font-semibold">
                      {money(p.revenue)}
                    </td>
                  </tr>
                ))}
                {(topProducts.data ?? []).length === 0 && (
                  <tr>
                    <td
                      colSpan={3}
                      className="py-4 text-center text-ink-900/40"
                    >
                      Нет данных за период.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>

        {/* Скорость ответа на заявку */}
        <div className="card p-5">
          <div className="mb-1 flex items-baseline justify-between gap-3">
            <h2 className="text-lg font-semibold">Скорость ответа на заявку</h2>
            <span className="text-xs text-ink-900/40">
              от сообщения клиента до нашего ответа
            </span>
          </div>
          {response.isLoading ? (
            <Loading />
          ) : (
            <ResponseTimeCard data={response.data} />
          )}
        </div>

        {/* Качество диалогов */}
        <div className="card p-5">
          <div className="mb-1 flex items-baseline justify-between gap-3">
            <h2 className="text-lg font-semibold">Качество диалогов</h2>
            {quality.data && (
              <span className="text-xs text-ink-900/40">
                норматив первого ответа — {quality.data.targetMinutes} мин
              </span>
            )}
          </div>
          {quality.isLoading ? (
            <Loading />
          ) : (
            <DialogQualityCard data={quality.data} />
          )}
        </div>
      </div>
    </div>
  );
}

/** Минуты человеческим языком: «12 мин», «2 ч 10 мин», «3 дн». */
function mins(v: number): string {
  if (v < 60) return `${v} мин`;
  if (v < 60 * 24) {
    const h = Math.floor(v / 60);
    const m = v % 60;
    return m ? `${h} ч ${m} мин` : `${h} ч`;
  }
  return `${Math.round(v / (60 * 24))} дн`;
}

/** Плитка с числом — крупно то, на что смотрят в первую очередь. */
function Tile({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "warn" | "bad";
}) {
  return (
    <div className="rounded-xl border border-sand-200 bg-sand-50 px-4 py-3">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-900/40">
        {label}
      </div>
      <div
        className={clsx(
          "mt-1 font-display text-2xl font-semibold tracking-tightest",
          tone === "bad" && "text-rose-600",
          tone === "warn" && "text-amber-600",
        )}
      >
        {value}
      </div>
    </div>
  );
}

function ResponseTimeCard({ data }: { data?: ResponseTimeStats }) {
  if (!data || data.overall.answered + data.overall.unanswered === 0) {
    return <p className="text-sm text-ink-900/40">Нет диалогов за период.</p>;
  }
  const { overall, waitingNow, byChannel } = data;
  return (
    <div>
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tile label="В среднем" value={mins(overall.avgMinutes)} />
        <Tile label="Медиана" value={mins(overall.medianMinutes)} />
        <Tile
          label="Без ответа"
          value={String(overall.unanswered)}
          tone={overall.unanswered > 0 ? "bad" : undefined}
        />
        <Tile
          label="Ждут сейчас"
          value={String(waitingNow.count)}
          tone={waitingNow.count > 0 ? "warn" : undefined}
        />
      </div>

      {waitingNow.count > 0 && (
        <p className="mt-3 text-sm text-amber-700">
          Дольше всех клиент ждёт {mins(waitingNow.maxWaitMinutes)} — начните с
          него.
        </p>
      )}

      {byChannel.length > 0 && (
        <div className="mt-4 space-y-1.5">
          {byChannel.map((ch) => (
            <div
              key={ch.channel}
              className="flex items-center justify-between text-sm"
            >
              <span className="text-ink-900/60">
                {CHANNEL_LABELS[ch.channel as ChannelType] ?? ch.channel}
              </span>
              <span>
                {mins(ch.avgMinutes)}{" "}
                <span className="text-ink-900/40">· {num(ch.answered)}</span>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Цвет оценки диалога: A — хорошо, D — разбирать. */
const GRADE_TONE: Record<string, string> = {
  A: "bg-emerald-500/10 text-emerald-700",
  B: "bg-brand-500/10 text-brand-700",
  C: "bg-amber-500/15 text-amber-700",
  D: "bg-rose-500/10 text-rose-700",
};

function DialogQualityCard({ data }: { data?: DialogQualityStats }) {
  if (!data || data.dialogs === 0) {
    return <p className="text-sm text-ink-900/40">Нет диалогов за период.</p>;
  }
  return (
    <div>
      <div className="mt-3 grid grid-cols-3 gap-3">
        <Tile label="Средний балл" value={`${data.overall} из 100`} />
        <Tile label="Диалогов" value={String(data.dialogs)} />
        <Tile
          label="Ждут ответа"
          value={String(data.waiting)}
          tone={data.waiting > 0 ? "warn" : undefined}
        />
      </div>

      {data.byManager.length > 0 && (
        <table className="mt-4 w-full text-sm">
          <thead>
            <tr className="border-b border-sand-200 text-left text-xs uppercase tracking-wide text-ink-900/40">
              <th className="py-2">Менеджер</th>
              <th className="py-2 text-right">Диалогов</th>
              <th className="py-2 text-right">Балл</th>
              <th className="py-2 text-right">1-й ответ</th>
            </tr>
          </thead>
          <tbody>
            {data.byManager.map((m) => (
              <tr
                key={m.manager}
                className="border-b border-sand-100 last:border-0"
              >
                <td className="py-2">{m.manager}</td>
                <td className="py-2 text-right">{num(m.dialogs)}</td>
                <td className="py-2 text-right font-semibold">{m.avgScore}</td>
                <td className="py-2 text-right">
                  {m.avgFirstResponseMin == null
                    ? "—"
                    : mins(m.avgFirstResponseMin)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {data.worst.length > 0 && (
        <div className="mt-5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-900/40">
            Разобрать в первую очередь
          </h3>
          <div className="mt-2 space-y-2">
            {data.worst.slice(0, 5).map((d) => (
              // Из отчёта — сразу в переписку: разбирать диалог удобнее там
              <Link
                to="/inbox"
                search={{ open: d.id }}
                key={d.id}
                className="block rounded-xl border border-sand-200 px-4 py-2.5 transition-colors hover:bg-sand-50"
                title="Открыть диалог"
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="truncate text-sm font-medium">
                    {d.contactName || "Без имени"}
                    <span className="ml-2 text-xs font-normal text-ink-900/40">
                      {CHANNEL_LABELS[d.channel as ChannelType] ?? d.channel}
                      {d.manager ? ` · ${d.manager}` : ""}
                    </span>
                  </span>
                  <span
                    className={clsx(
                      "shrink-0 rounded-md px-2 py-0.5 text-xs font-semibold",
                      GRADE_TONE[d.grade],
                    )}
                  >
                    {d.grade} · {d.score}
                  </span>
                </div>
                {d.hints.length > 0 && (
                  <p className="mt-1 text-xs text-ink-900/55">{d.hints[0]}</p>
                )}
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
