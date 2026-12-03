import type { LoyaltySettings } from "@crmbase/shared";
/**
 * Типы ответов API для фронтенда. Даты приходят ISO-строками,
 * Decimal — числами (serialize на сервере).
 */
import type {
  ChannelType,
  InteractionType,
  LeadKind,
  LeadStatus,
  PaymentMethod,
  ProductType,
  Role,
  StageKind,
} from "@crmbase/shared";
// Доработка 7: блок «Жалобы» в сводке дашборда
import type { DashboardComplaints } from "./types7";

export interface Source {
  id: string;
  name: string;
  color: string | null;
  _count?: { clients: number; deals: number };
}

export interface Stage {
  id: string;
  pipelineId: string;
  name: string;
  kind: StageKind;
  color: string | null;
  position: number;
  /** С этого этапа заказ считается выручкой («Приёмка изделия») */
  revenueStart?: boolean;
  /** На этом этапе изделия в цехе — карточка показывает «Светофор» */
  isWorkshop?: boolean;
  /** Нецелевой этап («Неквал») — его сделки не считаются заявками */
  isJunk?: boolean;
}

export interface Pipeline {
  id: string;
  name: string;
  position: number;
  isDefault: boolean;
  stages: Stage[];
  _count?: { deals: number };
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  _count?: { products: number };
}

export interface Product {
  id: string;
  name: string;
  sku: string | null;
  type: ProductType;
  description: string | null;
  price: number;
  unit: string | null;
  active: boolean;
  imageUrl: string | null;
  categoryId: string | null;
  category?: Category | null;
}

export interface Client {
  mergedIntoId?: string | null;
  isVip?: boolean;
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  company: string | null;
  inn: string | null;
  notes: string | null;
  sourceId: string | null;
  source?: Source | null;
  createdAt: string;
  // Агрегаты списка
  dealsCount?: number;
  wonCount?: number;
  totalSpent?: number;
  avgCheck?: number;
  lastDealAt?: string | null;
  // Карточка
  deals?: Deal[];
  attachments?: Attachment[];
  /** Дата рождения — для подарочных баллов */
  birthDate?: string | null;
  /** Последняя оценка NPS (0–10) */
  npsScore?: number | null;
  npsAt?: string | null;
  /** Партнёр, который привёл клиента (кросс-маркетинг) */
  referrerId?: string | null;
  referrer?: { id: string; name: string; kind: "COLLAB" | "WORKSHOP" } | null;
  /** Бонусный счёт: баланс и уровень */
  loyalty?: { balance: number; level: "START" | "TITAN" } | null;
}

export interface Attachment {
  publicVisible?: boolean;
  id: string;
  name: string;
  mime: string;
  size: number;
  /** BEFORE / AFTER для фото изделия, null — прочие файлы */
  kind: string | null;
  /** Изделие, к которому относится фото («кроссовки, Nike, чёрный») */
  itemLabel?: string | null;
  createdAt: string;
}

export interface DealItem {
  selfCleaned?: boolean;
  repaired?: boolean;
  painted?: boolean;
  id: string;
  productId: string;
  quantity: number;
  price: number;
  lineTotal: number;
  // Изделие этой позиции: в одном заказе бывает несколько разных вещей
  itemName?: string | null;
  itemColor?: string | null;
  itemBrand?: string | null;
  product?: {
    id: string;
    name: string;
    unit: string | null;
    category?: { id: string; name: string; slug?: string } | null;
  };
  /** Примечание к позиции */
  note?: string | null;
}

export interface Payment {
  id: string;
  amount: number;
  method: PaymentMethod | "BONUS";
  note: string | null;
  paidAt: string;
}

