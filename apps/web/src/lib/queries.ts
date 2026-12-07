/**
 * Все обращения к API — через кастомные хуки TanStack Query.
 * Ключи кешей согласованы: invalidateDealData() сбрасывает всё, что зависит
 * от сделок (списки, аналитику, клиентов), чтобы наборы не расходились.
 */
import {
  type QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  ClientInput,
  DealInput,
  ExpenseInput,
  LeadSourceInput,
  LoyaltySettings,
  PartnerInput,
  PaymentInput,
  PipelineInput,
  ProductInput,
  StageInput,
  TaskInput,
  UserCreateInput,
  UserUpdateInput,
} from "@crmbase/shared";
import { api } from "./api";
import type {
  AuditRow,
  Category,
  ChannelInfo,
  Client,
  Conversation,
  Deal,
  DealPublicLink,
  DialogQualityStats,
  DormantClients,
  Expense,
  ExpenseCategoryReport,
  FinancePayment,
  FinanceSummary,
  Interaction,
  LoyaltyAccount,
  LoyaltyInfo,
  MarketingStats,
  NotificationsData,
  Partner,
  Pipeline,
  Product,
  ResponseTimeStats,
  ReviewRequest,
  SearchResults,
  Source,
  SourcePerformanceReport,
  Summary,
  Task,
  UserRow,
  WorkshopDeal,
  WorkshopItem,
} from "./types";

/** Инвалидация всего, что зависит от сделок */
export function invalidateDealData(qc: QueryClient) {
  for (const key of [
    "deals",
    "deal",
    "analytics",
    "clients",
    "client",
    "tasks",
    "notifications",
  ]) {
    qc.invalidateQueries({ queryKey: [key] });
  }
}

// ─────────────── Воронки ───────────────

export const usePipelines = () =>
  useQuery({
    queryKey: ["pipelines"],
    queryFn: () => api.get<Pipeline[]>("/pipelines"),
  });

