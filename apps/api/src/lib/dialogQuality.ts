/**
 * Автоматическая оценка качества диалога с клиентом.
 *
 * Зачем. Заказ достаётся тому, кто ответил первым и не бросил переписку.
 * Средняя скорость ответа по компании этого не показывает: она прячет и
 * заявку, на которую ответили через четыре часа, и диалог, где мы написали
 * «да, чистим» и замолчали. Здесь каждый диалог получает свою оценку по
 * объективным признакам — без ручного разбора и без чтения переписки
 * руководителем.
 *
 * Что считаем и почему именно это:
 *  - скорость первого ответа — главный фактор, клиент уходит к тому, кто
 *    ответил раньше;
 *  - скорость последующих ответов — заявку выигрывает не первый ответ,
 *    а темп всей переписки;
 *  - брошенные диалоги — входящее без ответа означает потерянную заявку;
 *  - доведение до дела — привязан ли диалог к карточке клиента и переведён ли
 *    из лида в клиенты;
 *  - содержательность — односложные ответы «да»/«есть» не продают.
 *
 * Ночь не штрафуем: время считаем только в рабочие часы приёма (10:00–20:00,
 * ежедневно — см. brand_assets/BRAND.md), иначе заявка, пришедшая в 23:40,
 * портит статистику менеджера, который физически не мог ответить раньше утра.
 *
 * Модуль намеренно чистый (без БД): правила проверяются unit-тестами, а
 * выборку делает `routes/analytics.ts`.
 */
import { BUSINESS_UTC_OFFSET } from "./dates";

/** Рабочие часы приёма в бизнес-часовом поясе. */
export const WORK_START_HOUR = Number(process.env.WORK_START_HOUR ?? 10);
export const WORK_END_HOUR = Number(process.env.WORK_END_HOUR ?? 20);

/** Норматив первого ответа, минуты рабочего времени. */
export const TARGET_FIRST_RESPONSE_MIN = Number(
  process.env.TARGET_RESPONSE_MIN ?? 15,
);

/** Смещение бизнес-таймзоны в миллисекундах («+03:00» → 3 ч). */
const OFFSET_MS = (() => {
  const m = /^([+-])(\d\d):?(\d\d)$/.exec(BUSINESS_UTC_OFFSET.trim());
  if (!m) return 3 * 60 * 60_000;
  const sign = m[1] === "-" ? -1 : 1;
  return sign * (Number(m[2]) * 60 + Number(m[3])) * 60_000;
})();

const DAY_MS = 86_400_000;
/**
 * Потолок окна: диалоги старше двух недель — редкость, а без ограничения
 * заброшенная переписка полугодовой давности давала бы бессмысленные цифры.
 */
const CAP_MS = 14 * DAY_MS;

/** Сообщение диалога в минимальном виде, которого хватает для оценки. */
export interface ScoredMessage {
  direction: "IN" | "OUT";
  createdAt: Date;
  text?: string | null;
  /** Имя сотрудника для исходящих — по нему сводим оценки по менеджерам */
  author?: string | null;
}

export interface QualityFactor {
  key: "firstResponse" | "followUps" | "unanswered" | "progress" | "substance";
  label: string;
  points: number;
  max: number;
  /** Что именно произошло — человеческим языком */
  detail: string;
}

export type QualityGrade = "A" | "B" | "C" | "D";

export interface DialogQuality {
  score: number;
  grade: QualityGrade;
  factors: QualityFactor[];
  /** Конкретные советы: что сделать иначе в следующий раз */
  hints: string[];
  /** Минуты рабочего времени до первого ответа (null — ещё не ответили) */
  firstResponseMin: number | null;
  /** Медиана ответов на последующие сообщения клиента */
  medianResponseMin: number | null;
  /** Сейчас клиент ждёт ответа */
  waiting: boolean;
}

/**
 * Минуты рабочего времени между двумя моментами.
 *
 * Считаем по суткам, а не перебором минут: бизнес-пояс задан фиксированным
 * смещением (см. lib/dates.ts), поэтому пересечение интервала с окном приёма
 * вычисляется арифметикой — и оценка 500 диалогов не упирается в форматирование
 * дат. Выходных не исключаем: приём работает ежедневно.
 */