export interface Deal {
  workshopAllocations?: { id: string }[];
  paymentQrPayload?: string | null;
  id: string;
  number: number;
  title: string;
  pipelineId: string;
  stageId: string;
  amount: number;
  discount: number;
  lostReason: string | null;
  closedAt: string | null;
  expectedCloseDate: string | null;
  notes: string | null;
  clientId: string;
  sourceId: string | null;
  ownerId: string | null;
  // Поля заказа химчистки (изделие, доставка/выдача, оплата, готовность)
  itemName: string | null;
  itemCategory: string | null;
  workCategory: string | null;
  deliveryAddress?: string | null;
  deliveryType: string | null;
  /** Стоимость доставки клиенту (в сумму заказа не входит) */
  deliveryCost?: number | null;
  /** Дата и время доставки готового изделия клиенту */
  deliveryAt: string | null;
  /** Дата и время вывоза: курьер забирает изделие у клиента */
  pickupAt: string | null;
  /** Стоимость вывоза (в сумму заказа не входит) */
  pickupCost?: number | null;
  paymentType: string | null;
  readyAt: string | null;
  issueType: string | null;
  askReview: boolean;
  // Подрядчик (цех)
  contractorName: string | null;
  contractorOrderNo: string | null;
  masterName: string | null;
  contractorSum: number | null;
  createdAt: string;
  updatedAt: string;
  client?: {
    id: string;
    name: string;
    phone: string | null;
    company: string | null;
  };
  stage?: Stage;
  pipeline?: { id: string; name: string };
  source?: Source | null;
  owner?: { id: string; name: string } | null;
  items?: DealItem[];
  payments?: Payment[];
  tasks?: Task[];
  attachments?: Attachment[];
  /** Цвет изделия (палитра или вручную) */
  itemColor?: string | null;
  /** Бренд изделия */
  itemBrand?: string | null;
  /** Работы выполняет свой цех */
  ownWorkshop?: boolean;
  /** Цех из справочника партнёров */
  workshopId?: string | null;
  workshop?: { id: string; name: string } | null;
  /**
   * «Светофор» цеха: по записи на изделие `{ label, status, note }`.
   * По нему воронка и планировщик рисуют кружки, не открывая карточку.
   */
  workshopState?: unknown;
  /** Токен публичной страницы заказа; null — ссылка не выдана или отозвана */
  publicToken?: string | null;
  /** Сколько раз клиент открывал страницу заказа */
  publicViewCount?: number;
  /** Когда открывал в последний раз — видно, дошла ли ссылка */
  publicViewedAt?: string | null;
}

/** Ответ на выдачу публичной ссылки на заказ. */
export interface DealPublicLink {
  publicToken: string | null;
  publicViewCount: number;
  publicViewedAt: string | null;
}

// ─────────── Скорость ответа и качество диалогов (аналитика) ───────────

export interface ResponseTimeStats {
  overall: {
    avgMinutes: number;
    medianMinutes: number;
    answered: number;
    unanswered: number;
  };
  byChannel: { channel: string; answered: number; avgMinutes: number }[];
  waitingNow: { count: number; maxWaitMinutes: number };
}

export interface ManagerQuality {
  manager: string;
  dialogs: number;
  avgScore: number;
  avgFirstResponseMin: number | null;
  waiting: number;
  grades: Record<"A" | "B" | "C" | "D", number>;
}

export interface DialogQualityStats {
  overall: number;
  dialogs: number;
  waiting: number;
  targetMinutes: number;
  byManager: ManagerQuality[];
  worst: {
    id: string;
    channel: string;
    contactName: string | null;
    manager: string | null;
    score: number;
    grade: "A" | "B" | "C" | "D";
    firstResponseMin: number | null;
    waiting: boolean;
    hints: string[];
  }[];
}

export interface Task {
  id: string;
  title: string;
  dueDate: string | null;
  done: boolean;
  dealId: string | null;
  clientId: string | null;
  assigneeId: string | null;
  createdAt: string;
  deal?: {
    id: string;
    number: number;
    title: string;
    client?: { name: string };
  } | null;
  client?: { id: string; name: string } | null;
  assignee?: { id: string; name: string } | null;
}

export interface Interaction {
  id: string;
  clientId: string;
  dealId: string | null;
  type: InteractionType;
  text: string;
  author: string | null;
  createdAt: string;
}

export interface UserRow {
  id: string;
  name: string;
  email: string;
  role: Role;
  position: string | null;
  active: boolean;
  createdAt: string;
}

