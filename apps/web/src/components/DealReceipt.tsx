/**
 * Квитанция-договор — печатный бланк по образцу заказчика
 * (data/Доработка 2/Квитанция_договор_Образец_—_пустой_лист.docx).
 *
 * Позиции группируются по изделию: у каждой вещи своя таблица услуг и свой
 * итог, как в бумажном бланке. Ниже — расчёт, условия оказания услуг
 * и поля подписей при приёмке и выдаче.
 * Печать/PDF — window.print(), стили печати в styles.css (.doc-print-area).
 */
import { createPortal } from "react-dom";
import { downloadPdfSheet } from "../lib/pdfExport";
import { QrCode } from "./QrCode";
import { toast } from "../lib/toast";
import { downloadDocSheet } from "../lib/docExport";
import { date, money, num, rublesInWords } from "../lib/format";
import { useSettings } from "../lib/queries";
import type { Deal, DealItem } from "../lib/types";

interface Company {
  name?: string;
  /** Юрлицо для документов: «ИП Дерипаско Василий Евгеньевич» */
  legalName?: string;
  phone?: string;
  email?: string;
  address?: string;
  inn?: string;
  director?: string;
}

/** Реквизиты из бумажного бланка — подставляются, если не заданы в настройках */
const FALLBACK = {
  name: "Химчистка «Ти-О-Ту»",
  legalName: "ИП Дерипаско Василий Евгеньевич",
  inn: "780538689469",
  address: "г. Санкт-Петербург, Лиговский пр. 48, лит. З",
  phone: "+7 931 228-68-78",
  email: "ti-o-ty@mail.ru",
  director: "Дерипаско Василий Евгеньевич",
};

/** Группа услуг по одному изделию */
interface ItemGroup {
  key: string;
  name: string;
  color: string;
  brand: string;
  rows: DealItem[];
  total: number;
}

function groupByProduct(items: DealItem[]): ItemGroup[] {
  const groups = new Map<string, ItemGroup>();
  for (const it of items) {
    const name = it.itemName ?? "";
    const color = it.itemColor ?? "";
    const brand = it.itemBrand ?? "";
    const key = `${name}|${color}|${brand}`;
    const g = groups.get(key) ?? {
      key,
      name,
      color,
      brand,
      rows: [],
      total: 0,
    };
    g.rows.push(it);
    g.total += it.lineTotal;
    groups.set(key, g);
  }
  return [...groups.values()];
}

