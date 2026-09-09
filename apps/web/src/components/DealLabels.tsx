/**
 * Лист этикеток изделий заказа (доработка 7, п. 4).
 *
 * Зачем: в цехе одновременно лежат десятки пар, и перепутанная вещь — самая
 * дорогая ошибка сервиса. Наклейка привязывает конкретную пару к заказу, а
 * сканер на приёмке и выдаче отвечает «чьё это» за секунду.
 *
 * Штрих-код рисуем сами инлайновым SVG: внешние библиотеки для этого тянуть
 * незачем, а картинка с чужого CDN на печати просто не появилась бы. Само
 * кодирование Code 128 живёт в `@crmbase/shared` и покрыто юнит-тестом —
 * ошибка в контрольной сумме дала бы код, который не читается сканером, и
 * заметить это глазами невозможно.
 *
 * Печать — window.print(), стили листа общие с квитанцией (.doc-print-area).
 */
import { code128Widths } from "@crmbase/shared";
import { createPortal } from "react-dom";
import { date } from "../lib/format";
import { useDealUnits } from "../lib/queries7";
import type { DealUnitRow } from "../lib/types7";
import { ErrorState, Loading } from "./ui";

/** Высота полос и модуль в миллиметрах — под наклейку 58×40 мм. */
const BAR_HEIGHT_MM = 12;
const MODULE_MM = 0.33;

/**
 * Штрих-код как SVG. Ширины чередуются полоса-пробел начиная с полосы,
 * поэтому рисуем только чётные элементы, сдвигая курсор на каждой ширине.
 */
function Barcode({ value }: { value: string }) {
  let widths: number[];
  try {
    widths = code128Widths(value);
  } catch {
    // Нечитаемый код лучше показать текстом, чем нарисовать неверные полосы:
    // сканер всё равно не прочтёт, а приёмщик наберёт номер руками.
    return <p className="lbl-code">{value}</p>;
  }

  const totalModules = widths.reduce((a, b) => a + b, 0);
  const bars: { x: number; w: number }[] = [];
  let cursor = 0;
  widths.forEach((w, i) => {
    if (i % 2 === 0) bars.push({ x: cursor, w });
    cursor += w;
  });

  return (
    <svg
      className="lbl-bars"
      viewBox={`0 0 ${totalModules} 10`}
      preserveAspectRatio="none"
      width={`${totalModules * MODULE_MM}mm`}
      height={`${BAR_HEIGHT_MM}mm`}
      role="img"
      aria-label={`Штрих-код ${value}`}
    >
      <title>{value}</title>
      {bars.map((b) => (
        <rect
          key={`${b.x}-${b.w}`}
          x={b.x}
          y={0}
          width={b.w}
          height={10}
          fill="#000"
        />
      ))}
    </svg>
  );
}

function Label({
  unit,
  dealNumber,
  clientName,
  readyAt,
}: {
  unit: DealUnitRow;
  dealNumber: number;
  clientName: string;
  readyAt: string | null;
}) {
  return (
    <div className="lbl">
      <div className="lbl-top">
        <span className="lbl-num">№ {dealNumber}</span>
        <span className="lbl-pos">{unit.position + 1}</span>
      </div>
      <p className="lbl-item">{unit.label || "Изделие"}</p>
      <p className="lbl-client">{clientName}</p>
      <Barcode value={unit.barcode} />
      <div className="lbl-bottom">
        <span className="lbl-code">{unit.barcode}</span>
        {readyAt && <span className="lbl-date">к {date(readyAt)}</span>}
      </div>
    </div>
  );
}

export function DealLabels({
  dealId,
  onClose,
}: {
  dealId: string;
  onClose: () => void;
}) {
  const { data, isLoading, isError, refetch } = useDealUnits(dealId);

  return createPortal(
    <div className="doc-print-root fixed inset-0 z-[60] overflow-y-auto bg-ink-950/70">
      <div className="no-print sticky top-0 z-10 flex items-center justify-between gap-3 bg-ink-900 px-4 py-3 text-white">
        <p className="text-sm font-semibold">
          Этикетки изделий
          {data ? ` · заказ № ${data.deal.number}` : ""}
        </p>
        <div className="flex gap-2">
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
            disabled={!data || data.units.length === 0}
            onClick={() => window.print()}
          >
            🖨 Печать
          </button>
        </div>
      </div>

      <div className="doc-print-area labels mx-auto my-6 w-[210mm] max-w-[95%] bg-white px-[10mm] py-[10mm] shadow-float">
        {isLoading && <Loading label="Готовим этикетки…" />}
        {isError && (
          <ErrorState
            title="Не удалось получить изделия"
            onRetry={() => void refetch()}
          />
        )}
        {data && data.units.length === 0 && (
          <p className="py-10 text-center text-ink-900/50">
            В заказе нет изделий. Добавьте позиции или заполните «Светофор» —
            этикетки собираются из них.
          </p>
        )}
        {data && data.units.length > 0 && (
          <div className="lbl-grid">
            {data.units.map((u) => (
              <Label
                key={u.id}
                unit={u}
                dealNumber={data.deal.number}
                clientName={data.deal.client.name}
                readyAt={data.deal.readyAt}
              />
            ))}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