export function usePipelineMutations() {
  const qc = useQueryClient();
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["pipelines"] });
    invalidateDealData(qc);
  };
  const create = useMutation({
    mutationFn: (data: PipelineInput) => api.post<Pipeline>("/pipelines", data),
    onSuccess: invalidate,
  });
  const rename = useMutation({
    mutationFn: (v: { id: string; data: PipelineInput }) =>
      api.put<Pipeline>(`/pipelines/${v.id}`, v.data),
    onSuccess: invalidate,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/pipelines/${id}`),
    onSuccess: invalidate,
  });
  const setDefault = useMutation({
    mutationFn: (id: string) => api.post(`/pipelines/${id}/default`, {}),
    onSuccess: invalidate,
  });
  const addStage = useMutation({
    mutationFn: (v: { pipelineId: string; data: StageInput }) =>
      api.post(`/pipelines/${v.pipelineId}/stages`, v.data),
    onSuccess: invalidate,
  });
  const updateStage = useMutation({
    mutationFn: (v: { stageId: string; data: StageInput }) =>
      api.put(`/pipelines/stages/${v.stageId}`, v.data),
    onSuccess: invalidate,
  });
  const removeStage = useMutation({
    mutationFn: (stageId: string) => api.del(`/pipelines/stages/${stageId}`),
    onSuccess: invalidate,
  });
  const reorderStages = useMutation({
    mutationFn: (v: { pipelineId: string; ids: string[] }) =>
      api.post(`/pipelines/${v.pipelineId}/stages/reorder`, { ids: v.ids }),
    onSuccess: invalidate,
  });
  return {
    create,
    rename,
    remove,
    setDefault,
    addStage,
    updateStage,
    removeStage,
    reorderStages,
  };
}

// ─────────────── Сделки ───────────────

export interface DealFilters {
  pipelineId?: string;
  stageId?: string;
  clientId?: string;
  ownerId?: string;
  search?: string;
  limit?: number;
  offset?: number;
}

const qs = (params: Record<string, string | number | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "") p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
};

export const useDeals = (filters: DealFilters = {}) =>
  useQuery({
    queryKey: ["deals", filters],
    queryFn: () =>
      api.get<{ data: Deal[]; total: number; totalSum: number }>(
        `/deals${qs({ ...filters })}`,
      ),
    placeholderData: (prev) => prev,
  });

export const useDeal = (id?: string) =>
  useQuery({
    queryKey: ["deal", id],
    queryFn: () => api.get<Deal>(`/deals/${id}`),
    enabled: !!id,
  });

export function useSaveDeal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id?: string; data: DealInput }) =>
      v.id
        ? api.put<Deal>(`/deals/${v.id}`, v.data)
        : api.post<Deal>("/deals", v.data),
    onSuccess: () => invalidateDealData(qc),
  });
}

export function useMoveDealStage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; stageId: string; lostReason?: string }) =>
      api.patch<Deal>(`/deals/${v.id}/stage`, {
        stageId: v.stageId,
        lostReason: v.lostReason ?? "",
      }),
    // Оптимистично переносим карточку в новую колонку, не дожидаясь сервера.
    //
    // Префикс ["deals"] делят не только списки сделок, но и подсказки полей
    // изделия (["deals","suggest",…]) — там в кэше лежит массив строк. Правка
    // без проверки формы падала прямо в onMutate, и запрос на сервер даже не
    // уходил: карточка «не перетаскивалась» с общей ошибкой.
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: ["deals"] });
      qc.setQueriesData<{ data: Deal[]; total: number; totalSum: number }>(
        { queryKey: ["deals"] },
        (prev) =>
          prev && Array.isArray(prev.data)
            ? {
                ...prev,
                data: prev.data.map((d) =>
                  d.id === v.id ? { ...d, stageId: v.stageId } : d,
                ),
              }
            : prev,
      );
    },
    onSettled: () => invalidateDealData(qc),
  });
}

export function useDeleteDeal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del(`/deals/${id}`),
    onSuccess: () => invalidateDealData(qc),
  });
}

/** Массовая смена этапа выбранных сделок */
export function useBulkStage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { ids: string[]; stageId: string }) =>
      api.post("/deals/bulk-stage", v),
    onSuccess: () => invalidateDealData(qc),
  });
}

/**
 * Подсказки для полей изделия из истории заказов (что уже вводили).
 * Дополняют статические справочники: сначала показываем то, что реально носят
 * в эту мастерскую.
 */
export const useItemSuggest = (field: "item" | "brand" | "color", q: string) =>
  useQuery({
    queryKey: ["deals", "suggest", field, q],
    queryFn: () => api.get<string[]>(`/deals/suggest${qs({ field, q })}`),
    staleTime: 5 * 60_000,
  });

// ─────────────── Вложения сделки ───────────────

export function useUploadDealAttachment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: {
      dealId: string;
      file: File;
      /** BEFORE / AFTER — фото изделия «до» или «после» */
      kind?: string;
      /** Изделие, к которому относится фото */
      itemLabel?: string;
    }) => {
      const fd = new FormData();
      fd.append("file", v.file);
      if (v.kind) fd.append("kind", v.kind);
      if (v.itemLabel) fd.append("itemLabel", v.itemLabel);
      return api.upload(`/deals/${v.dealId}/attachments`, fd);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["deal"] }),
  });
}

/** Смена меток вложения: тип фото (до/после) и привязка к изделию */
export function useUpdateDealAttachment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: {
      attId: string;
      kind?: "BEFORE" | "AFTER" | null;
      itemLabel?: string | null;
      publicVisible?: boolean;
    }) =>
      api.patch(`/deals/attachments/${v.attId}`, {
        ...(v.kind !== undefined ? { kind: v.kind } : {}),
        ...(v.itemLabel !== undefined ? { itemLabel: v.itemLabel } : {}),
        ...(v.publicVisible !== undefined
          ? { publicVisible: v.publicVisible }
          : {}),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["deal"] }),
  });
}

export function useDeleteDealAttachment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (attId: string) => api.del(`/deals/attachments/${attId}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["deal"] }),
  });
}

/**
 * Отправка фото заказа в рабочую группу Telegram. Куда слать — задано в
 * настройках компании; сервер сам читает файлы с диска.
 */
export function useSendDealPhotosToTelegram() {
  return useMutation({
    mutationFn: (v: {
      dealId: string;
      kind?: "BEFORE" | "AFTER";
      attachmentIds?: string[];
    }) =>
      api.post<{ sent: number }>(`/deals/${v.dealId}/telegram`, {
        ...(v.kind ? { kind: v.kind } : {}),
        ...(v.attachmentIds ? { attachmentIds: v.attachmentIds } : {}),
      }),
  });
}