export function DealReceipt({
  deal,
  paid,
  onClose,
}: {
  deal: Deal;
  paid: number;
  onClose: () => void;
}) {
  const settings = useSettings();
  const s = (settings.data?.company ?? {}) as Company;
  const co = {
    name: s.name || FALLBACK.name,
    legalName: s.legalName || FALLBACK.legalName,
    inn: s.inn || FALLBACK.inn,
    address: s.address || FALLBACK.address,
    phone: s.phone || FALLBACK.phone,
    email: s.email || FALLBACK.email,
    director: s.director || FALLBACK.director,
  };

  const items = deal.items ?? [];
  const groups = groupByProduct(items);
  const subtotal = items.reduce((acc, i) => acc + i.lineTotal, 0);
  const delivery = deal.deliveryCost ?? 0;
  const pickup = deal.pickupCost ?? 0;
  const due = Math.max(0, deal.amount - paid);
  const discountPct =
    subtotal > 0 && deal.discount > 0
      ? Math.round((deal.discount / subtotal) * 100)
      : 0;

  // Портал в body: печатная область не должна зависеть от overflow модалки
  return createPortal(
    <div className="doc-print-root fixed inset-0 z-[60] overflow-y-auto bg-ink-950/70">
      {/* Тулбар (не печатается) */}
      <div className="no-print sticky top-0 z-10 flex items-center justify-between gap-3 bg-ink-900 px-4 py-3 text-white">
        <p className="text-sm font-semibold">
          Квитанция-договор № {deal.number}
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            className="btn-ghost text-white/80"
            onClick={onClose}
          >
            Закрыть
          </button>
          <button
            type="button"
            className="btn border border-white/30 bg-transparent text-white hover:bg-white/10"
            onClick={() => {
              void downloadDocSheet(`Квитанция-договор №${deal.number}`);
            }}
          >
            ⬇ Word
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={() => window.print()}
          >
            Печать
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={() =>
              void downloadPdfSheet(`Квитанция №${deal.number}`).catch(() =>
                toast("Не удалось создать PDF. Повторите скачивание.", "error"),
              )
            }
          >
            Скачать PDF
          </button>
        </div>
      </div>

      {/* Лист A4. data-doc-compact: выгрузка в Word ужимается под один лист
          (доработка 8, п. 2) — на экране и в печати бланк прежний */}
      <div
        data-doc-compact=""
        className="doc-print-area receipt mx-auto my-6 w-[210mm] max-w-[95%] bg-white px-[12mm] py-[10mm] shadow-float"
      >
        {/* ── Шапка ── */}
        <header className="rc-head">
          <div className="rc-brand">
            <img src="/logo-mark.png" alt="" className="rc-logo" />
            <div>
              <p className="rc-co">{co.name}</p>
              <p className="rc-co-sub">
                {co.legalName} · ИНН {co.inn}
              </p>
            </div>
          </div>
          {deal.publicToken && (
            <QrCode
              size={88}
              value={`${window.location.origin}/o/${deal.publicToken}`}
              label="Квитанция, статус и бонусы по заказу"
            />
          )}
          <div className="rc-no">
            <p className="rc-no-label">Квитанция-договор</p>
            <p className="rc-no-value">№ {deal.number}</p>
            <p className="rc-no-date">от {date(deal.createdAt)}</p>
          </div>
        </header>

        <div className="rc-parties">
          <div className="rc-party">
            <span className="rc-cap">Заказчик</span>
            <p className="rc-party-name">{deal.client?.name ?? "—"}</p>
            <p className="rc-party-line">
              Телефон: {deal.client?.phone ?? "—"}
            </p>
          </div>
          <div className="rc-party">
            <span className="rc-cap">Исполнитель</span>
            <p className="rc-party-name">{co.legalName}</p>
            <p className="rc-party-line">{co.address}</p>
            <p className="rc-party-line">
              {co.phone} · {co.email}
            </p>
          </div>
        </div>

        {/* ── Изделия с услугами ── */}
        {groups.length === 0 ? (
          <p className="rc-empty">{deal.title}</p>
        ) : (
          groups.map((g, gi) => (
            <section className="rc-item" key={g.key}>
              <div className="rc-item-head">
                <span className="rc-item-n">{gi + 1}</span>
                <div className="rc-item-fields">
                  <span>
                    <b>Изделие:</b> {g.name || "—"}
                  </span>
                  <span>
                    <b>Цвет:</b> {g.color || "—"}
                  </span>
                  <span>
                    <b>Бренд:</b> {g.brand || "—"}
                  </span>
                </div>
              </div>

              <table className="rc-table">
                <thead>
                  <tr>
                    <th className="rc-l">Услуга</th>
                    <th className="rc-l">Примечание</th>
                    <th>Кол-во</th>
                    <th className="rc-r">Цена</th>
                    <th className="rc-r">Сумма</th>
                  </tr>
                </thead>
                <tbody>
                  {g.rows.map((r) => (
                    <tr key={r.id}>
                      <td>
                        {r.product?.category?.name && (
                          <span className="rc-cat">
                            {r.product.category.name}
                          </span>
                        )}
                        {r.product?.name ?? "—"}
                      </td>
                      <td className="rc-note">{r.note ?? ""}</td>
                      <td className="rc-c">
                        {num(r.quantity)}
                        {r.product?.unit ? ` ${r.product.unit}` : ""}
                      </td>
                      <td className="rc-r">{money(r.price)}</td>
                      <td className="rc-r rc-strong">{money(r.lineTotal)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={4} className="rc-r">
                      Итого по изделию
                    </td>
                    <td className="rc-r rc-strong">{money(g.total)}</td>
                  </tr>
                </tfoot>
              </table>
            </section>
          ))
        )}

        {/* ── Сроки и расчёт ── */}
        <div className="rc-money">
          <div className="rc-terms-order">
            <span className="rc-cap">Сроки и выдача</span>
            <p>
              Дата готовности:{" "}
              <b>{deal.readyAt ? date(deal.readyAt) : "согласуется"}</b>
            </p>
            {deal.deliveryType && (
              <p>
                Доставка: <b>{deal.deliveryType}</b>
                {deal.deliveryAt ? `, ${date(deal.deliveryAt)}` : ""}
              </p>
            )}
            {deal.pickupAt && (
              <p>
                Вывоз: <b>{date(deal.pickupAt)}</b>
              </p>
            )}
            {deal.paymentType && (
              <p>
                Способ оплаты: <b>{deal.paymentType}</b>
              </p>
            )}
            {deal.notes && (
              <p className="rc-params">
                <b>Примечания:</b> {deal.notes}
              </p>
            )}
          </div>

          <div className="rc-total">
            <div className="rc-total-row">
              <span>Сумма заказа</span>
              <span>{money(subtotal || deal.amount)}</span>
            </div>
            {deal.discount > 0 && (
              <div className="rc-total-row">
                <span>Скидка{discountPct ? ` ${discountPct}%` : ""}</span>
                <span>−{money(deal.discount)}</span>
              </div>
            )}
            <div className="rc-total-row rc-total-grand">
              <span>Итого</span>
              <span>{money(deal.amount)}</span>
            </div>
            {/* Работа курьера в сумму заказа не входит — оплачивается отдельно */}
            {pickup > 0 && (
              <div className="rc-total-row">
                <span>Вывоз курьером (отдельно)</span>
                <span>{money(pickup)}</span>
              </div>
            )}
            {delivery > 0 && (
              <div className="rc-total-row">
                <span>Доставка курьером (отдельно)</span>
                <span>{money(delivery)}</span>
              </div>
            )}
            <div className="rc-total-row">
              <span>Оплачено</span>
              <span>{money(paid)}</span>
            </div>
            <div className="rc-total-row rc-total-due">
              <span>К доплате</span>
              <span>{money(due)}</span>
            </div>
          </div>
        </div>

        <p className="rc-words">
          Итого к оплате: <b>{rublesInWords(deal.amount)}</b>
        </p>

        {/* ── Условия ── */}
        <section className="rc-conditions">
          <h2 className="rc-h2">Условия оказания услуг</h2>
          {/* В Word условия уезжают в две колонки — иначе бланк не влезает
              на один лист; на экране список остаётся в одну колонку */}
          <ol data-doc-cols="2">
            <li>
              Химчистка, покраска и ремонт осуществляются Исполнителем по
              заданию Заказчика.
            </li>
            <li>
              Заказчик подтверждает, что Исполнитель не несёт ответственности за
              возможные негативные последствия чистки изделия, не имеющего
              маркировки или имеющего неполную маркировку (срыв красителя,
              усадка, раздублирование ткани и подкладочного материала, окрас и
              прочие дефекты, не зависящие от Исполнителя); в данном случае
              претензии не принимаются, риски ненадлежащего результата услуг
              несёт Заказчик. Факт отсутствия или неполноты маркировки
              отражается в разделе «Примечания» настоящей квитанции-договора.
            </li>
            <li>
              Исполнитель предупреждает, что пятна от крови, краски,
              растительных масел, лекарств, духов, дезодорантов, вина с
              добавками красителя, жировые и застывшие пятна, закреплённые
              самостоятельной чисткой в домашних условиях, плохо поддаются
              выведению. Изделия с такими пятнами принимаются без гарантии
              пятновыведения.
            </li>
            <li>
              Неустранимые дефекты: пятна ржавчины, чернил, потосолевые и
              потожировые пятна (желтизна), покрасы после стирки, желтизна и
              серость подкладки вследствие интенсивного трения, выгар ткани,
              вытирание волокон с нарушением структуры, молевые повреждения и
              пиллингование, полосы от изгиба, разводы от воды и стирки, свал,
              усадка и скатанность пуха, пера и синтепона, покрас пуха и пера
              внутри изделия. Претензии не принимаются.
            </li>
            <li>
              При сильном износе и ветхости изделия Исполнитель не отвечает за
              возможные механические повреждения в процессе обработки. При
              наличии искусственных материалов, комбинированных вставок,
              несъёмной фурнитуры и декоративных элементов, запрещённых к
              химчистке, Исполнитель не отвечает за сохранение их целостности и
              товарного вида изделия.
            </li>
            <li>
              Все претензии к качеству услуг предъявляются Заказчиком в момент
              принятия результата при выдаче заказа; в последующем претензии не
              принимаются (ст. 29 Закона «О защите прав потребителей»).
            </li>
            <li>
              Срок бесплатного хранения вещи после выполнения заказа — 10 дней.
              За хранение свыше 10 дней Заказчик по требованию Исполнителя
              вносит плату в размере 3% от стоимости услуг по настоящей
              квитанции-договору за каждый просроченный день.
            </li>
            <li>
              При неявке Заказчика за вещью Исполнитель вправе, письменно
              предупредив его по e-mail, SMS или в мессенджере, по истечении 2
              месяцев со дня предупреждения: продать вещь, внеся вырученную
              сумму за вычетом расходов по хранению в депозит согласно ст. 327
              ГК РФ, либо утилизировать её без возмещения стоимости.
            </li>
            <li>
              Возможна надбавка за сложность обработки — сильное загрязнение,
              трудновыводимые пятна (кровь, масло, мазут). Размер надбавки
              определяется Исполнителем: от 20% до 50%.
            </li>
            <li>
              Возможна задержка выдачи заказа исходя из сложности технологии
              обработки, но не более чем на 10 дней, без привлечения Исполнителя
              к ответственности.
            </li>
            <li>
              К заказу приложено фото изделия до начала работы: фото до чистки,
              фото дефектов и нюансов изделия.
            </li>
            <li>
              Заказчик соглашается с тем, что принадлежащие ему изделия могут
              быть размещены на официальных страницах Исполнителя в рекламных
              целях.
            </li>
            <li>
              Гарантийный срок на услуги по ремонту и покраске и на
              использованные материалы — 30 (тридцать) дней с момента получения
              изделия. Гарантия не распространяется на механические повреждения,
              возникшие в процессе эксплуатации.
            </li>
            <li>
              Заказчик в соответствии со ст. 9 ФЗ от 27.07.2006 № 152-ФЗ «О
              персональных данных» даёт согласие химчистке обуви «Ти-О-Ту» на
              обработку персональных данных: фамилия, имя, отчество (при
              наличии), адрес электронной почты, номер контактного телефона.
              Клиент согласен на получение уведомлений о готовности заказов.
            </li>
          </ol>

          <p className="rc-consent">
            Согласие Заказчика с условиями подтверждается любым из способов:
            личное подписание квитанции-договора; направление скан-образа (фото)
            подписанной квитанции на {co.email} или на {co.phone} (в том числе в
            WhatsApp); направление текстового сообщения, содержащего согласие с
            существенными условиями — наименованием, стоимостью и сроком
            оказания услуг, наименованием и количеством изделий; оплата в
            размере стоимости услуг, отражённой в квитанции-договоре, — в этом
            случае факт оплаты приравнивается к подписанию.
          </p>
        </section>

        {/* ── Подписи при приёмке ── */}
        <section className="rc-sign">
          <div className="rc-sign-col">
            <p className="rc-sign-title">
              С условиями договора ознакомлен и согласен
            </p>
            <div className="rc-sign-line" />
            <p className="rc-sign-cap">
              подпись / {deal.client?.name ?? "Заказчик"}
            </p>
          </div>
          <div className="rc-sign-col">
            <p className="rc-sign-title">Заказ принял</p>
            <div className="rc-sign-line" />
            {/* Приёмку ведёт администратор смены, а не ИП — по правкам заказчика */}
            <p className="rc-sign-cap">подпись / сотрудник {co.name}</p>
          </div>
        </section>

        {/* ── Выдача заказа ── */}
        <section className="rc-issue">
          <h2 className="rc-h2">Информация о выполнении заказа</h2>
          <p className="rc-issue-text">
            Качество услуги, сохранность и целостность изделия проверил. Заказ №{" "}
            {deal.number} получил, претензий к качеству работы не имею.
          </p>
          <div className="rc-sign">
            <div className="rc-sign-col">
              <p className="rc-sign-title">Дата выдачи: __________________</p>
              <div className="rc-sign-line" />
              <p className="rc-sign-cap">
                подпись / {deal.client?.name ?? "Заказчик"}
              </p>
            </div>
            <div className="rc-sign-col">
              <p className="rc-sign-title">Заказ выдал</p>
              <div className="rc-sign-line" />
              <p className="rc-sign-cap">подпись / сотрудник {co.name}</p>
            </div>
          </div>
        </section>

        <footer className="rc-foot">
          <img src="/logo-wordmark.png" alt="" className="rc-foot-logo" />
          <span>
            {co.address} · {co.phone} · ti-o-ty.ru
          </span>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
