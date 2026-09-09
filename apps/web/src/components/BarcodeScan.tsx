/**
 * Поиск заказа по этикетке (доработка 7, п. 4).
 *
 * Сканер штрих-кодов работает как клавиатура: «печатает» код в
 * сфокусированное поле и завершает ввод Enter. Поэтому отдельного драйвера
 * не нужно — достаточно поля, которое умеет ловить Enter и не дёргать API на
 * каждый символ. Тот же ввод работает и руками: если наклейка затёрлась,
 * приёмщик набирает номер заказа с квитанции.
 */
import { useState } from "react";
import { useScanBarcode } from "../lib/queries7";
import type { ScanHit } from "../lib/types7";

export function BarcodeScan({
  onFound,
  placeholder = "Отсканируйте этикетку или введите номер заказа",
}: {
  /** Что делать с найденным заказом — обычно открыть его карточку */
  onFound: (hit: ScanHit) => void;
  placeholder?: string;
}) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const scan = useScanBarcode();

  const submit = async () => {
    const value = code.trim();
    if (!value) return;
    setError(null);
    try {
      const hit = await scan.mutateAsync(value);
      setCode("");
      onFound(hit);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Заказ по этому коду не найден",
      );
    }
  };

  return (
    <div className="w-full sm:w-80">
      <div className="flex gap-2">
        <input
          className="input flex-1"
          aria-label="Код этикетки"
          placeholder={placeholder}
          value={code}
          // autoFocus здесь оправдан: на приёмке сканируют сразу после
          // открытия экрана, и лишний клик мышью стоит времени клиента
          // eslint-disable-next-line jsx-a11y/no-autofocus
          autoFocus
          onChange={(e) => {
            setCode(e.target.value);
            if (error) setError(null);
          }}
          onKeyDown={(e) => {
            // Сканер завершает ввод Enter — это и есть сигнал «код целиком»
            if (e.key === "Enter") {
              e.preventDefault();
              void submit();
            }
          }}
        />
        <button
          type="button"
          className="btn-outline"
          disabled={scan.isPending || code.trim().length === 0}
          onClick={() => void submit()}
        >
          Найти
        </button>
      </div>
      {error && <p className="mt-1 text-xs text-rose-600">{error}</p>}
    </div>
  );
}