/** Открыть вложение сделки (просмотр inline) или скачать — с авторизацией */
export async function openDealAttachment(
  attId: string,
  download = false,
  // Мастерам доступен только раздел «Цех» — там свой эндпоинт файлов
  scope: "deals" | "workshop" = "deals",
) {
  // Открываем вкладку внутри пользовательского клика: иначе браузер блокирует просмотр.
  const preview = !download ? window.open("about:blank", "_blank") : null;
  if (preview) preview.opener = null;
  let blob: Blob;
  try {
    blob = await api.getBlob(
      `/${scope}/attachments/${attId}${download ? "?download=1" : ""}`,
    );
  } catch (error) {
    preview?.close();
    throw error;
  }
  const url = URL.createObjectURL(blob);
  const safePreview =
    /^(image\/(png|jpeg|gif|webp|bmp)|video\/(mp4|webm|quicktime)|application\/pdf)$/.test(
      blob.type,
    );
  if (download || !safePreview) {
    preview?.close();
    const a = document.createElement("a");
    a.href = url;
    a.download = "";
    a.click();
  } else {
    if (preview) preview.location.href = url;
    else {
      URL.revokeObjectURL(url);
      throw new Error("Разрешите открытие вкладок для просмотра файла");
    }
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Blob вложения для миниатюры фото — грузится с авторизацией и кэшируется */
export function useAttachmentBlob(
  attId: string,
  // Мастерам открыт только раздел «Цех» — там файлы отдаёт свой эндпоинт
  scope: "deals" | "workshop" = "deals",
  enabled = true,
) {
  return useQuery({
    enabled,
    queryKey: ["attachment-blob", scope, attId],
    queryFn: () => api.getBlob(`/${scope}/attachments/${attId}`),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 10 * 60_000,
  });
}

export function useAddPayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { dealId: string; data: PaymentInput }) =>
      api.post(`/deals/${v.dealId}/payments`, v.data),
    onSuccess: () => invalidateDealData(qc),
  });
}

export function useDeletePayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { dealId: string; paymentId: string }) =>
      api.del(`/deals/${v.dealId}/payments/${v.paymentId}`),
    onSuccess: () => invalidateDealData(qc),
  });
}

// ─────────────── Клиенты ───────────────

export const useClients = (search?: string) =>
  useQuery({
    queryKey: ["clients", search ?? ""],
    queryFn: () =>
      api.get<{ data: Client[]; total: number; totalSum: number }>(
        `/clients${qs({ search })}`,
      ),
    placeholderData: (prev) => prev,
  });

export const useClient = (id?: string) =>
  useQuery({
    queryKey: ["client", id],
    queryFn: () => api.get<Client>(`/clients/${id}`),
    enabled: !!id,
  });

export function useSaveClient() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id?: string; data: ClientInput }) =>
      v.id
        ? api.put<Client>(`/clients/${v.id}`, v.data)
        : api.post<Client>("/clients", v.data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["clients"] });
      qc.invalidateQueries({ queryKey: ["client"] });
    },
  });
}

export function useDeleteClient() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del(`/clients/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["clients"] }),
  });
}

/** Объединение карточек-дублей: содержимое дубля переезжает в основную */
export function useMergeClients() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; duplicateId: string }) =>
      api.post<Client>(`/clients/${v.id}/merge`, {
        duplicateId: v.duplicateId,
      }),
    onSuccess: () => invalidateDealData(qc),
  });
}

// ─────────────── Лента взаимодействий ───────────────

export const useInteractions = (params: {
  clientId?: string;
  dealId?: string;
}) =>
  useQuery({
    queryKey: ["interactions", params],
    queryFn: () => api.get<Interaction[]>(`/interactions${qs(params)}`),
    enabled: !!(params.clientId || params.dealId),
  });

export function useAddInteraction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: {
      clientId: string;
      dealId?: string;
      type: string;
      text: string;
    }) => api.post("/interactions", data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["interactions"] }),
  });
}

// ─────────────── Каталог ───────────────

export const useProducts = (
  params: { search?: string; categoryId?: string; active?: string } = {},
) =>
  useQuery({
    queryKey: ["products", params],
    queryFn: () => api.get<Product[]>(`/products${qs(params)}`),
    placeholderData: (prev) => prev,
  });

export function useSaveProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id?: string; data: ProductInput }) =>
      v.id
        ? api.put<Product>(`/products/${v.id}`, v.data)
        : api.post<Product>("/products", v.data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["products"] });
      qc.invalidateQueries({ queryKey: ["categories"] });
    },
  });
}

export function useDeleteProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del(`/products/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["products"] });
      qc.invalidateQueries({ queryKey: ["categories"] });
    },
  });
}

