import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { StaffFeedback } from "../components/StaffFeedback";
import { PageHeader } from "../components/ui";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { toast } from "../lib/toast";

export function HelpPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const files = useQuery({
    queryKey: ["resources"],
    queryFn: () => api.get<{ name: string }[]>("/revision8/resources"),
  });
  const upload = useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData();
      fd.append("file", file);
      return api.upload("/revision8/resources", fd);
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["resources"] }),
    onError: () => toast("Не удалось добавить материал", "error"),
  });
  async function download(name: string) {
    try {
      const blob = await api.getBlob(
        `/revision8/resources/${encodeURIComponent(name)}`,
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      toast("Не удалось скачать материал", "error");
    }
  }
  return (
    <div>
      <PageHeader
        title="Справка"
        subtitle="Информационные материалы и обращения сотрудников"
      />
      <div className="card p-5">
        <label className="label">
          Найти материал
          <input
            className="input mt-1"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Чек-лист красоты, карта дня, карта звонка"
          />
        </label>
        {files.isError && (
          <button
            type="button"
            className="btn-outline"
            onClick={() => void files.refetch()}
          >
            Повторить загрузку материалов
          </button>
        )}
        <ul className="my-4 divide-y divide-sand-200">
          {files.data
            ?.filter((f) => f.name.toLowerCase().includes(search.toLowerCase()))
            .map((f) => (
              <li
                key={f.name}
                className="flex flex-wrap items-center justify-between gap-2 py-3"
              >
                <span>{f.name}</span>
                <button
                  type="button"
                  className="btn-outline"
                  onClick={() => void download(f.name)}
                >
                  Скачать
                </button>
              </li>
            ))}
        </ul>
        {files.data?.length === 0 && (
          <p className="text-sm text-ink-900/60">Материалы ещё не добавлены.</p>
        )}
        {["ADMIN", "DIRECTOR", "MANAGER"].includes(user?.role ?? "") && (
          <label className="label">
            Добавить материал
            <input
              className="input mt-1"
              type="file"
              disabled={upload.isPending}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) upload.mutate(file);
                e.target.value = "";
              }}
            />
          </label>
        )}
        <StaffFeedback />
      </div>
    </div>
  );
}
