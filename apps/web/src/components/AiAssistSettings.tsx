/**
 * «Настройки» → «ИИ-помощник»: модель для кнопки ✨, ИИ-дежурный вне рабочих
 * часов и база знаний — условия, которые ИИ может называть клиенту сам.
 * Ключи моделей живут в окружении сервера, здесь только выбор и правила.
 */
import {
  AI_DUTY_CHANNELS,
  AI_DUTY_MODE_HINTS,
  AI_DUTY_MODE_LABELS,
  AI_PROVIDER_LABELS,
  type AiDutySettings,
  CHANNEL_LABELS,
  DEFAULT_AI_DUTY,
  aiDutyMode,
  aiDutySettings,
  aiProvider,
} from "@crmbase/shared";
import { useEffect, useState } from "react";
import { useAssistStatus, useSaveSetting, useSettings } from "../lib/queries";
import { toast } from "../lib/toast";

const KNOWLEDGE_MAX = 8000;

export function AiAssistEditor() {
  const settings = useSettings();
  const status = useAssistStatus();
  const save = useSaveSetting();
  const [v, setV] = useState<AiDutySettings>(DEFAULT_AI_DUTY);

  useEffect(() => {
    const parsed = aiDutySettings.safeParse(settings.data?.aiDuty ?? {});
    if (parsed.success) setV(parsed.data);
  }, [settings.data]);

  const set = <K extends keyof AiDutySettings>(k: K, val: AiDutySettings[K]) =>
    setV((prev) => ({ ...prev, [k]: val }));

  const toggleChannel = (ch: (typeof AI_DUTY_CHANNELS)[number]) =>
    set(
      "channels",
      v.channels.includes(ch)
        ? v.channels.filter((c) => c !== ch)
        : [...v.channels, ch],
    );

  const st = status.data;
  const keys = st?.providers;

  return (
    <div className="card p-5">
      <div className="mb-4">
        <h2 className="text-lg font-semibold">ИИ-помощник</h2>
        <p className="text-sm text-ink-900/45">
          Черновик ответа по кнопке ✨ в «Диалогах» и ответы клиентам вне
          рабочих часов
        </p>
      </div>

      <form
        className="space-y-5"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await save.mutateAsync({ key: "aiDuty", value: v });
            toast("Настройки ИИ сохранены");
          } catch (err) {
            toast(err instanceof Error ? err.message : "Не удалось сохранить");
          }
        }}
      >
        {/* ── Модель ── */}
        <fieldset className="space-y-2">
          <legend className="label mb-1">Модель</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {aiProvider.options.map((p) => (
              <label
                key={p}
                className="flex cursor-pointer items-start gap-2 rounded-xl border border-sand-200 px-3 py-2.5"
              >
                <input
                  type="radio"
                  name="ai-provider"
                  className="mt-1"
                  checked={v.provider === p}
                  onChange={() => set("provider", p)}
                />
                <span>
                  <span className="font-medium">{AI_PROVIDER_LABELS[p]}</span>
                  <span className="block text-xs text-ink-900/45">
                    {p === "yandex"
                      ? "Переписка остаётся в России"
                      : "Пишет живее, переписка уходит за рубеж"}
                    {keys && (keys[p] ? " · ключ задан" : " · нет ключа")}
                  </span>
                </span>
              </label>
            ))}
          </div>
          {v.provider === "openrouter" && (
            <input
              className="input"
              aria-label="Модель OpenRouter"
              placeholder="Модель OpenRouter, например anthropic/claude-sonnet-5.5 — пусто: по умолчанию"
              value={v.model}
              maxLength={120}
              onChange={(e) => set("model", e.target.value)}
            />
          )}
          <p className="text-xs text-ink-900/45">
            {st?.engine
              ? `Сейчас пишет: ${AI_PROVIDER_LABELS[st.engine.provider]} · ${st.engine.model}. Если у выбранной модели нет ключа, работает вторая.`
              : "Ключей моделей на сервере нет — кнопка ✨ и дежурный не работают."}
          </p>
        </fieldset>

        {/* ── Дежурство ── */}
        <fieldset className="space-y-3">
          <legend className="label mb-1">ИИ-дежурный</legend>
          <select
            className="input"
            aria-label="Режим дежурного"
            value={v.mode}
            onChange={(e) => set("mode", aiDutyMode.parse(e.target.value))}
          >
            {aiDutyMode.options.map((m) => (
              <option key={m} value={m}>
                {AI_DUTY_MODE_LABELS[m]}
              </option>
            ))}
          </select>
          <p className="text-xs text-ink-900/45">
            {AI_DUTY_MODE_HINTS[v.mode]}
            {st?.duty.enabled &&
              (st.duty.onDuty
                ? " Сейчас нерабочее время — ИИ дежурит."
                : " Сейчас рабочее время — ИИ молчит.")}
          </p>

          {v.mode !== "off" && (
            <>
              <div>
                <span className="label mb-1 block">Каналы</span>
                <div className="flex flex-wrap gap-2">
                  {AI_DUTY_CHANNELS.map((ch) => (
                    <label
                      key={ch}
                      className="flex cursor-pointer items-center gap-1.5 rounded-full border border-sand-200 px-3 py-1 text-sm"
                    >
                      <input
                        type="checkbox"
                        checked={v.channels.includes(ch)}
                        onChange={() => toggleChannel(ch)}
                      />
                      {CHANNEL_LABELS[ch]}
                    </label>
                  ))}
                </div>
                {v.channels.length === 0 && (
                  <p className="mt-1 text-xs text-amber-700">
                    Без каналов дежурный не отвечает.
                  </p>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <HourField
                  label="Рабочий день с (МСК)"
                  value={v.startHour}
                  max={23}
                  onChange={(n) => set("startHour", n)}
                />
                <HourField
                  label="Рабочий день до (МСК)"
                  value={v.endHour}
                  max={24}
                  onChange={(n) => set("endHour", n)}
                />
                {v.mode === "full" && (
                  <HourField
                    label="Ответов ИИ в диалоге"
                    value={v.maxPerDialog}
                    max={10}
                    onChange={(n) => set("maxPerDialog", Math.max(1, n))}
                  />
                )}
                <HourField
                  label="Пауза перед ответом, сек"
                  value={v.delaySec}
                  max={900}
                  onChange={(n) => set("delaySec", n)}
                />
              </div>
              <p className="text-xs text-ink-900/45">
                Пауза нужна, чтобы клиент успел дописать мысль. Меньше 15 секунд
                сервер не примет.
              </p>

              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={v.weekends}
                  onChange={(e) => set("weekends", e.target.checked)}
                />
                Дежурить в субботу и воскресенье весь день
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={v.escalate}
                  onChange={(e) => set("escalate", e.target.checked)}
                />
                <span>
                  Молчать на жалобах, порче вещи, деньгах и отмене
                  <span className="block text-xs text-ink-900/45">
                    Такой диалог утром останется непрочитанным для
                    администратора.
                  </span>
                </span>
              </label>

              <label className="block">
                <span className="label mb-1 block">
                  Приписка к первому ответу
                </span>
                <input
                  className="input"
                  value={v.signature}
                  maxLength={200}
                  onChange={(e) => set("signature", e.target.value)}
                />
              </label>
            </>
          )}
        </fieldset>

        {/* ── База знаний ── */}
        <label className="block">
          <span className="label mb-1 block">База знаний</span>
          <textarea
            className="input min-h-[220px] py-2.5 font-mono text-[13px] leading-relaxed"
            value={v.knowledge}
            maxLength={KNOWLEDGE_MAX}
            onChange={(e) => set("knowledge", e.target.value)}
            placeholder="Адрес и часы, доставка, гарантия, бонусы — то, что ИИ может называть клиенту сам"
          />
          <span className="mt-1 flex justify-between gap-3 text-xs text-ink-900/45">
            <span>
              Цены ИИ берёт из каталога. Всё, чего здесь нет, он не выдумывает и
              отправляет к администратору.
            </span>
            <span className="shrink-0 tabular-nums">
              {v.knowledge.length} / {KNOWLEDGE_MAX}
            </span>
          </span>
        </label>

        <div className="flex justify-end">
          <button
            type="submit"
            className="btn-primary"
            disabled={save.isPending}
          >
            Сохранить
          </button>
        </div>
      </form>
    </div>
  );
}

/** Целое число в небольшом диапазоне: часы, лимиты, секунды. */
function HourField({
  label,
  value,
  max,
  onChange,
}: {
  label: string;
  value: number;
  max: number;
  onChange: (n: number) => void;
}) {
  return (
    <label className="block">
      <span className="label mb-1 block">{label}</span>
      <input
        className="input"
        inputMode="numeric"
        value={String(value)}
        onChange={(e) =>
          onChange(
            Math.min(max, Number(e.target.value.replace(/\D/g, "")) || 0),
          )
        }
      />
    </label>
  );
}