// ─────────────── Категории и источники ───────────────

export const useCategories = () =>
  useQuery({
    queryKey: ["categories"],
    queryFn: () => api.get<Category[]>("/categories"),
  });

export function useSaveCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: {
      id?: string;
      data: { name: string; slug: string; description?: string };
    }) =>
      v.id
        ? api.put<Category>(`/categories/${v.id}`, v.data)
        : api.post<Category>("/categories", v.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["categories"] }),
  });
}

export function useDeleteCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del(`/categories/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["categories"] }),
  });
}

export const useSources = () =>
  useQuery({
    queryKey: ["sources"],
    queryFn: () => api.get<Source[]>("/sources"),
  });

export function useSaveSource() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id?: string; data: LeadSourceInput }) =>
      v.id
        ? api.put<Source>(`/sources/${v.id}`, v.data)
        : api.post<Source>("/sources", v.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["sources"] }),
  });
}

export function useDeleteSource() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del(`/sources/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["sources"] });
      invalidateDealData(qc);
    },
  });
}

// ─────────────── Задачи ───────────────

export const useTasks = (
  params: { done?: string; clientId?: string; dealId?: string } = {},
) =>
  useQuery({
    queryKey: ["tasks", params],
    queryFn: () => api.get<Task[]>(`/tasks${qs(params)}`),
  });

export function useSaveTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: TaskInput) => api.post<Task>("/tasks", data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["tasks"] }),
  });
}

export function useUpdateTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: {
      id: string;
      data: Partial<{ title: string; done: boolean; dueDate: string | null }>;
    }) => api.patch<Task>(`/tasks/${v.id}`, v.data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tasks"] });
      qc.invalidateQueries({ queryKey: ["notifications"] });
    },
  });
}

export function useDeleteTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del(`/tasks/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["tasks"] }),
  });
}

// ─────────────── Пользователи ───────────────

export const useUsers = () =>
  useQuery({
    queryKey: ["users"],
    queryFn: () => api.get<UserRow[]>("/users"),
  });

export function useSaveUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: {
      id?: string;
      data: UserCreateInput | UserUpdateInput;
    }) =>
      v.id
        ? api.put<UserRow>(`/users/${v.id}`, v.data)
        : api.post<UserRow>("/users", v.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["users"] }),
  });
}

export function useDeleteUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del(`/users/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["users"] }),
  });
}

// ─────────────── Журнал ───────────────

export const useAudit = (limit = 200) =>
  useQuery({
    queryKey: ["audit", limit],
    queryFn: () => api.get<AuditRow[]>(`/audit?limit=${limit}`),
  });

// ─────────────── Аналитика ───────────────

export interface Period {
  from?: string;
  to?: string;
}

export const useSummary = (p: Period = {}) =>
  useQuery({
    queryKey: ["analytics", "summary", p],
    queryFn: () => api.get<Summary>(`/analytics/summary${qs({ ...p })}`),
  });

export const useRevenueByMonth = (
  p: Period = {},
  granularity: "month" | "day" = "month",
) =>
  useQuery({
    queryKey: ["analytics", "revenue", p, granularity],
    queryFn: () =>
      api.get<{ month: string; revenue: number; count: number }[]>(
        `/analytics/revenue-by-month${qs({ ...p, granularity })}`,
      ),
  });

export const useBySource = (p: Period = {}) =>
  useQuery({
    queryKey: ["analytics", "by-source", p],
    queryFn: () =>
      api.get<
        { name: string; color: string | null; revenue: number; count: number }[]
      >(`/analytics/by-source${qs({ ...p })}`),
  });

export const useByOwner = (p: Period = {}) =>
  useQuery({
    queryKey: ["analytics", "by-owner", p],
    queryFn: () =>
      api.get<{ name: string; revenue: number; count: number }[]>(
        `/analytics/by-owner${qs({ ...p })}`,
      ),
  });

