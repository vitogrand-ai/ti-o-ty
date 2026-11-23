import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { toast } from "../lib/toast";

type Feedback = {
  id: string;
  text: string;
  kind: string;
  implemented: boolean;
  createdAt: string;
  user?: { name: string };
  authorName?: string | null;
};
export function StaffFeedback({ userId }: { userId?: string }) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const [text, setText] = useState("");
  const [kind, setKind] = useState("QUESTION");
  const query = useQuery({
    queryKey: ["staff-feedback", userId],
    queryFn: () =>
      api.get<Feedback[]>(
        `/revision8/feedback${userId ? `?userId=${encodeURIComponent(userId)}` : ""}`,
      ),
  });
  const save = useMutation({
    mutationFn: () => api.post("/revision8/feedback", { userId, text, kind }),
    onSuccess: () => {
      setText("");
      void qc.invalidateQueries({ queryKey: ["staff-feedback"] });
    },
    onError: () => toast("Не удалось отправить. Повторите действие.", "error"),
  });
  const mark = useMutation({
    mutationFn: (f: Feedback) =>
      api.patch(`/revision8/feedback/${f.id}`, { implemented: !f.implemented }),
    onSuccess: () =>
      void qc.invalidateQueries({ queryKey: ["staff-feedback"] }),
    onError: () => toast("Не удалось изменить отметку", "error"),
  });
  const canMark = ["ADMIN", "DIRECTOR", "MANAGER"].includes(user?.role ?? "");
  return (
    <section className="mt-4 space-y-3 border-t border-sand-200 pt-4">
      <h3 className="font-semibold">Вопросы и предложения</h3>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        className="space-y-2"
      >
        <label className="label">
          Тип обращения
          <select
            className="input mt-1"
            value={kind}
            onChange={(e) => setKind(e.target.value)}
          >
            <option value="QUESTION">Вопрос</option>
            <option value="SUGGESTION">Предложение</option>
          </select>
        </label>
        <label className="label">
          Текст
          <textarea
            className="input mt-1"
            value={text}
            onChange={(e) => setText(e.target.value)}
            minLength={3}
            maxLength={3000}
            required
          />
        </label>
        <button
          className="btn-primary"
          disabled={save.isPending || text.trim().length < 3}
        >
          Отправить
        </button>
      </form>
      {query.isError && (
        <button
          className="btn-outline"
          type="button"
          onClick={() => void query.refetch()}
        >
          Повторить загрузку
        </button>
      )}
      {query.data?.length === 0 && (
        <p className="text-sm text-ink-900/60">Обращений пока нет.</p>
      )}
      {query.data?.map((f) => (
        <div key={f.id} className="border-b border-sand-200 py-2">
          <label className="flex items-start gap-2">
            <input
              className="mt-1"
              type="checkbox"
              checked={f.implemented}
              disabled={!canMark || mark.isPending}
              onChange={() => mark.mutate(f)}
            />
            <span>
              <span className="text-xs text-ink-900/60">
                {f.authorName ?? f.user?.name ?? "Сотрудник"} ·{" "}
                {f.kind === "QUESTION" ? "Вопрос" : "Предложение"} ·{" "}
                {f.implemented ? "Реализовано" : "На рассмотрении"}
              </span>
              <span className="block whitespace-pre-wrap text-sm">
                {f.text}
              </span>
            </span>
          </label>
        </div>
      ))}
    </section>
  );
}
