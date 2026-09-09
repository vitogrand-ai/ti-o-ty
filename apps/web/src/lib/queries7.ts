/**
 * Хуки TanStack Query для модулей доработки 7.
 *
 * Отдельный файл — по той же причине, что и `types7.ts`: доработка не
 * согласована, её фронтовая часть должна убираться целиком.
 *
 * Ключевая особенность: почти каждый запрос включён условием `enabled`, а
 * `useFeatures()` отдаёт состояние модулей. Пока модуль выключен, экран не
 * ходит в API: сервер всё равно ответил бы 404, и лишний запрос только
 * рисовал бы ошибку в консоли.
 */
import type {
  BranchInput,
  ComplaintInput,
  ComplaintUpdateInput,
  DeliveryInput,
  FeatureFlags,
  FeatureKey,
  FiscalSettings,
  MaterialInput,
  MaterialNormInput,
  NotifySettings,
  PayrollEntryInput,
  PayrollRuleInput,
  StockMoveInput,
} from "@crmbase/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { invalidateDealData } from "./queries";
import type {
  AccrueResult,
  BranchRow,
  ComplaintList,
  ComplaintRow,
  ComplaintStats,
  CourierRow,
  DealUnits,
  DeliveryRow,
  DeliverySummary,
  ExchangePreview,
  FiscalList,
  FiscalReceiptRow,
  FiscalStatus,
  MaterialCard,
  MaterialNormRow,
  MaterialRow,
  NotifyLogRow,
  NotifyStats,
  PayrollEntryRow,
  PayrollRuleRow,
  PayrollSummary,
  ScanHit,
  StockMoveRow,
  StockSummary,
} from "./types7";

/**
 * Период отчётности — как в остальных хуках проекта.
 *
 * Именно `type`, а не `interface`: только псевдоним типа получает неявную
 * индексную сигнатуру, без которой период нельзя передать в сборщик
 * query-строки ниже.
 */
type Period = { from?: string; to?: string };

function qs(params: Record<string, string | number | boolean | undefined>) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "" && v !== false) sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

// ───────────────────── Флаги модулей ─────────────────────

/**
 * Состояние модулей. Кешируется надолго: флаги меняются вручную и редко, а
 * от них зависит отрисовка меню — дёргать их на каждом переходе незачем.
 */
export const useFeatures = () =>
  useQuery({
    queryKey: ["features"],
    queryFn: () => api.get<FeatureFlags>("/features"),
    staleTime: 5 * 60_000,
  });

/** Короткая проверка одного модуля. Пока флаги не загружены — считаем выключенным. */
export function useFeature(key: FeatureKey): boolean {
  const { data } = useFeatures();
  return data?.[key] ?? false;
}

export function useSaveFeatures() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<FeatureFlags>) =>
      api.put<FeatureFlags>("/features", patch),
    onSuccess: (data) => {
      qc.setQueryData(["features"], data);
      // Меню и экраны строятся на флагах — сбрасываем всё, что от них зависит
      qc.invalidateQueries({ queryKey: ["summary"] });
    },
  });
}

export function useResetFeatures() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<FeatureFlags>("/features/reset", {}),
    onSuccess: (data) => qc.setQueryData(["features"], data),
  });
}

// ───────────────────── 1. Автоуведомления ─────────────────────

export const useNotifySettings = (enabled = true) =>
  useQuery({
    queryKey: ["notify", "settings"],
    queryFn: () => api.get<NotifySettings>("/notify/settings"),
    enabled,
  });

export function useSaveNotifySettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: NotifySettings) =>
      api.put<NotifySettings>("/notify/settings", v),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notify"] }),
  });
}

export const useNotifyLog = (
  filters: { dealId?: string; event?: string; status?: string } = {},
  enabled = true,
) =>
  useQuery({
    queryKey: ["notify", "log", filters],
    queryFn: () => api.get<NotifyLogRow[]>(`/notify${qs(filters)}`),
    enabled,
  });

export const useNotifyStats = (enabled = true) =>
  useQuery({
    queryKey: ["notify", "stats"],
    queryFn: () => api.get<NotifyStats>("/notify/stats"),
    enabled,
  });

export function useSendNotify() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { dealId: string; event: string }) =>
      api.post<{ status: string }>(`/notify/deals/${v.dealId}/send`, {
        event: v.event,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notify"] }),
  });
}

// ───────────────────── 3. Онлайн-касса ─────────────────────

export const useFiscalStatus = (enabled = true) =>
  useQuery({
    queryKey: ["fiscal", "status"],
    queryFn: () => api.get<FiscalStatus>("/fiscal/status"),
    enabled,
  });

export const useFiscalSettings = (enabled = true) =>
  useQuery({
    queryKey: ["fiscal", "settings"],
    queryFn: () => api.get<FiscalSettings>("/fiscal/settings"),
    enabled,
  });

export function useSaveFiscalSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: FiscalSettings) =>
      api.put<FiscalSettings>("/fiscal/settings", v),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["fiscal"] }),
  });
}

