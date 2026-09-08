import { ROLE_LABELS } from "@crmbase/shared";
import { EmptyState, Loading, PageHeader } from "../components/ui";
import { dateTime } from "../lib/format";
import { useAudit } from "../lib/queries";

export function AuditPage() {
  const audit = useAudit();

  return (
    <div>
      <PageHeader
        title="Журнал действий"
        subtitle="Кто, когда и что изменил (последние 200 записей)"
      />

      {audit.isLoading ? (
        <Loading />
      ) : (audit.data ?? []).length === 0 ? (
        <EmptyState title="Журнал пуст" />
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-sand-200 text-left text-xs uppercase tracking-wide text-ink-900/40">
                <th className="px-4 py-3">Когда</th>
                <th className="px-4 py-3">Сотрудник</th>
                <th className="px-4 py-3">Действие</th>
                <th className="px-4 py-3">Объект</th>
                <th className="px-4 py-3">Путь</th>
              </tr>
            </thead>
            <tbody>
              {(audit.data ?? []).map((r) => (
                <tr
                  key={r.id}
                  className="border-b border-sand-100 last:border-0 hover:bg-sand-50"
                >
                  <td className="whitespace-nowrap px-4 py-2.5 text-ink-900/60">
                    {dateTime(r.createdAt)}
                  </td>
                  <td className="px-4 py-2.5">
                    {r.userName}
                    {r.userRole && (
                      <span className="ml-1.5 text-xs text-ink-900/40">
                        {ROLE_LABELS[r.userRole]}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2.5">{r.action}</td>
                  <td className="px-4 py-2.5">{r.entity}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-ink-900/45">
                    {r.method} {r.path}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
