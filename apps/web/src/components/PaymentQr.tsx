import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useSettings } from "../lib/queries";
import { api } from "../lib/api";
import { toast } from "../lib/toast";
import { QrCode } from "./QrCode";

export function PaymentQr({
  dealId,
  value,
}: {
  dealId: string;
  value?: string | null;
}) {
  const settings = useSettings();
  const qc = useQueryClient();
  const [draft, setDraft] = useState(value ?? "");
  useEffect(() => setDraft(value ?? ""), [dealId, value]);
  const save = useMutation({
    mutationFn: () =>
      api.patch("/deals/" + dealId + "/payment-qr", { value: draft }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["deal", dealId] });
      toast("QR-код сохранён");
    },
    onError: () =>
      toast("Не удалось сохранить QR-код. Повторите действие.", "error"),
  });
  const raw =
    value?.trim() ||
    (
      settings.data?.company as { paymentQrPayload?: string } | undefined
    )?.paymentQrPayload?.trim();
  return (
    <div className="my-3">
      <label className="label">
        QR-код оплаты
        <input
          className="input mt-1"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={2000}
          placeholder="Ссылка или данные QR-кода — можно заполнить позже"
        />
      </label>
      <button
        type="button"
        className="btn-outline mt-2 text-xs"
        disabled={save.isPending || draft === (value ?? "")}
        onClick={() => save.mutate()}
      >
        {save.isPending ? "Сохраняем…" : "Сохранить QR-код"}
      </button>
      {raw && <QrCode value={raw} label="Оплата по QR-коду" />}
    </div>
  );
}