export interface AuditRow {
  id: string;
  userName: string;
  userRole: Role | null;
  action: string;
  entity: string;
  entityId: string | null;
  method: string;
  path: string;
  status: number;
  createdAt: string;
}

/** Вложение сообщения канала (фото клиента из ВК и т.п.) */
export interface MessageAttachment {
  kind: "image" | "video" | "file";
  url: string;
  name?: string;
}

export interface Message {
  deliveryState?: "SENT" | "FAILED" | null;
  id: string;
  direction: "IN" | "OUT";
  text: string;
  author: string | null;
  attachments?: MessageAttachment[] | null;
  createdAt: string;
}

/** Фактор автооценки качества диалога (см. api/lib/dialogQuality.ts) */
export interface QualityFactor {
  key: string;
  label: string;
  points: number;
  max: number;
  detail: string;
}

export interface DialogQuality {
  score: number;
  grade: "A" | "B" | "C" | "D";
  factors: QualityFactor[];
  hints: string[];
  firstResponseMin: number | null;
  medianResponseMin: number | null;
  waiting: boolean;
}

/** Статус канала + счётчик диалогов (чипы на странице «Диалоги», настройки) */
export interface ChannelInfo {
  health?: {
    status: "ok" | "warning" | "error" | "unknown";
    checkedAt: string | null;
    issue: string;
    action: string;
  };
  channel: ChannelType;
  configured: boolean;
  canSend: boolean;
  intake: "poll" | "webhook" | "none";
  conversations: number;
}

export interface Conversation {
  sendAvailability?: {
    allowed: boolean;
    reason: string | null;
    expiresAt: string | null;
  };
  careDue?: boolean;
  id: string;
  channel: ChannelType;
  externalId: string;
  contactName: string | null;
  contactHandle: string | null;
  clientId: string | null;
  client?: { id: string; name: string; phone?: string | null } | null;
  sourceId: string | null;
  source?: Source | null;
  lastMessageAt: string;
  lastMessageText: string | null;
  lastDirection: "IN" | "OUT";
  unread: number;
  closed: boolean;
  kind: LeadKind;
  leadStatus: LeadStatus;
  expectedAmount: number | null;
  lostReason: string | null;
  snoozeUntil: string | null;
  snoozeNote: string | null;
  createdAt: string;
  messages?: Message[];
  /** Автооценка обработки — приходит только с полным диалогом */
  quality?: DialogQuality;
}

export interface Summary {
  marginalProfit: number;
  assessmentConfigured: boolean;
  requests: {
    OPEN: { count: number; amount: number };
    WON: { count: number; amount: number };
    LOST: { count: number; amount: number };
    legacyCount: number;
  };
  dealsTotal: number;
  dealsOpen: number;
  dealsWon: number;
  dealsLost: number;
  conversion: number;
  /** Сумма всех заказов периода, включая нецелевые (разрез по этапам) */
  dealsAmount: number;
  /**
   * Сумма заявок: все колонки канбана за период, кроме нецелевых
   * («Неквал»). Перенос карточки по рабочим этапам её не меняет.
   */
  leadsAmount: number;
  leadsCount: number;
  /** Выручка периода: заказы, принятые в работу (с этапа «Приёмка изделия») */
  wonAmount: number;
  /** Все статьи расходов за месяцы периода — вычтены из прибыли */
  expensesSum: number;
  courierCostsSum: number;
  /** Сколько заказов дало эту выручку */
  wonCount: number;
  /** Выручка минус статьи расходов, расчёты с цехом и курьерские затраты */
  profit: number;
  wonContractorSum: number;
  avgCheck: number;
  paymentsSum: number;
  newClients: number;
  overdueTasks: number;
  tasksOpen: number;
  /** Выданные заказы с пометкой «взять отзыв» */
  askReviewCount: number;
  /** Упущенная выручка: сумма и количество отказов за период */
  lostAmount: number;
  lostCount: number;
  /** Вся клиентская база (не только новые за период) */
  clientsTotal: number;
  /** Активные коллаборации по кросс-маркетингу */
  collabsActive: number;
  /** Программа лояльности: участников и бонусов на счетах */
  loyaltyMembers: number;
  loyaltyBalance: number;
  /** NPS по последним оценкам клиентов (−100…100); null — оценок ещё нет */
  npsScore: number | null;
  npsAnswers: number;
  /** Среднее время первого ответа клиенту, минуты */
  avgResponseMin: number | null;
  responseSamples: number;
  /**
   * Жалобы за период (доработка 7). null — модуль выключен: плитку не рисуем,
   * потому что «0 жалоб» врал бы, будто учёт ведётся.
   */
  complaints: DashboardComplaints | null;
}

