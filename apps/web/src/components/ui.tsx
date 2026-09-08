import type { StageKind } from "@crmbase/shared";
import clsx from "clsx";
import type { ReactNode } from "react";

// ───────── Бейдж этапа сделки (цвет — из настроек этапа) ─────────
const STAGE_KIND_FALLBACK: Record<StageKind, string> = {
  OPEN: "#3d47f0",
  WON: "#12B76A",
  LOST: "#F04438",
};

export function StageBadge({
  name,
  kind,
  color,
}: {
  name: string;
  kind: StageKind;
  color?: string | null;
}) {
  const c = color || STAGE_KIND_FALLBACK[kind];
  return (
    <span className="badge" style={{ backgroundColor: `${c}1a`, color: c }}>
      <span
        className="h-1.5 w-1.5 rounded-full"
        style={{ backgroundColor: c }}
      />
      {name}
    </span>
  );
}

// ───────── Цветная метка источника ─────────
export function SourceTag({
  name,
  color,
}: {
  name: string;
  color?: string | null;
}) {
  const c = color || "#9b8bd0";
  return (
    <span className="badge" style={{ backgroundColor: `${c}1a`, color: c }}>
      <span
        className="h-1.5 w-1.5 rounded-full"
        style={{ backgroundColor: c }}
      />
      {name}
    </span>
  );
}

// ───────── Карточка метрики ─────────
export function StatCard({
  label,
  value,
  hint,
  icon,
  accent,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  accent?: "brand" | "amber" | "emerald" | "rose";
}) {
  const ring =
    accent === "amber"
      ? "from-accent-400/15"
      : accent === "emerald"
        ? "from-emerald-400/15"
        : accent === "rose"
          ? "from-rose-400/20"
          : "from-brand-400/15";
  return (
    <div className="card relative overflow-hidden p-5 animate-fade-up">
      <div
        className={clsx(
          "pointer-events-none absolute -right-8 -top-10 h-28 w-28 rounded-full bg-gradient-to-br to-transparent blur-2xl",
          ring,
        )}
      />
      <div className="flex items-start justify-between">
        <p className="text-sm font-medium text-ink-900/55">{label}</p>
        {icon && <div className="text-brand-500">{icon}</div>}
      </div>
      <p className="mt-2 font-display text-3xl font-semibold tracking-tightest">
        {value}
      </p>
      {hint && <p className="mt-1 text-sm text-ink-900/45">{hint}</p>}
    </div>
  );
}

// ───────── Сортируемый заголовок колонки (паттерн из VIVA RENT) ─────────
export interface SortState<K extends string = string> {
  key: K;
  dir: "asc" | "desc";
}

export function SortHeader<K extends string>({
  label,
  sortKey,
  sort,
  onSort,
  align = "left",
}: {
  label: string;
  sortKey: K;
  sort: SortState<K> | null;
  onSort: (key: K) => void;
  align?: "left" | "right";
}) {
  const active = sort?.key === sortKey;
  return (
    <th className={clsx("px-4 py-3", align === "right" && "text-right")}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        title="Сортировать"
        className={clsx(
          "inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wide transition-colors hover:text-brand-600",
          align === "right" && "flex-row-reverse",
        )}
      >
        {label}
        <span className={active ? "text-brand-600" : "opacity-30"}>
          {active ? (sort?.dir === "asc" ? "↑" : "↓") : "↕"}
        </span>
      </button>
    </th>
  );
}

// ───────── Заголовок страницы ─────────
export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold sm:text-3xl">{title}</h1>
        {subtitle && <p className="mt-1 text-ink-900/50">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

// ───────── Состояния ─────────
export function Spinner({ className }: { className?: string }) {
  return (
    <div
      className={clsx(
        "h-5 w-5 animate-spin rounded-full border-2 border-brand-200 border-t-brand-500",
        className,
      )}
    />
  );
}

export function Loading({ label = "Загрузка…" }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 py-20 text-ink-900/50">
      <Spinner />
      {label}
    </div>
  );
}

export function ErrorState({
  title = "Не удалось загрузить",
  hint = "Проверьте соединение и попробуйте ещё раз.",
  onRetry,
}: {
  title?: string;
  hint?: string;
  onRetry?: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-rose-200 bg-rose-50/40 py-16 text-center">
      <div className="mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-rose-100 text-2xl">
        ⚠️
      </div>
      <p className="font-display text-lg font-semibold text-rose-800">
        {title}
      </p>
      {hint && <p className="mt-1 max-w-sm text-sm text-ink-900/45">{hint}</p>}
      {onRetry && (
        <button type="button" onClick={onRetry} className="btn-outline mt-5">
          Повторить
        </button>
      )}
    </div>
  );
}

export function EmptyState({
  title,
  hint,
  action,
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-sand-300 py-16 text-center">
      <div className="mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-sand-100 text-2xl">
        📦
      </div>
      <p className="font-display text-lg font-semibold">{title}</p>
      {hint && <p className="mt-1 max-w-sm text-sm text-ink-900/45">{hint}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
