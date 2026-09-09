/**
 * Типы ответов API доработки 7.
 *
 * Вынесены отдельно от `types.ts` по той же причине, что и общий модуль
 * `dorabotka7.ts`: доработка не согласована с заказчиком, и её фронтовая
 * часть должна убираться удалением файлов, а не вычёсыванием строк из общих.
 */
import type {
  ComplaintSeverity,
  ComplaintStatus,
  DeliveryKind,
  DeliveryStatus,
  PayrollKind,
  Role,
} from "@crmbase/shared";

// ───────────────────── 1. Автоуведомления ─────────────────────

export interface NotifyLogRow {
  id: string;
  dealId: string | null;
  clientId: string | null;
  event: string;
  dedupKey: string;
  channel: string | null;
  target: string | null;
  text: string;
  status: "PENDING" | "SENT" | "FAILED" | "SKIPPED";
  error: string | null;
  manual: boolean;
  sentAt: string | null;
  createdAt: string;
  deal: { id: string; number: number; title: string } | null;
  client: { id: string; name: string } | null;
}

export interface NotifyStats {
  failed: number;
  pending: number;
  sentLast30Days: number;
}

// ───────────────────── 3. Онлайн-касса ─────────────────────

export interface FiscalReceiptRow {
  id: string;
  dealId: string;
  paymentId: string | null;
  kind: "SELL" | "SELL_REFUND";
  status: "DRAFT" | "PENDING" | "DONE" | "ERROR";
  amount: number;
  provider: string;
  externalId: string | null;
  fiscalNumber: string | null;
  fiscalSign: string | null;
  ofdUrl: string | null;
  contact: string | null;
  error: string | null;
  author: string | null;
  createdAt: string;
  updatedAt: string;
  deal?: {
    number: number;
    title: string;
    client: { name: string };
  };
}

export interface FiscalList {
  data: FiscalReceiptRow[];
  total: number;
}

export interface FiscalStatus {
  provider: "dryrun" | "atol";
  atolConfigured: boolean;
  errorCount: number;
  pendingCount: number;
}

// ───────────────────── 4. Штрих-коды ─────────────────────

export interface DealUnitRow {
  id: string;
  dealId: string;
  position: number;
  label: string;
  itemName: string | null;
  itemColor: string | null;
  itemBrand: string | null;
  barcode: string;
  status: string;
  createdAt: string;
}

export interface DealUnits {
  deal: {
    id: string;
    number: number;
    title: string;
    readyAt: string | null;
    client: { name: string; phone: string | null };
  };
  units: DealUnitRow[];
}

export interface ScanHit {
  unit: {
    id: string;
    position: number;
    label: string;
    status: string;
    barcode: string;
  } | null;
  deal: {
    id: string;
    number: number;
    title: string;
    stageName: string;
    clientName: string;
  };
}

// ───────────────────── 5. Склад ─────────────────────

export interface MaterialRow {
  id: string;
  name: string;
  sku: string | null;
  unit: string;
  quantity: number;
  minQuantity: number;
  price: number;
  note: string | null;
  active: boolean;
  createdAt: string;
  /** Производный признак «на исходе» — считается на сервере при выдаче */
  low: boolean;
}

export interface StockMoveRow {
  id: string;
  materialId: string;
  type: "IN" | "OUT" | "ADJUST";
  quantity: number;
  price: number | null;
  dealId: string | null;
  note: string | null;
  author: string | null;
  createdAt: string;
  material?: { id: string; name: string; unit: string };
  deal?: { id: string; number: number; title: string } | null;
}

export interface MaterialCard extends MaterialRow {
  moves: StockMoveRow[];
}

export interface MaterialNormRow {
  id: string;
  productId: string;
  materialId: string;
  quantity: number;
  product?: { id: string; name: string };
  material?: { id: string; name: string; unit: string };
}

export interface StockSummary {
  purchased: number;
  writtenOffQty: number;
  writtenOffCost: number;
  top: { materialId: string; name: string; quantity: number }[];
}

// ───────────────────── 6. Зарплата ─────────────────────