export interface FinanceDebtor {
  dealId: string;
  number: number;
  title: string;
  client: { id: string; name: string; phone: string | null } | null;
  stage: { name: string; kind: StageKind; color: string | null };
  readyAt: string | null;
  amount: number;
  paid: number;
  remaining: number;
}

export interface FinanceSummary {
  paymentsSum: number;
  paymentsCount: number;
  byMethod: { method: PaymentMethod; sum: number; count: number }[];
  wonAmount: number;
  wonCount: number;
  contractorSum: number;
  /** Все статьи расходов за месяцы периода */
  expensesSum: number;
  profit: number;
  receivableSum: number;
  receivableCount: number;
  debtors: FinanceDebtor[];
}

export interface FinancePayment {
  id: string;
  paidAt: string;
  amount: number;
  method: PaymentMethod;
  note: string | null;
  deal: { id: string; number: number; title: string; clientName: string };
}

export interface Expense {
  id: string;
  /** Месяц расхода «ГГГГ-ММ» */
  period: string;
  category: string;
  amount: number;
  note: string | null;
  sourceId: string | null;
  source: { id: string; name: string; color: string | null } | null;
  createdAt: string;
}

/** Окупаемость рекламы (/analytics/marketing) */
export interface MarketingStats {
  /** Все маркетинговые расходы периода */
  adSpend: number;
  /** Сколько из них привязано к источникам */
  attributedSpend: number;
  /** Выручка / реклама (раз); null — расходов нет */
  romi: number | null;
  /** Стоимость лида; null — нет расходов или заявок */
  cpl: number | null;
  /** Стоимость клиента (по новым клиентам периода) */
  cac: number | null;
  revenue: number;
  leads: number;
  newClients: number;
}

export interface NotificationsData {
  readyOverdue: NotifReady[];
  readyToday: NotifReady[];
  tasks: NotifTask[];
  debts: NotifDebt[];
  unreadDialogs: number;
}

export interface NotifReady {
  id: string;
  number: number;
  title: string;
  itemName: string | null;
  readyAt: string | null;
  stage: string;
  client: { name: string; phone: string | null } | null;
  overdue: boolean;
}

export interface NotifTask {
  id: string;
  title: string;
  dueDate: string | null;
  overdue: boolean;
  client: { name: string } | null;
  deal: { id: string; number: number } | null;
}

export interface NotifDebt {
  id: string;
  number: number;
  title: string;
  client: { name: string; phone: string | null } | null;
  remaining: number;
}

export interface SourcePerformance {
  sourceId: string | null;
  name: string;
  color: string | null;
  leads: number;
  won: number;
  conversion: number;
  revenue: number;
  avgCheck: number;
  /** Расход по каналу за период (из «Учёта расходов») */
  cost: number;
  /** Стоимость лида и стоимость клиента; null — расхода по каналу нет */
  cpl: number | null;
  cac: number | null;
  romi: number | null;
}

/** Итоговая строка «Отдачи источников» */
export interface SourceTotals {
  leads: number;
  won: number;
  conversion: number;
  revenue: number;
  avgCheck: number;
  cost: number;
  cpl: number | null;
  cac: number | null;
  romi: number | null;
}

export interface SourcePerformanceReport {
  rows: SourcePerformance[];
  totals: SourceTotals;
}

/** Строка блока «Крупнейшие статьи расходов» */
export interface ExpenseByCategory {
  category: string;
  amount: number;
  count: number;
}

export interface ExpenseCategoryReport {
  rows: ExpenseByCategory[];
  total: number;
}