export const useFunnelStats = (pipelineId?: string, p: Period = {}) =>
  useQuery({
    queryKey: ["analytics", "funnel", pipelineId, p],
    queryFn: () =>
      api.get<
        {
          stageId: string;
          name: string;
          kind: string;
          color: string | null;
          count: number;
          amount: number;
        }[]
      >(`/analytics/funnel${qs({ pipelineId, ...p })}`),
  });

export const useTopProducts = (p: Period = {}) =>
  useQuery({
    queryKey: ["analytics", "top-products", p],
    queryFn: () =>
      api.get<
        {
          name: string;
          unit: string | null;
          revenue: number;
          quantity: number;
          deals: number;
        }[]
      >(`/analytics/top-products${qs({ ...p })}`),
  });

// ─────────────── Финансы ───────────────

export const useFinanceSummary = (p: Period = {}) =>
  useQuery({
    queryKey: ["analytics", "finance", "summary", p],
    queryFn: () => api.get<FinanceSummary>(`/finance/summary${qs({ ...p })}`),
  });

export const useFinancePayments = (p: Period = {}) =>
  useQuery({
    queryKey: ["analytics", "finance", "payments", p],
    queryFn: () =>
      api.get<FinancePayment[]>(`/finance/payments${qs({ ...p })}`),
  });

// ─────────────── Расходы и окупаемость рекламы ───────────────

export const useMarketing = (p: Period = {}) =>
  useQuery({
    queryKey: ["analytics", "marketing", p],
    queryFn: () =>
      api.get<MarketingStats>(`/analytics/marketing${qs({ ...p })}`),
  });

export const useExpenses = (p: Period = {}) =>
  useQuery({
    queryKey: ["expenses", p],
    queryFn: () => api.get<Expense[]>(`/expenses${qs({ ...p })}`),
  });

/** Крупнейшие статьи расходов за период */
export const useExpensesByCategory = (p: Period = {}) =>
  useQuery({
    queryKey: ["expenses", "by-category", p],
    queryFn: () =>
      api.get<ExpenseCategoryReport>(`/expenses/by-category${qs({ ...p })}`),
  });

export function useSaveExpense() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: ExpenseInput) => api.post<Expense>("/expenses", data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["expenses"] });
      qc.invalidateQueries({ queryKey: ["analytics"] });
    },
  });
}

