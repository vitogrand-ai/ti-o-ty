/**
 * Акт приёма-передачи изделия — печатная форма по шаблону заказчика
 * (data/Доработка 2/Шаблон_Акт_приема_передачи_обуви.docx): кто передал,
 * кто принял, таблица «№ / Наименование / Примечание» и подписи сторон.
 *
 * Используется дважды: при приёмке изделия в работу и при выдаче готового
 * заказа — направление переключается кнопкой в тулбаре.
 */
import { createPortal } from "react-dom";
import { useState } from "react";
import { date } from "../lib/format";
import { useSettings } from "../lib/queries";
import type { Deal } from "../lib/types";

interface Company {
  name?: string;
  legalName?: string;
  address?: string;
}

/** Пустых строк в таблице, чтобы дописать позиции от руки. */
const BLANK_ROWS = 6;

export function DealAct({
  deal,
  onClose,
}: {
  deal: Deal;
  onClose: () => void;
}) {
  const settings = useSettings();
  const company = (settings.data?.company ?? {}) as Company;
  // Приёмка — изделие передаёт клиент; выдача — мастерская возвращает готовое
  const [mode, setMode] = useState<"accept" | "issue">("accept");

  const master = company.legalName || company.name || "Ти-О-Ту";
  const client = deal.client?.name ?? "____________________";
  const from = mode === "accept" ? client : master;
  const to = mode === "accept" ? master : client;

  const items = deal.items ?? [];
  /**
   * Строки акта — только изделия (доработка 6, п. 4). Услуги отсюда убраны:
   * акт приёма-передачи фиксирует, какие вещи перешли из рук в руки, а не что
   * с ними будут делать — «Замена набоек» в списке принятого имущества сбивала
   * с толку и клиента, и приёмщика. Что делаем — в квитанции-договоре.
   */
  const itemNames: string[] = [];
  for (const i of items) {
    const label = [i.itemName, i.itemBrand, i.itemColor]
      .map((v) => v?.trim() ?? "")
      .filter(Boolean)
      .join(", ");
    if (label && !itemNames.includes(label)) itemNames.push(label);
  }
  // Заказ без разложенного состава — берём изделие из шапки карточки
  if (itemNames.length === 0) {
    const head = [deal.itemName, deal.itemColor, deal.itemBrand]
      .filter(Boolean)
      .join(", ");
    if (head) itemNames.push(head);
  }
  const rows = itemNames.map((name, idx) => ({
    name,
    // Примечание к заказу пишем один раз, у первой строки
    note: idx === 0 ? (deal.notes ?? "") : "",
  }));
  const blanks = Math.max(BLANK_ROWS - rows.length, 2);
  // Приёмку датируем созданием заказа, выдачу — датой готовности
  const actDate =
    mode === "accept" ? deal.createdAt : (deal.readyAt ?? deal.createdAt);

  return createPortal(
    <div className="doc-print-root fixed inset-0 z-[60] overflow-y-auto bg-ink-950/70">
      {/* Тулбар (не печатается) */}
      <div className="no-print sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 bg-ink-900 px-4 py-3 text-white">
        <p className="text-sm font-semibold">
          Акт приёма-передачи · заказ № {deal.number}
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={
              mode === "accept" ? "btn-primary" : "btn-ghost text-white/80"
            }
            onClick={() => setMode("accept")}
          >
            Приёмка
          </button>
          <button
            type="button"
            className={
              mode === "issue" ? "btn-primary" : "btn-ghost text-white/80"
            }
            onClick={() => setMode("issue")}
          >
            Выдача
          </button>
          <button
            type="button"
            className="btn-ghost text-white/80"
            onClick={onClose}
          >
            Закрыть
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={() => window.print()}
          >
            🖨 Печать / PDF
          </button>
        </div>
      </div>

      {/* Лист A4 — вёрстка та же, что у квитанции: один фирменный бланк */}
      <div className="doc-print-area act-sheet receipt mx-auto my-6 w-[210mm] max-w-[95%] bg-white px-[12mm] py-[10mm] shadow-float">
        {/* ── Шапка ── */}
        <header className="rc-head">
          <div className="rc-brand">
            <img src="/logo-mark.png" alt="" className="rc-logo" />
            <div>
              <p className="rc-co">{company.name || "Химчистка «Ти-О-Ту»"}</p>
              <p className="rc-co-sub">{master}</p>
            </div>
          </div>
          <div className="rc-no">
            <p className="rc-no-label">
              Акт приёма-передачи · {mode === "accept" ? "приёмка" : "выдача"}
            </p>
            <p className="rc-no-value">№ {deal.number}</p>
            <p className="rc-no-date">от {date(actDate)}</p>
          </div>
        </header>

        <div className="rc-parties">
          <div className="rc-party">
            <span className="rc-cap">Передаёт</span>
            <p className="rc-party-name">{from}</p>
            {mode === "accept" && (
              <p className="rc-party-line">
                Телефон: {deal.client?.phone ?? "—"}
              </p>
            )}
          </div>
          <div className="rc-party">
            <span className="rc-cap">Принимает</span>
            <p className="rc-party-name">{to}</p>
            <p className="rc-party-line">
              {mode === "accept"
                ? company.address || "г. Санкт-Петербург"
                : `Телефон: ${deal.client?.phone ?? "—"}`}
            </p>
          </div>
        </div>

        <p className="act-lead">
          {mode === "accept"
            ? "Изделия приняты в работу по заказу"
            : "Изделия возвращены заказчику по заказу"}{" "}
          № {deal.number} от {date(deal.createdAt)}. Стороны претензий к
          комплектности не имеют, кроме отражённых в замечаниях ниже.
        </p>

        <table className="rc-table act-table">
          <thead>
            <tr>
              <th className="act-n">№</th>
              <th className="rc-l">Наименование</th>
              <th className="rc-l act-note">Примечание</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={`${r.name}-${i}`}>
                <td className="act-n">{i + 1}</td>
                <td className="rc-l">{r.name}</td>
                <td className="rc-l">{r.note}</td>
              </tr>
            ))}
            {/* Пустые строки — дописать позиции от руки при приёмке */}
            {Array.from({ length: blanks }, (_, i) => (
              <tr key={`blank-${i}`} className="act-blank">
                <td className="act-n">{rows.length + i + 1}</td>
                <td />
                <td />
              </tr>
            ))}
          </tbody>
        </table>

        {/* Состояние изделия при приёмке фиксируем отдельным блоком */}
        <section className="act-state">
          <span className="rc-cap">Состояние изделия и замечания</span>
          <div className="act-line" />
          <div className="act-line" />
        </section>

        <section className="rc-sign act-sign">
          <div className="rc-sign-col">
            <p className="rc-sign-title">Передал</p>
            <div className="rc-sign-line" />
            <p className="rc-sign-cap">подпись / {from}</p>
          </div>
          <div className="rc-sign-col">
            <p className="rc-sign-title">Принял</p>
            <div className="rc-sign-line" />
            <p className="rc-sign-cap">подпись / {to}</p>
          </div>
        </section>

        <footer className="rc-foot">
          <img src="/logo-wordmark.png" alt="" className="rc-foot-logo" />
          <span>
            {company.address || "г. Санкт-Петербург, Лиговский пр. 48, лит. З"}
            {" · ti-o-ty.ru"}
          </span>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