export function workingMinutesBetween(from: Date, to: Date): number {
  const start = from.getTime() + OFFSET_MS;
  let end = to.getTime() + OFFSET_MS;
  if (end <= start) return 0;
  if (end - start > CAP_MS) end = start + CAP_MS;

  const openMs = WORK_START_HOUR * 3_600_000;
  const closeMs = WORK_END_HOUR * 3_600_000;

  let total = 0;
  const firstDay = Math.floor(start / DAY_MS) * DAY_MS;
  for (let d = firstDay; d <= end; d += DAY_MS) {
    const s = Math.max(start, d + openMs);
    const e = Math.min(end, d + closeMs);
    if (e > s) total += e - s;
  }
  return Math.round(total / 60_000);
}

/** Баллы за скорость первого ответа (максимум 40). */
export function firstResponsePoints(min: number | null): number {
  if (min == null) return 0;
  if (min <= TARGET_FIRST_RESPONSE_MIN) return 40;
  if (min <= 30) return 32;
  if (min <= 60) return 24;
  if (min <= 180) return 14;
  if (min <= 480) return 6;
  return 0;
}

/** Баллы за темп последующих ответов (максимум 20). */
export function followUpPoints(median: number | null): number {
  if (median == null) return 20; // отвечать было не на что — не штрафуем
  if (median <= TARGET_FIRST_RESPONSE_MIN) return 20;
  if (median <= 45) return 15;
  if (median <= 120) return 9;
  if (median <= 360) return 4;
  return 0;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round(((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2)
    : (sorted[mid] ?? 0);
}

function gradeOf(score: number): QualityGrade {
  if (score >= 85) return "A";
  if (score >= 70) return "B";
  if (score >= 50) return "C";
  return "D";
}

const plural = (n: number, one: string, few: string, many: string) => {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
};

const minutesText = (n: number) =>
  n < 60
    ? `${n} ${plural(n, "минуту", "минуты", "минут")}`
    : `${Math.round(n / 60)} ${plural(Math.round(n / 60), "час", "часа", "часов")}`;

/**
 * Оценить диалог по его сообщениям.
 *
 * @param messages сообщения в любом порядке (сортируем сами)
 * @param context  что известно о диалоге помимо переписки
 */
export function scoreDialog(
  messages: ScoredMessage[],
  context: {
    /** Диалог привязан к карточке клиента */
    hasClient?: boolean;
    /** Диалог переведён из лида в клиенты (сделка завелась) */
    progressed?: boolean;
    /** Диалог закрыт вручную */
    closed?: boolean;
    /** Момент расчёта — для «сколько клиент ждёт прямо сейчас» */
    now?: Date;
  } = {},
): DialogQuality {
  const now = context.now ?? new Date();
  const sorted = [...messages].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
  );

  // ── Время первого ответа и ответов на последующие вопросы ──
  let firstResponseMin: number | null = null;
  const followUps: number[] = [];
  let pendingIn: Date | null = null; // входящее, на которое ещё не ответили
  let isFirst = true;

  for (const m of sorted) {
    if (m.direction === "IN") {
      if (!pendingIn) pendingIn = m.createdAt;
    } else if (pendingIn) {
      const mins = workingMinutesBetween(pendingIn, m.createdAt);
      if (isFirst) {
        firstResponseMin = mins;
        isFirst = false;
      } else {
        followUps.push(mins);
      }
      pendingIn = null;
    }
  }

  const medianResponseMin = median(followUps);
  // Клиент ждёт, если последнее непокрытое входящее так и осталось без ответа
  const waiting = pendingIn !== null && !context.closed;

  const factors: QualityFactor[] = [];
  const hints: string[] = [];

  // ── Фактор 1: первый ответ ──
  factors.push({
    key: "firstResponse",
    label: "Первый ответ",
    points: firstResponsePoints(firstResponseMin),
    max: 40,
    detail:
      firstResponseMin == null
        ? "Ответа не было"
        : `Ответили за ${minutesText(firstResponseMin)} рабочего времени`,
  });
  if (firstResponseMin == null) {
    hints.push("На первое сообщение клиента никто не ответил.");
  } else if (firstResponseMin > TARGET_FIRST_RESPONSE_MIN) {
    hints.push(
      `Первый ответ занял ${minutesText(firstResponseMin)} при нормативе ${TARGET_FIRST_RESPONSE_MIN} минут.`,
    );
  }

  // ── Фактор 2: темп переписки ──
  factors.push({
    key: "followUps",
    label: "Темп переписки",
    points: followUpPoints(medianResponseMin),
    max: 20,
    detail:
      medianResponseMin == null
        ? "Дополнительных вопросов не было"
        : `Обычный ответ — ${minutesText(medianResponseMin)}`,
  });
  if (medianResponseMin != null && medianResponseMin > 45) {
    hints.push("Клиент подолгу ждёт ответов в середине переписки.");
  }

  // ── Фактор 3: диалог не брошен ──
  factors.push({
    key: "unanswered",
    label: "Без ответа",
    points: waiting ? 0 : 15,
    max: 15,
    detail:
      waiting && pendingIn
        ? `Клиент ждёт ответа уже ${minutesText(workingMinutesBetween(pendingIn, now))}`
        : "Все сообщения клиента отвечены",
  });
  if (waiting) hints.push("Сейчас клиент ждёт ответа — вернитесь в диалог.");

  // ── Фактор 4: доведение до дела ──
  factors.push({
    key: "progress",
    label: "Доведение",
    points: (context.hasClient ? 8 : 0) + (context.progressed ? 7 : 0),
    max: 15,
    detail: [
      context.hasClient ? "клиент заведён" : "клиент не заведён",
      context.progressed ? "переведён в клиенты" : "остался лидом",
    ].join(", "),
  });
  if (!context.hasClient) {
    hints.push("Диалог не привязан к карточке клиента — история потеряется.");
  }

  // ── Фактор 5: содержательность ответов ──
  const outTexts = sorted
    .filter((m) => m.direction === "OUT")
    .map((m) => (m.text ?? "").trim());
  const avgLen = outTexts.length
    ? outTexts.reduce((a, t) => a + t.length, 0) / outTexts.length
    : 0;
  factors.push({
    key: "substance",
    label: "Содержательность",
    points:
      outTexts.length === 0 ? 0 : avgLen >= 80 ? 10 : avgLen >= 35 ? 7 : 3,
    max: 10,
    detail:
      outTexts.length === 0
        ? "Мы ничего не написали"
        : `Средний ответ — ${Math.round(avgLen)} символов`,
  });
  if (outTexts.length > 0 && avgLen < 35) {
    hints.push(
      "Ответы очень короткие: добавьте цену, срок и следующий шаг — так заявка доходит до заказа чаще.",
    );
  }

  const score = factors.reduce((sum, f) => sum + f.points, 0);
  return {
    score,
    grade: gradeOf(score),
    factors,
    hints,
    firstResponseMin,
    medianResponseMin,
    waiting,
  };
}

/** Кто вёл диалог: имя из последнего исходящего сообщения. */
export function dialogOwner(messages: ScoredMessage[]): string | null {
  const outs = [...messages]
    .filter((m) => m.direction === "OUT" && m.author)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return outs[0]?.author ?? null;
}

/** Сводка по сотруднику: средний балл и разбивка по оценкам. */
export interface ManagerQuality {
  manager: string;
  dialogs: number;
  avgScore: number;
  avgFirstResponseMin: number | null;
  waiting: number;
  grades: Record<QualityGrade, number>;
}

/** Свести оценки диалогов по менеджерам. */
export function summarizeByManager(
  rows: { manager: string | null; quality: DialogQuality }[],
): ManagerQuality[] {
  const map = new Map<string, DialogQuality[]>();
  for (const r of rows) {
    const key = r.manager ?? "Не определён";
    const bucket = map.get(key);
    if (bucket) bucket.push(r.quality);
    else map.set(key, [r.quality]);
  }
  return [...map.entries()]
    .map(([manager, q]) => {
      const responses = q
        .map((x) => x.firstResponseMin)
        .filter((x): x is number => x != null);
      const grades: Record<QualityGrade, number> = { A: 0, B: 0, C: 0, D: 0 };
      for (const x of q) grades[x.grade]++;
      return {
        manager,
        dialogs: q.length,
        avgScore: Math.round(q.reduce((a, x) => a + x.score, 0) / q.length),
        avgFirstResponseMin: responses.length
          ? Math.round(responses.reduce((a, b) => a + b, 0) / responses.length)
          : null,
        waiting: q.filter((x) => x.waiting).length,
        grades,
      };
    })
    .sort((a, b) => b.avgScore - a.avgScore);
}