export function useDeleteExpense() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del(`/expenses/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["expenses"] });
      qc.invalidateQueries({ queryKey: ["analytics"] });
    },
  });
}

// ─────────────── Продвижение ───────────────

export const usePromotionSources = (p: Period = {}) =>
  useQuery({
    queryKey: ["analytics", "promotion", "sources", p],
    queryFn: () =>
      api.get<SourcePerformanceReport>(`/promotion/sources${qs({ ...p })}`),
  });

export const usePromotionReviews = (p: Period = {}) =>
  useQuery({
    queryKey: ["analytics", "promotion", "reviews", p],
    queryFn: () =>
      api.get<ReviewRequest[]>(`/promotion/reviews${qs({ ...p })}`),
  });

export const useDormantClients = (days: number) =>
  useQuery({
    queryKey: ["analytics", "promotion", "dormant", days],
    queryFn: () => api.get<DormantClients>(`/promotion/dormant?days=${days}`),
  });

// ─────────────── Уведомления (колокольчик) ───────────────

export const useNotifications = () =>
  useQuery({
    queryKey: ["notifications"],
    queryFn: () =>
      api.get<NotificationsData>("/notifications", { silentAuth: true }),
    refetchInterval: 10_000,
  });

// ─────────────── Диалоги ───────────────

export const useInboxUnread = (enabled = true) =>
  useQuery({
    queryKey: ["inbox", "unread"],
    queryFn: () =>
      api.get<{ unread: number }>("/inbox/unread-count", { silentAuth: true }),
    refetchInterval: 60_000,
    // Мастерам цеха «Диалоги» закрыты — счётчик бы только ловил 403
    enabled,
  });

export const useConversations = (opts?: {
  channel?: string;
  /** "true" — только архив; по умолчанию архив скрыт */
  hidden?: string;
}) =>
  useQuery({
    queryKey: [
      "inbox",
      "conversations",
      opts?.channel ?? "",
      opts?.hidden ?? "",
    ],
    queryFn: () =>
      api.get<Conversation[]>(
        `/inbox/conversations${qs({ channel: opts?.channel, hidden: opts?.hidden })}`,
        { silentAuth: true },
      ),
    refetchInterval: 20_000,
    placeholderData: (prev) => prev,
  });

export const useConversation = (id?: string) =>
  useQuery({
    queryKey: ["inbox", "conversation", id],
    queryFn: () =>
      api.get<Conversation>(`/inbox/conversations/${id}`, { silentAuth: true }),
    enabled: !!id,
    refetchInterval: 15_000,
  });

export function useSendMessage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; text: string }) =>
      api.post<{ delivered: boolean; note?: string }>(
        `/inbox/conversations/${v.id}/send`,
        { text: v.text },
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["inbox"] }),
  });
}

/** Состояние ИИ-помощника: есть ли ключи и что с дежурством. */
export interface AssistStatus {
  configured: boolean;
  providers: { openrouter: boolean; yandex: boolean };
  engine: { provider: "openrouter" | "yandex"; model: string } | null;
  duty: { mode: "off" | "first" | "full"; enabled: boolean; onDuty: boolean };
}

export const useAssistStatus = () =>
  useQuery({
    queryKey: ["assist", "status"],
    queryFn: () => api.get<AssistStatus>("/assist/status"),
    staleTime: 60_000,
  });

/** Черновик ответа клиенту от ИИ — попадает в поле ввода, сам не уходит. */
export function useAssistDraft() {
  return useMutation({
    mutationFn: (conversationId: string) =>
      api.post<{ text: string }>(`/assist/draft/${conversationId}`, {}),
  });
}

export function useMarkRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post(`/inbox/conversations/${id}/read`, {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["inbox"] }),
  });
}

/** Снять непрочитанные во всех диалогах (опц. только одного канала) */
export function useMarkAllRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (channel?: string) =>
      api.post<{ ok: boolean; updated: number }>(
        `/inbox/conversations/read-all${qs({ channel })}`,
        {},
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["inbox"] }),
  });
}

/** Правка полей лида на диалоге: тип, стадия, сумма, причина отказа, источник */
export function useUpdateLead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: {
      id: string;
      kind?: string;
      leadStatus?: string;
      expectedAmount?: number | null;
      lostReason?: string;
      sourceId?: string;
    }) => {
      const { id, ...data } = v;
      return api.post<Conversation>(`/inbox/conversations/${id}/lead`, data);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["inbox"] }),
  });
}

/** Переименовать контакт в диалоге (пустое имя — вернуть имя из канала) */
export function useRenameConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; name: string }) =>
      api.post<Conversation>(`/inbox/conversations/${v.id}/rename`, {
        name: v.name,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["inbox"] }),
  });
}

/** Отложить диалог до даты (null — снять отсрочку) */
export function useSnoozeConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: {
      id: string;
      snoozeUntil: Date | null;
      snoozeNote?: string;
    }) =>
      api.post(`/inbox/conversations/${v.id}/snooze`, {
        snoozeUntil: v.snoozeUntil ? v.snoozeUntil.toISOString() : null,
        snoozeNote: v.snoozeNote ?? "",
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["inbox"] }),
  });
}

/** Убрать диалог в архив / вернуть из архива */
export function useHideConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; hidden: boolean }) =>
      api.post(`/inbox/conversations/${v.id}/hide`, { hidden: v.hidden }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["inbox"] }),
  });
}

/** Сколько «мёртвых» диалогов найдёт уборка при пороге N дней */
export const useDeadConversations = (days: number) =>
  useQuery({
    queryKey: ["inbox", "dead", days],
    queryFn: () =>
      api.get<{
        days: number;
        count: number;
        unread: number;
        snoozed: number;
        withTasks: number;
      }>(`/inbox/dead-count?days=${days}`),
    placeholderData: (prev) => prev,
  });

/** Пакетная уборка «мёртвых» диалогов в архив */
export function useArchiveDeadConversations() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (days: number) =>
      api.post<{ ok: boolean; updated: number; days: number }>(
        "/inbox/conversations/archive-dead",
        { days },
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["inbox"] }),
  });
}

export function useLinkConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: {
      id: string;
      clientId?: string;
      createClient?: boolean;
    }) =>
      api.post(`/inbox/conversations/${v.id}/link`, {
        clientId: v.clientId,
        createClient: v.createClient,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["inbox"] });
      qc.invalidateQueries({ queryKey: ["clients"] });
    },
  });
}

// ─────────────── Поиск и настройки ───────────────

export const useGlobalSearch = (q: string) =>
  useQuery({
    queryKey: ["search", q],
    queryFn: () => api.get<SearchResults>(`/search?q=${encodeURIComponent(q)}`),
    enabled: q.trim().length >= 2,
    placeholderData: (prev) => prev,
  });

export const useSettings = () =>
  useQuery({
    queryKey: ["settings"],
    queryFn: () => api.get<Record<string, unknown>>("/settings"),
  });

export function useSaveSetting() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { key: string; value: unknown }) =>
      api.put(`/settings/${v.key}`, v.value),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["settings"] });
      // Настройка ИИ меняет провайдера и режим дежурства в статусе помощника
      qc.invalidateQueries({ queryKey: ["assist"] });
    },
  });
}

// ───────────────────────────── Партнёры ─────────────────────────────

export const usePartners = (
  kind?: "COLLAB" | "WORKSHOP",
  period: { from?: string; to?: string } = {},
) =>
  useQuery({
    queryKey: ["partners", kind ?? "all", period],
    queryFn: () => api.get<Partner[]>(`/partners${qs({ kind, ...period })}`),
  });

export function useSavePartner() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id?: string; data: PartnerInput }) =>
      v.id
        ? api.put<Partner>(`/partners/${v.id}`, v.data)
        : api.post<Partner>("/partners", v.data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["partners"] });
      qc.invalidateQueries({ queryKey: ["clients"] });
    },
  });
}

export function useDeletePartner() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del(`/partners/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["partners"] }),
  });
}