/** Состояние изделия в «Светофоре» цеха */
export interface WorkshopItem {
  label: string;
  status: string;
  note: string;
}

/** Заказ в разделе «Цех» */
export interface WorkshopDeal {
  ownWorkshop: boolean;
  partnerName?: string | null;
  id: string;
  number: number;
  title: string;
  notes: string | null;
  readyAt: string | null;
  masterName: string | null;
  createdAt: string;
  stage: {
    id: string;
    name: string;
    color: string | null;
    isWorkshop: boolean;
  };
  items: {
    selfCleaned: boolean;
    repaired: boolean;
    painted: boolean;
    id: string;
    itemName: string | null;
    itemBrand: string | null;
    itemColor: string | null;
    note: string | null;
    quantity: number;
    product: { id: string; name: string } | null;
  }[];
  attachments: {
    id: string;
    name: string;
    mime: string;
    kind: string | null;
    itemLabel: string | null;
  }[];
  workshop: WorkshopItem[];
}

export interface ReviewRequest {
  id: string;
  number: number;
  title: string;
  itemName: string | null;
  amount: number;
  closedAt: string | null;
  client: { id: string; name: string; phone: string | null } | null;
  source: { name: string; color: string | null } | null;
}

export interface DormantClients {
  days: number;
  rows: {
    clientId: string;
    name: string;
    phone: string | null;
    lastDealAt: string | null;
    dealsCount: number;
    totalSpent: number;
  }[];
}

export interface SearchResults {
  deals: {
    id: string;
    number: number;
    title: string;
    clientName: string;
    amount: number;
    stage: { name: string; kind: StageKind; color: string | null };
  }[];
  clients: {
    id: string;
    name: string;
    phone: string | null;
    company: string | null;
  }[];
  products: {
    id: string;
    name: string;
    sku: string | null;
    category: string | null;
    price: number;
  }[];
}

/** Партнёр: коллаборация по обмену клиентами или цех-подрядчик */
export interface Partner {
  workshopCost?: number;
  periodOrders?: number;
  id: string;
  name: string;
  kind: "COLLAB" | "WORKSHOP";
  /** Свой цех — работы выполняем сами */
  isOwn: boolean;
  contact: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  /** Промокод для отслеживания кросс-маркетинга */
  promoCode: string | null;
  notes: string | null;
  active: boolean;
  createdAt: string;
  _count?: { referrals: number; deals: number };
  /** Выручка по клиентам, которых привёл партнёр */
  referralRevenue?: number;
}

/** Операция по бонусному счёту клиента */
export interface LoyaltyTxn {
  id: string;
  type:
    | "EARN"
    | "REDEEM"
    | "EXPIRE"
    | "WELCOME"
    | "BIRTHDAY"
    | "REFERRAL"
    | "REVIEW"
    | "ADJUST";
  amount: number;
  remaining: number;
  dealId: string | null;
  expiresAt: string | null;
  note: string | null;
  author: string | null;
  createdAt: string;
}

/** Бонусный счёт клиента в программе лояльности */
export interface LoyaltyAccount {
  id: string;
  clientId: string;
  balance: number;
  lifetimeSpend: number;
  level: "START" | "TITAN";
  referralCode: string;
  joinedAt: string;
  /** Скидка приглашённому другу на первый заказ, % (0 — не положена) */
  inviteDiscountPct?: number;
  inviteDiscountUsedAt?: string | null;
  /** Кто привёл клиента (счёт пригласившего); null — пришёл сам */
  referredById?: string | null;
  referralRewardedAt?: string | null;
  txns?: LoyaltyTxn[];
}

/** Сводка по счёту клиента: баланс, уровень, прогресс, ближайшее сгорание */
export interface LoyaltyInfo {
  enrolled: boolean;
  account?: LoyaltyAccount;
  levelLabel?: string;
  progress?: { next: string; left: number; pct: number } | null;
  rate?: number;
  nextExpiry?: { remaining: number; expiresAt: string } | null;
  /** Параметры программы — как их отдаёт API (zod-схема loyaltySettings) */
  settings: LoyaltySettings;
}
