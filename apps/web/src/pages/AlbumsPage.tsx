import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { PageHeader } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { toast } from "../lib/toast";

type Photo = {
  id: string;
  name: string;
  tags: string[];
  pairKey: string | null;
  kind: string | null;
  createdAt: string;
};
type Album = {
  id: string;
  title: string;
  publicToken: string | null;
  photos: Photo[];
};
const report = (e: unknown) =>
  toast(
    e instanceof ApiError
      ? e.message
      : "Не удалось сохранить. Повторите действие.",
    "error",
  );

function AlbumPhoto({
  photo,
  onChange,
  onDelete,
}: {
  photo: Photo;
  onChange: (photo: Photo) => void;
  onDelete: () => void;
}) {
  const [url, setUrl] = useState("");
  const [tags, setTags] = useState(photo.tags.join(" "));
  const [pair, setPair] = useState(photo.pairKey ?? "");
  useEffect(() => {
    let live = true;
    let current = "";
    void api
      .getBlob("/revision8/albums/photos/" + photo.id)
      .then((b) => {
        current = URL.createObjectURL(b);
        if (live) setUrl(current);
        else URL.revokeObjectURL(current);
      })
      .catch(report);
    return () => {
      live = false;
      if (current) URL.revokeObjectURL(current);
    };
  }, [photo.id]);
  return (
    <figure className="min-w-0 border-b border-sand-200 pb-4">
      {url && (
        <a href={url} target="_blank" rel="noreferrer">
          <img
            src={url}
            alt={photo.name}
            className="h-52 w-full rounded-lg bg-sand-50 object-contain"
          />
        </a>
      )}
      <figcaption className="mt-2 space-y-2">
        <p className="truncate text-sm font-medium">
          {photo.kind === "BEFORE"
            ? "До"
            : photo.kind === "AFTER"
              ? "После"
              : "Фото"}{" "}
          · {photo.name}
        </p>
        <label className="label">
          Группа изделия
          <input
            className="input mt-1"
            value={pair}
            onChange={(e) => setPair(e.target.value)}
            maxLength={200}
          />
        </label>
        <label className="label">
          Теги
          <input
            className="input mt-1"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder="#угги #реставрация"
          />
        </label>
        <div className="flex gap-2">
          <button
            type="button"
            className="btn-outline"
            onClick={() =>
              onChange({
                ...photo,
                pairKey: pair.trim() || null,
                tags: tags.split(/[\s,#]+/).filter(Boolean),
              })
            }
          >
            Сохранить теги
          </button>
          <button
            type="button"
            className="btn-ghost text-rose-700"
            onClick={onDelete}
          >
            Удалить
          </button>
        </div>
      </figcaption>
    </figure>
  );
}

export function AlbumsPage() {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["albums"],
    queryFn: () => api.get<Album[]>("/revision8/albums"),
  });
  const [view, setView] = useState<"gallery" | "albums" | "tags" | "add">(
    "gallery",
  );
  const [selected, setSelected] = useState("");
  const [title, setTitle] = useState("");
  const [tag, setTag] = useState("");
  const [sort, setSort] = useState("group");
  const [pairKey, setPairKey] = useState("");
  const [tags, setTags] = useState("");
  const [busy, setBusy] = useState(false);
  const album = query.data?.find((a) => a.id === selected) ?? query.data?.[0];
  const refresh = () => qc.invalidateQueries({ queryKey: ["albums"] });
  const create = useMutation({
    mutationFn: () => api.post<Album>("/revision8/albums", { title }),
    onSuccess: (a) => {
      setTitle("");
      setSelected(a.id);
      setView("add");
      void refresh();
    },
    onError: report,
  });
  const update = useMutation({
    mutationFn: (p: Photo) =>
      api.patch("/revision8/albums/photos/" + p.id, {
        tags: p.tags,
        pairKey: p.pairKey,
        kind: p.kind,
      }),
    onSuccess: () => void refresh(),
    onError: report,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.del("/revision8/albums/photos/" + id),
    onSuccess: () => void refresh(),
    onError: report,
  });
  async function share() {
    if (!album) return;
    try {
      const token =
        album.publicToken ??
        (
          await api.post<{ publicToken: string }>(
            "/revision8/albums/" + album.id + "/share",
            {},
          )
        ).publicToken;
      await refresh();
      await navigator.clipboard.writeText(
        location.origin + "/api/revision8/share/" + token,
      );
      toast("Ссылка на альбом скопирована");
    } catch (e) {
      report(e);
    }
  }
  async function upload(files: FileList | null, kind: string) {
    if (!album || !files) return;
    setBusy(true);
    try {
      for (const file of Array.from(files)) {
        const fd = new FormData();
        fd.append("file", file);
        fd.append("kind", kind);
        fd.append("pairKey", pairKey.trim());
        fd.append("tags", tags);
        await api.upload("/revision8/albums/" + album.id + "/photos", fd);
      }
      await refresh();
      toast("Фотографии добавлены");
    } catch (e) {
      await refresh();
      report(e);
    } finally {
      setBusy(false);
    }
  }
  const photos = (
    view === "gallery" || view === "tags"
      ? (query.data ?? []).flatMap((a) => a.photos)
      : (album?.photos ?? [])
  )
    .filter(
      (p) =>
        !tag ||
        p.tags.some((t) =>
          t.toLowerCase().includes(tag.replace(/^#/, "").toLowerCase()),
        ),
    )
    .sort((a, b) =>
      sort === "date"
        ? b.createdAt.localeCompare(a.createdAt)
        : ((a.pairKey ?? "") + (a.kind === "BEFORE" ? "0" : "1")).localeCompare(
            (b.pairKey ?? "") + (b.kind === "BEFORE" ? "0" : "1"),
            "ru",
          ),
    );
  return (
    <div>
      <PageHeader
        title="Альбомы"
        subtitle="Фотографии по изделиям, пары «До/После» и ссылки для клиентов"
      />
      <nav aria-label="Разделы галереи" className="mb-4 flex flex-wrap gap-2">
        {(
          [
            ["gallery", "Галерея"],
            ["add", "Добавить"],
            ["albums", "Альбомы"],
            ["tags", "Теги"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={view === key ? "btn-primary" : "btn-outline"}
            onClick={() => setView(key)}
          >
            {label}
          </button>
        ))}
      </nav>
      {view === "tags" && (
        <div className="mb-4 flex flex-wrap gap-2">
          {[
            ...new Set(
              (query.data ?? []).flatMap((a) =>
                a.photos.flatMap((p) => p.tags),
              ),
            ),
          ]
            .sort()
            .map((t) => (
              <button
                key={t}
                className={tag === t ? "btn-primary" : "btn-outline"}
                onClick={() => setTag(tag === t ? "" : t)}
              >
                #{t}
              </button>
            ))}
        </div>
      )}
      <form
        className={
          view === "add" || view === "albums"
            ? "mb-4 flex flex-wrap gap-2"
            : "hidden"
        }
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <input
          className="input max-w-md"
          aria-label="Название нового альбома"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={200}
          placeholder="Название альбома"
          required
        />
        <button
          className="btn-primary"
          disabled={create.isPending || !title.trim()}
        >
          Создать альбом
        </button>
      </form>
      {query.isError && (
        <button
          type="button"
          className="btn-outline"
          onClick={() => void query.refetch()}
        >
          Повторить загрузку
        </button>
      )}
      {query.isLoading && <p>Загружаем альбомы…</p>}
      {query.data?.length === 0 && (
        <p className="card p-5">
          Создайте первый альбом и добавьте фотографии.
        </p>
      )}
      {album && (
        <div className="card p-5">
          <div
            className={
              view === "add" || view === "albums"
                ? "flex flex-wrap gap-3"
                : "hidden"
            }
          >
            <label className="label">
              Альбом
              <select
                className="input mt-1"
                value={album.id}
                onChange={(e) => setSelected(e.target.value)}
              >
                {query.data?.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="btn-outline self-end"
              onClick={() => void share()}
            >
              Скопировать ссылку
            </button>
            {album.publicToken && (
              <button
                type="button"
                className="btn-ghost self-end"
                onClick={() =>
                  void api
                    .del("/revision8/albums/" + album.id + "/share")
                    .then(refresh)
                    .catch(report)
                }
              >
                Отозвать ссылку
              </button>
            )}
          </div>
          <div
            className={
              view === "add" ? "my-5 border-y border-sand-200 py-4" : "hidden"
            }
          >
            <p className="mb-3 text-sm text-ink-900/70">
              Для пары «До/После» укажите одну группу изделия при обеих
              загрузках.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="label">
                Группа изделия
                <input
                  className="input mt-1"
                  value={pairKey}
                  onChange={(e) => setPairKey(e.target.value)}
                  placeholder="Например: белые Nike, пара 1"
                  maxLength={200}
                />
              </label>
              <label className="label">
                Теги новых фото
                <input
                  className="input mt-1"
                  value={tags}
                  onChange={(e) => setTags(e.target.value)}
                  placeholder="#угги #реставрация"
                />
              </label>
            </div>
            <div className="mt-3 flex flex-wrap gap-4">
              {(
                [
                  ["BEFORE", "Добавить «До»"],
                  ["AFTER", "Добавить «После»"],
                ] as const
              ).map(([kind, label]) => (
                <label key={kind} className="label">
                  {label}
                  <input
                    className="input mt-1"
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    multiple
                    disabled={busy}
                    onChange={(e) => {
                      void upload(e.target.files, kind);
                      e.target.value = "";
                    }}
                  />
                </label>
              ))}
            </div>
            {busy && <p role="status">Сохраняем оригиналы…</p>}
          </div>
          <div className="mb-4 flex flex-wrap gap-3">
            <label className="label">
              Найти по тегу
              <input
                className="input mt-1"
                value={tag}
                onChange={(e) => setTag(e.target.value)}
                placeholder="#угги"
              />
            </label>
            <label className="label">
              Порядок
              <select
                className="input mt-1"
                value={sort}
                onChange={(e) => setSort(e.target.value)}
              >
                <option value="group">Изделие: до и после рядом</option>
                <option value="date">Сначала новые</option>
              </select>
            </label>
          </div>
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {photos.map((p) => (
              <div key={p.id}>
                <p className="mb-2 font-semibold">
                  {p.pairKey || "Без группы"}
                </p>
                <AlbumPhoto
                  photo={p}
                  onChange={(p) => update.mutate(p)}
                  onDelete={() => {
                    if (window.confirm("Удалить фотографию из альбома?"))
                      remove.mutate(p.id);
                  }}
                />
              </div>
            ))}
          </div>
          {photos.length === 0 && (
            <p className="text-sm text-ink-900/60">
              Фотографий по выбранному фильтру нет.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