// ─────────────────────── Программа лояльности ───────────────────────

export const useLoyalty = (clientId?: string) =>
  useQuery({
    queryKey: ["loyalty", "account", clientId],
    queryFn: () => api.get<LoyaltyInfo>(`/loyalty/accounts/${clientId}`),
    enabled: !!clientId,
  });

/** Вступление клиента в программу (с необязательным промокодом) */
export function useJoinLoyalty() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: {
      clientId: string;
      referralCode?: string;
      /** Телефон того, кто привёл клиента (реферальная программа) */
      inviterPhone?: string;
      /** Приветственные баллы: пресет или своя сумма */
      welcomeBonus?: number;
    }) => api.post<LoyaltyAccount>("/loyalty/accounts", v),
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ["loyalty", "account", v.clientId] });
      qc.invalidateQueries({ queryKey: ["clients"] });
    },
  });
}

/** Списание бонусов в счёт заказа */
export function useRedeemLoyalty() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: {
      dealId: string;
      amount: number;
      cleaningBase?: number;
    }) => api.post<{ redeemed: number }>("/loyalty/redeem", v),
    onSuccess: (_, v) => {
      qc.invalidateQueries({ queryKey: ["deal", v.dealId] });
      qc.invalidateQueries({ queryKey: ["loyalty"] });
      qc.invalidateQueries({ queryKey: ["deals"] });
      qc.invalidateQueries({ queryKey: ["analytics"] });
    },
  });
}

/** Бонусы за оставленный отзыв */
export function useReviewBonus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { clientId: string; amount?: number; note?: string }) =>
      api.post<LoyaltyAccount>("/loyalty/review", v),
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ["loyalty", "account", v.clientId] });
      qc.invalidateQueries({ queryKey: ["clients"] });
    },
  });
}

/** Ручная корректировка баланса (руководство) */
export function useAdjustLoyalty() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { clientId: string; amount: number; note: string }) =>
      api.post<LoyaltyAccount>("/loyalty/adjust", v),
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ["loyalty", "account", v.clientId] });
      qc.invalidateQueries({ queryKey: ["clients"] });
    },
  });
}

/** Параметры программы лояльности (проценты, пороги, подарки) */
export const useLoyaltySettings = () =>
  useQuery({
    queryKey: ["loyalty", "settings"],
    queryFn: () => api.get<LoyaltySettings>("/loyalty/settings"),
  });