export interface PayrollRuleRow {
  id: string;
  userId: string | null;
  role: Role | null;
  kind: PayrollKind;
  value: number;
  active: boolean;
  note: string | null;
  createdAt: string;
  user?: { id: string; name: string; role: Role } | null;
}

export interface PayrollEntryRow {
  id: string;
  userId: string;
  dealId: string | null;
  period: string;
  kind: PayrollKind;
  amount: number;
  status: "ACCRUED" | "PAID" | "CANCELED";
  base: number | null;
  note: string | null;
  author: string | null;
  paidAt: string | null;
  createdAt: string;
  user?: { id: string; name: string; role: Role };
  deal?: { id: string; number: number; title: string } | null;
}

export interface PayrollSummaryRow {
  userId: string;
  name: string;
  role: Role;
  accrued: number;
  paid: number;
  due: number;
  dealsCount: number;
  byKind: Record<PayrollKind, number>;
}

export interface PayrollSummary {
  period: string;
  rows: PayrollSummaryRow[];
  total: { accrued: number; paid: number; due: number; dealsCount: number };
}

export interface AccrueResult {
  created: number;
  skipped: number;
  total: number;
}

// ───────────────────── 7. Доставка ─────────────────────

/**
 * Рейс. Часть полей приходит только офисным ролям: курьеру сервер отдаёт
 * узкий набор без денег и данных клиента, поэтому они необязательные.
 */
export interface DeliveryRow {
  id: string;
  dealId?: string;
  kind: DeliveryKind;
  status: DeliveryStatus;
  courierId?: string | null;
  courier?: { id: string; name: string } | null;
  address: string | null;
  contact: string | null;
  plannedAt: string | null;
  doneAt: string | null;
  cost?: number | null;
  position: number;
  note: string | null;
  failReason: string | null;
  createdAt?: string;
  updatedAt?: string;
  deal: {
    id: string;
    number: number;
    title: string;
    itemName: string | null;
    itemBrand: string | null;
    itemColor: string | null;
    client?: { id: string; name: string; phone: string | null };
  };
}

export interface CourierRow {
  id: string;
  name: string;
  position: string | null;
}

export interface DeliverySummary {
  total: number;
  done: number;
  failed: number;
  successRate: number;
  costSum: number;
  byCourier: {
    courierId: string;
    name: string;
    total: number;
    done: number;
    failed: number;
  }[];
}

// ───────────────────── 8. Жалобы ─────────────────────

export interface ComplaintRow {
  id: string;
  clientId: string;
  dealId: string | null;
  reason: string;
  text: string;
  severity: ComplaintSeverity;
  status: ComplaintStatus;
  resolution: string | null;
  compensation: number | null;
  assigneeId: string | null;
  author: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  client: { id: string; name: string; phone: string | null };
  deal: { id: string; number: number; title: string } | null;
  assignee: { id: string; name: string } | null;
}

export interface ComplaintList {
  data: ComplaintRow[];
  total: number;
}

export interface ComplaintStats {
  total: number;
  open: number;
  resolved: number;
  rejected: number;
  /** Доля от заказов периода, %. null — заказов не было, метрики нет */
  rate: number | null;
  avgResolutionHours: number | null;
  compensationSum: number;
  byReason: Record<string, number>;
  bySeverity: Record<ComplaintSeverity, number>;
}

/** Блок «Жалобы» в сводке дашборда. null — модуль выключен. */
export interface DashboardComplaints {
  total: number;
  open: number;
  resolved: number;
  rate: number | null;
  avgResolveHours: number | null;
  compensation: number;
}

// ───────────────────── 10. Филиалы и обмен ─────────────────────

export interface BranchRow {
  id: string;
  name: string;
  code: string;
  address: string | null;
  phone: string | null;
  active: boolean;
  isDefault: boolean;
  createdAt: string;
  _count?: { deals: number; users: number };
}

export interface ExchangePreview {
  from: string | null;
  to: string | null;
  deals: number;
  payments: number;
  amount: number;
  paid: number;
}