export const useFiscalReceipts = (
  filters: Period & { status?: string; dealId?: string } = {},
  enabled = true,
) =>
  useQuery({
    queryKey: ["fiscal", "list", filters],
    queryFn: () => api.get<FiscalList>(`/fiscal${qs(filters)}`),
    enabled,
  });

export function useCreateReceipt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { dealId: string; paymentId?: string; kind?: string }) =>
      api.post<FiscalReceiptRow>(`/fiscal/deals/${v.dealId}/receipt`, {
        ...(v.paymentId ? { paymentId: v.paymentId } : {}),
        ...(v.kind ? { kind: v.kind } : {}),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["fiscal"] }),
  });
}

export function useRetryReceipt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.post<FiscalReceiptRow>(`/fiscal/${id}/retry`, {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["fiscal"] }),
  });
}

export function useRefreshReceipt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.post<FiscalReceiptRow>(`/fiscal/${id}/refresh`, {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["fiscal"] }),
  });
}

// ───────────────────── 4. Штрих-коды ─────────────────────

export const useDealUnits = (dealId?: string, enabled = true) =>
  useQuery({
    queryKey: ["units", dealId],
    queryFn: () => api.get<DealUnits>(`/units/deals/${dealId}`),
    enabled: !!dealId && enabled,
  });

/**
 * Поиск по отсканированному коду. Ручной запуск, а не по вводу: сканер
 * «печатает» код посимвольно, и запрос на каждый символ бил бы по серверу.
 */
export function useScanBarcode() {
  return useMutation({
    mutationFn: (code: string) =>
      api.get<ScanHit>(`/units/scan/${encodeURIComponent(code)}`),
  });
}

// ───────────────────── 5. Склад ─────────────────────

export const useMaterials = (
  filters: { q?: string; low?: boolean; active?: string } = {},
  enabled = true,
) =>
  useQuery({
    queryKey: ["materials", filters],
    queryFn: () =>
      api.get<MaterialRow[]>(
        `/materials${qs({ ...filters, low: filters.low ? "1" : undefined })}`,
      ),
    enabled,
  });

export const useMaterial = (id?: string) =>
  useQuery({
    queryKey: ["materials", "card", id],
    queryFn: () => api.get<MaterialCard>(`/materials/${id}`),
    enabled: !!id,
  });

export function useSaveMaterial() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id?: string; data: MaterialInput }) =>
      v.id
        ? api.put<MaterialRow>(`/materials/${v.id}`, v.data)
        : api.post<MaterialRow>("/materials", v.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["materials"] }),
  });
}

export function useDeleteMaterial() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del(`/materials/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["materials"] }),
  });
}

export const useStockMoves = (
  filters: Period & {
    materialId?: string;
    dealId?: string;
    type?: string;
  } = {},
  enabled = true,
) =>
  useQuery({
    queryKey: ["materials", "moves", filters],
    queryFn: () => api.get<StockMoveRow[]>(`/materials/moves${qs(filters)}`),
    enabled,
  });

export function useAddStockMove() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: StockMoveInput) =>
      api.post<StockMoveRow>("/materials/moves", v),
    // Движение меняет и остаток, и сводку, и карточку — сбрасываем всё дерево
    onSuccess: () => qc.invalidateQueries({ queryKey: ["materials"] }),
  });
}

export const useStockSummary = (p: Period = {}, enabled = true) =>
  useQuery({
    queryKey: ["materials", "summary", p],
    queryFn: () => api.get<StockSummary>(`/materials/summary${qs(p)}`),
    enabled,
  });

export const useMaterialNorms = (enabled = true) =>
  useQuery({
    queryKey: ["materials", "norms"],
    queryFn: () => api.get<MaterialNormRow[]>("/materials/norms"),
    enabled,
  });

export function useSaveNorm() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: MaterialNormInput) =>
      api.post<MaterialNormRow>("/materials/norms", v),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["materials", "norms"] }),
  });
}

export function useDeleteNorm() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del(`/materials/norms/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["materials", "norms"] }),
  });
}

// ───────────────────── 6. Зарплата ─────────────────────

export const usePayrollRules = (enabled = true) =>
  useQuery({
    queryKey: ["payroll", "rules"],
    queryFn: () => api.get<PayrollRuleRow[]>("/payroll/rules"),
    enabled,
  });

export function useSavePayrollRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id?: string; data: PayrollRuleInput }) =>
      v.id
        ? api.put<PayrollRuleRow>(`/payroll/rules/${v.id}`, v.data)
        : api.post<PayrollRuleRow>("/payroll/rules", v.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["payroll"] }),
  });
}