export function useSaveLoyaltySettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: LoyaltySettings) =>
      api.put<LoyaltySettings>("/loyalty/settings", v),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["loyalty"] }),
  });
}

/** Оценка NPS от клиента */
export function useSaveNps() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { clientId: string; score: number }) =>
      api.post("/loyalty/nps", v),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["clients"] });
      qc.invalidateQueries({ queryKey: ["analytics"] });
    },
  });
}

// ───────────────────── Каналы «Диалогов» ─────────────────────

/** Статус подключения каналов + счётчики диалогов (чипы, настройки) */
export const useChannelsStatus = (enabled = true) =>
  useQuery({
    queryKey: ["inbox", "channels"],
    queryFn: () => api.get<ChannelInfo[]>("/inbox/channels"),
    enabled,
    refetchInterval: 30_000,
  });

// ─── Публичная ссылка на заказ (клиенту) ───

/** Выдать ссылку. Повторный вызов возвращает уже выданную — она не «протухает». */
export function useIssueDealLink() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dealId: string) =>
      api.post<DealPublicLink>(`/deals/${dealId}/public-link`, {}),
    onSuccess: () => invalidateDealData(qc),
  });
}

/** Отозвать ссылку: страница перестаёт открываться. */
export function useRevokeDealLink() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dealId: string) => api.del(`/deals/${dealId}/public-link`),
    onSuccess: () => invalidateDealData(qc),
  });
}

// ─── Скорость ответа и качество диалогов ───

export const useResponseTime = (p: Period = {}) =>
  useQuery({
    queryKey: ["analytics", "response-time", p],
    queryFn: () =>
      api.get<ResponseTimeStats>(`/analytics/response-time${qs({ ...p })}`),
  });

export const useDialogQuality = (p: Period = {}) =>
  useQuery({
    queryKey: ["analytics", "dialog-quality", p],
    queryFn: () =>
      api.get<DialogQualityStats>(`/analytics/dialog-quality${qs({ ...p })}`),
  });

// ─────────────────────────── Цех и «Светофор» ───────────────────────────

/** Заказы в цехе: по умолчанию только этап «Цех», all — все в работе */
export const useWorkshopDeals = (all = false) =>
  useQuery({
    queryKey: ["workshop", "list", all],
    queryFn: () => api.get<WorkshopDeal[]>(`/workshop${all ? "?all=1" : ""}`),
  });

/** Светофор одного заказа — используется в карточке сделки */
export const useWorkshopDeal = (dealId?: string) =>
  useQuery({
    queryKey: ["workshop", "deal", dealId],
    queryFn: () => api.get<WorkshopDeal>(`/workshop/${dealId}`),
    enabled: !!dealId,
  });

export function useSaveWorkshop() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { dealId: string; items: WorkshopItem[] }) =>
      api.patch<WorkshopDeal>(`/workshop/${v.dealId}`, { items: v.items }),
    onSuccess: (data, v) => {
      qc.setQueryData(["workshop", "deal", v.dealId], data);
      qc.invalidateQueries({ queryKey: ["workshop"] });
      qc.invalidateQueries({ queryKey: ["deal", v.dealId] });
    },
  });
}

export function useWelcomeBonus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { clientId: string; amount: number }) =>
      api.post("/loyalty/welcome", v),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["loyalty"] });
    },
  });
}

export const useSendOrderCard = () =>
  useMutation({
    mutationFn: (dealId: string) =>
      api.post<{ sent: number; skipped?: string }>(
        "/deals/" + dealId + "/telegram-card",
        {},
      ),
  });

export const useStaffDirectory = () =>
  useQuery({
    queryKey: ["staff-directory"],
    queryFn: () =>
      api.get<
        {
          id: string;
          name: string;
          active: boolean;
          role: string;
          position: string | null;
        }[]
      >("/users/directory"),
  });

/** «Привёл друг»: привязка пригласившего по номеру телефона */
export function useLinkReferral() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { clientId: string; phone: string }) =>
      api.post<{
        inviter: { id: string; name: string };
        awarded: number;
        discountPct: number;
      }>("/loyalty/referral", v),
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ["loyalty", "account", v.clientId] });
      qc.invalidateQueries({ queryKey: ["loyalty"] });
    },
  });
}
