import { describe, expect, test } from "bun:test";
import {
  type ScoredMessage,
  TARGET_FIRST_RESPONSE_MIN,
  dialogOwner,
  firstResponsePoints,
  followUpPoints,
  scoreDialog,
  summarizeByManager,
  workingMinutesBetween,
} from "./dialogQuality";

/** Момент в МСК — рабочие часы приёма считаются в бизнес-таймзоне. */
const msk = (s: string) => new Date(`${s}+03:00`);

const IN = (at: string, text = "Здравствуйте, почистите кроссовки?") =>
  ({ direction: "IN", createdAt: msk(at), text }) satisfies ScoredMessage;

const OUT = (at: string, text: string, author = "Анна") =>
  ({
    direction: "OUT",
    createdAt: msk(at),
    text,
    author,
  }) satisfies ScoredMessage;

/** Содержательный ответ — чтобы фактор «содержательность» не искажал сумму. */
const LONG =
  "Здравствуйте! Да, чистим. Белые кожаные кроссовки — 2 800 ₽, срок 5–7 дней. Привозите на Лиговский, 48 или вызовите курьера.";

describe("workingMinutesBetween", () => {
  test("внутри рабочего дня — обычная разница", () => {
    expect(
      workingMinutesBetween(
        msk("2026-08-26T11:00:00"),
        msk("2026-08-26T11:25:00"),
      ),
    ).toBe(25);
  });

  test("ночь не штрафуем: с 23:40 до 10:20 в зачёт идут только 20 минут", () => {
    expect(
      workingMinutesBetween(
        msk("2026-08-25T23:40:00"),
        msk("2026-08-26T10:20:00"),
      ),
    ).toBe(20);
  });

  test("ожидание внутри ночи — ноль рабочих минут", () => {
    expect(
      workingMinutesBetween(
        msk("2026-08-26T01:00:00"),
        msk("2026-08-26T05:00:00"),
      ),
    ).toBe(0);
  });

  test("сутки ожидания — ровно один рабочий день (10 часов)", () => {
    expect(
      workingMinutesBetween(
        msk("2026-08-25T12:00:00"),
        msk("2026-08-26T12:00:00"),
      ),
    ).toBe(600);
  });

  test("конец рабочего дня режется по 20:00", () => {
    expect(
      workingMinutesBetween(
        msk("2026-08-26T19:30:00"),
        msk("2026-08-26T21:30:00"),
      ),
    ).toBe(30);
  });

  test("обратный порядок — ноль, а не отрицательное время", () => {
    expect(
      workingMinutesBetween(
        msk("2026-08-26T12:00:00"),
        msk("2026-08-26T11:00:00"),
      ),
    ).toBe(0);
  });

  test("брошенный полгода назад диалог обрезается потолком в две недели", () => {
    const mins = workingMinutesBetween(
      msk("2026-01-01T10:00:00"),
      msk("2026-08-26T10:00:00"),
    );
    expect(mins).toBe(14 * 600);
  });
});

describe("баллы по порогам", () => {
  test("в норматив — максимум, без ответа — ноль", () => {
    expect(firstResponsePoints(TARGET_FIRST_RESPONSE_MIN)).toBe(40);
    expect(firstResponsePoints(null)).toBe(0);
    expect(firstResponsePoints(600)).toBe(0);
  });

  test("отвечать было не на что — темп не штрафуем", () => {
    expect(followUpPoints(null)).toBe(20);
    expect(followUpPoints(400)).toBe(0);
  });
});