export function useDeletePayrollRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del(`/payroll/rules/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["payroll"] }),
  });
}

export const usePayrollEntries = (
  filters: { period?: string; userId?: string; status?: string } = {},
  enabled = true,
) =>
  useQuery({
    queryKey: ["payroll", "entries", filters],
    queryFn: () => api.get<PayrollEntryRow[]>(`/payroll/entries${qs(filters)}`),
    enabled,
  });

export const usePayrollSummary = (period: string, enabled = true) =>
  useQuery({
    queryKey: ["payroll", "summary", period],
    queryFn: () => api.get<PayrollSummary>(`/payroll/summary${qs({ period })}`),
    enabled: !!period && enabled,
  });

export function useAddPayrollEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: PayrollEntryInput) =>
      api.post<PayrollEntryRow>("/payroll/entries", v),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["payroll"] }),
  });
}

export function usePayEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.patch<PayrollEntryRow>(`/payroll/entries/${id}/pay`, {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["payroll"] }),
  });
}

export function useCancelEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.patch<PayrollEntryRow>(`/payroll/entries/${id}/cancel`, {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["payroll"] }),
  });
}

export function useAccruePayroll() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (period: string) =>
      api.post<AccrueResult>("/payroll/accrue", { period }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["payroll"] }),
  });
}

// ───────────────────── 7. Доставка ─────────────────────

export const useDeliveries = (
  filters: {
    date?: string;
    status?: string;
    courierId?: string;
    kind?: string;
    dealId?: string;
  } = {},
  enabled = true,
) =>
  useQuery({
    queryKey: ["delivery", filters],
    queryFn: () => api.get<DeliveryRow[]>(`/delivery${qs(filters)}`),
    enabled,
  });

/** Маршрут текущего пользователя — основной экран курьера. */
export const useMyRoute = (date: string, enabled = true) =>
  useQuery({
    queryKey: ["delivery", "my", date],
    queryFn: () => api.get<DeliveryRow[]>(`/delivery/my${qs({ date })}`),
    enabled,
  });

export const useCouriers = (enabled = true) =>
  useQuery({
    queryKey: ["delivery", "couriers"],
    queryFn: () => api.get<CourierRow[]>("/delivery/couriers"),
    enabled,
  });

export const useDeliverySummary = (p: Period = {}, enabled = true) =>
  useQuery({
    queryKey: ["delivery", "summary", p],
    queryFn: () => api.get<DeliverySummary>(`/delivery/summary${qs(p)}`),
    enabled,
  });

export function useSaveDelivery() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id?: string; data: DeliveryInput }) =>
      v.id
        ? api.put<DeliveryRow>(`/delivery/${v.id}`, v.data)
        : api.post<DeliveryRow>("/delivery", v.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["delivery"] }),
  });
}

export function useDeliveryStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; status: string; failReason?: string }) =>
      api.patch<DeliveryRow>(`/delivery/${v.id}/status`, {
        status: v.status,
        ...(v.failReason ? { failReason: v.failReason } : {}),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["delivery"] });
      // Выполненный рейс меняет состояние заказа в глазах менеджера
      invalidateDealData(qc);
    },
  });
}

export function useReorderRoute() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => api.post("/delivery/reorder", { ids }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["delivery"] }),
  });
}

export function useDeleteDelivery() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del(`/delivery/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["delivery"] }),
  });
}

// ───────────────────── 8. Жалобы ─────────────────────

export const useComplaints = (
  filters: Period & {
    status?: string;
    severity?: string;
    clientId?: string;
    dealId?: string;
    q?: string;
  } = {},
  enabled = true,
) =>
  useQuery({
    queryKey: ["complaints", filters],
    queryFn: () => api.get<ComplaintList>(`/complaints${qs(filters)}`),
    enabled,
  });

export const useComplaintStats = (p: Period = {}, enabled = true) =>
  useQuery({
    queryKey: ["complaints", "stats", p],
    queryFn: () => api.get<ComplaintStats>(`/complaints/stats${qs(p)}`),
    enabled,
  });

export function useAddComplaint() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: ComplaintInput) => api.post<ComplaintRow>("/complaints", v),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["complaints"] }),
  });
}

export function useUpdateComplaint() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; data: ComplaintUpdateInput }) =>
      api.patch<ComplaintRow>(`/complaints/${v.id}`, v.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["complaints"] }),
  });
}

export function useDeleteComplaint() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del(`/complaints/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["complaints"] }),
  });
}

// ───────────────────── 10. Филиалы и обмен ─────────────────────

export const useBranches = (enabled = true) =>
  useQuery({
    queryKey: ["branches"],
    queryFn: () => api.get<BranchRow[]>("/branches"),
    enabled,
  });

export function useSaveBranch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id?: string; data: BranchInput }) =>
      v.id
        ? api.put<BranchRow>(`/branches/${v.id}`, v.data)
        : api.post<BranchRow>("/branches", v.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["branches"] }),
  });
}

export function useDeleteBranch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del(`/branches/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["branches"] }),
  });
}

export const useExchangePreview = (p: Period = {}, enabled = true) =>
  useQuery({
    queryKey: ["exchange", "preview", p],
    queryFn: () => api.get<ExchangePreview>(`/exchange/1c/preview${qs(p)}`),
    enabled,
  });

/**
 * Адрес файла выгрузки. Скачивание идёт обычной ссылкой, но с токеном в
 * заголовке его не сделать — поэтому файл забираем через `api.getBlob` и
 * отдаём браузеру объектной ссылкой (см. страницу выгрузки).
 */
export function exchangeUrl(
  kind: "deals.xml" | "deals.csv" | "payments.csv",
  p: Period = {},
): string {
  return `/exchange/1c/${kind}${qs(p)}`;
}