describe("scoreDialog", () => {
  test("быстрый содержательный диалог с доведением — оценка A", () => {
    const q = scoreDialog(
      [IN("2026-08-26T11:00:00"), OUT("2026-08-26T11:05:00", LONG)],
      { hasClient: true, progressed: true, closed: true },
    );
    expect(q.firstResponseMin).toBe(5);
    expect(q.grade).toBe("A");
    expect(q.waiting).toBe(false);
    expect(q.hints).toEqual([]);
  });

  test("ночная заявка не наказывает за ночь", () => {
    const q = scoreDialog(
      [IN("2026-08-25T23:40:00"), OUT("2026-08-26T10:10:00", LONG)],
      { hasClient: true, progressed: true, closed: true },
    );
    // 10 минут рабочего времени, а не 10 с половиной часов календарных
    expect(q.firstResponseMin).toBe(10);
    expect(q.grade).toBe("A");
  });

  test("клиент ждёт ответа прямо сейчас", () => {
    const q = scoreDialog(
      [
        IN("2026-08-26T11:00:00"),
        OUT("2026-08-26T11:05:00", LONG),
        IN("2026-08-26T12:00:00", "А со скидкой сколько?"),
      ],
      { hasClient: true, now: msk("2026-08-26T13:00:00") },
    );
    expect(q.waiting).toBe(true);
    expect(q.factors.find((f) => f.key === "unanswered")?.points).toBe(0);
    expect(q.hints).toContain(
      "Сейчас клиент ждёт ответа — вернитесь в диалог.",
    );
  });

  test("закрытый диалог с неотвеченным входящим не считается брошенным", () => {
    const q = scoreDialog(
      [
        IN("2026-08-26T11:00:00"),
        OUT("2026-08-26T11:05:00", LONG),
        IN("2026-08-26T12:00:00", "Спасибо!"),
      ],
      { hasClient: true, closed: true },
    );
    expect(q.waiting).toBe(false);
  });

  test("совсем без ответа — оценка D и подсказка", () => {
    const q = scoreDialog([IN("2026-08-26T11:00:00")], {});
    expect(q.firstResponseMin).toBeNull();
    expect(q.grade).toBe("D");
    expect(q.hints).toContain("На первое сообщение клиента никто не ответил.");
    expect(q.factors.find((f) => f.key === "substance")?.points).toBe(0);
  });

  test("медиана считается по ответам после первого", () => {
    const q = scoreDialog(
      [
        IN("2026-08-26T10:00:00"),
        OUT("2026-08-26T10:05:00", LONG),
        IN("2026-08-26T11:00:00", "А сумку возьмёте?"),
        OUT("2026-08-26T11:30:00", LONG),
        IN("2026-08-26T12:00:00", "Когда привозить?"),
        OUT("2026-08-26T12:10:00", LONG),
      ],
      { hasClient: true, closed: true },
    );
    expect(q.firstResponseMin).toBe(5);
    expect(q.medianResponseMin).toBe(20); // среднее из 30 и 10
  });

  test("односложные ответы срезают содержательность", () => {
    const q = scoreDialog(
      [IN("2026-08-26T11:00:00"), OUT("2026-08-26T11:02:00", "да")],
      { hasClient: true, closed: true },
    );
    expect(q.factors.find((f) => f.key === "substance")?.points).toBe(3);
    expect(q.hints.some((h) => h.includes("очень короткие"))).toBe(true);
  });

  test("диалог без карточки клиента теряет баллы за доведение", () => {
    const q = scoreDialog(
      [IN("2026-08-26T11:00:00"), OUT("2026-08-26T11:05:00", LONG)],
      { hasClient: false, progressed: false, closed: true },
    );
    expect(q.factors.find((f) => f.key === "progress")?.points).toBe(0);
    expect(q.hints).toContain(
      "Диалог не привязан к карточке клиента — история потеряется.",
    );
  });

  test("сообщения сортируются сами — порядок на входе не важен", () => {
    const q = scoreDialog(
      [OUT("2026-08-26T11:05:00", LONG), IN("2026-08-26T11:00:00")],
      { hasClient: true, closed: true },
    );
    expect(q.firstResponseMin).toBe(5);
  });

  test("сумма факторов равна итоговому баллу", () => {
    const q = scoreDialog(
      [IN("2026-08-26T11:00:00"), OUT("2026-08-26T11:40:00", LONG)],
      { hasClient: true, closed: true },
    );
    expect(q.factors.reduce((a, f) => a + f.points, 0)).toBe(q.score);
    expect(q.score).toBeLessThanOrEqual(100);
  });
});

describe("dialogOwner", () => {
  test("берётся автор последнего исходящего", () => {
    expect(
      dialogOwner([
        OUT("2026-08-26T11:05:00", LONG, "Анна"),
        OUT("2026-08-26T12:05:00", LONG, "Пётр"),
        IN("2026-08-26T13:00:00"),
      ]),
    ).toBe("Пётр");
  });

  test("исходящих не было — автора нет", () => {
    expect(dialogOwner([IN("2026-08-26T11:00:00")])).toBeNull();
  });
});

describe("summarizeByManager", () => {
  test("сводит диалоги по сотрудникам и сортирует по баллу", () => {
    const fast = scoreDialog(
      [IN("2026-08-26T11:00:00"), OUT("2026-08-26T11:05:00", LONG)],
      { hasClient: true, progressed: true, closed: true },
    );
    const slow = scoreDialog([IN("2026-08-26T11:00:00")], {});

    const rows = summarizeByManager([
      { manager: "Анна", quality: fast },
      { manager: "Пётр", quality: slow },
      { manager: null, quality: slow },
    ]);

    expect(rows[0]?.manager).toBe("Анна");
    expect(rows[0]?.grades.A).toBe(1);
    expect(rows[0]?.avgFirstResponseMin).toBe(5);
    // Диалог без исходящих не приписан никому и виден отдельной строкой
    expect(rows.map((r) => r.manager)).toContain("Не определён");
    // Без ответа — средней скорости нет, а не ноль минут
    expect(
      rows.find((r) => r.manager === "Пётр")?.avgFirstResponseMin,
    ).toBeNull();
    expect(rows.find((r) => r.manager === "Пётр")?.waiting).toBe(1);
  });
});
