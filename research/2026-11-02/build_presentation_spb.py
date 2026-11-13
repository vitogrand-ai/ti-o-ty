import sys,json,re,math,textwrap
from pathlib import Path
sys.stdout.reconfigure(encoding='utf-8')
ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT/'_lib'))
from pptx import Presentation
from pptx.util import Pt
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
import fitz

OUT=ROOT/'presentation_spb';OUT.mkdir(exist_ok=True)
D=json.loads((ROOT/'data.json').read_text(encoding='utf-8-sig'))
LOCAL=[c for c in D['companies'] if 'Санкт-Петербург' in c['city'] and c['id']!='TIO']
MAIN=[c for c in LOCAL if not c['status'].startswith('Кандидат')]
CAND=[c for c in LOCAL if c['status'].startswith('Кандидат')]
PRICES=[p for p in D['prices'] if p['city']=='Санкт-Петербург']
C={c['id']:c for c in D['companies']}
W,H=960,540
NAVY='18334A';TEAL='087F8C';AMBER='C57C22';BG='F2F5F7';WHITE='FFFFFF';INK='243A4A';MUTED='607482';LINE='D9E3E8';RED='A94C41'
PPT=Presentation();PPT.slide_width=Pt(W);PPT.slide_height=Pt(H)
PPT.core_properties.title='Ти-О-Ту — рынок и ценовая стратегия Санкт-Петербурга'
PPT.core_properties.subject='Санкт-Петербург; срез публичных источников 02.11.2026'
PPT.core_properties.author='Исследование публичных предложений'
pdfmetrics.registerFont(TTFont('ArialRU','C:/Windows/Fonts/arial.ttf'))
pdfmetrics.registerFont(TTFont('ArialRU-Bold','C:/Windows/Fonts/arialbd.ttf'))
PDFPATH=OUT/'Ти-О-Ту_Санкт-Петербург_презентация.pdf'
cv=canvas.Canvas(str(PDFPATH),pagesize=(W,H));cv.setTitle(PPT.core_properties.title)
SLIDES=[];USED={};RECORDS=[]

def rgb(h):return RGBColor.from_string(h)
def pcolor(h):return '#'+h
def source(label,url):
    if url not in USED:USED[url]=(len(USED)+1,label)
    return USED[url][0]

class Slide:
    def __init__(self,title,kicker='СТРАТЕГИЯ • САНКТ-ПЕТЕРБУРГ',dark=False,refs=None):
        self.title=title;self.dark=dark;self.refs=refs or [];self.elements=[]
        self.s=PPT.slides.add_slide(PPT.slide_layouts[6])
        self.s.background.fill.solid();self.s.background.fill.fore_color.rgb=rgb(NAVY if dark else BG)
        cv.setFillColor(pcolor(NAVY if dark else BG));cv.rect(0,0,W,H,fill=1,stroke=0)
        self.text(42,25,870,16,kicker,10,TEAL if not dark else '67CFD1',True)
        self.text(42,53,875,80,title,30,WHITE if dark else NAVY,True)
        SLIDES.append(self)
    def rect(self,x,y,w,h,color,radius=False):
        sh=self.s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE if radius else MSO_SHAPE.RECTANGLE,Pt(x),Pt(y),Pt(w),Pt(h))
        sh.fill.solid();sh.fill.fore_color.rgb=rgb(color);sh.line.fill.background()
        if radius:
            try:sh.adjustments[0]=.08
            except Exception:pass
        cv.setFillColor(pcolor(color))
        if radius:cv.roundRect(x,H-y-h,w,h,8,fill=1,stroke=0)
        else:cv.rect(x,H-y-h,w,h,fill=1,stroke=0)
    def text(self,x,y,w,h,text,size=19,color=INK,bold=False,url=None):
        text=str(text)
        font='ArialRU-Bold' if bold else 'ArialRU'
        lines=[]
        # Shared wrapping makes the PDF and editable PPTX use identical line breaks.
        for para in text.split('\n'):
            words=para.split(' ');line=''
            for word in words:
                trial=(line+' '+word).strip()
                if pdfmetrics.stringWidth(trial,font,size)<=w-4 or not line:line=trial
                else:lines.append(line);line=word
            lines.append(line)
        leading=size*1.22
        needed=len(lines)*leading
        if needed>h+2:
            raise ValueError(f'Text overflow slide {len(SLIDES)+1}: {text[:80]}: {needed:.0f}>{h}')
        box=self.s.shapes.add_textbox(Pt(x),Pt(y),Pt(w),Pt(h))
        tf=box.text_frame;tf.clear();tf.margin_left=tf.margin_right=tf.margin_top=tf.margin_bottom=0
        tf.word_wrap=False
        for i,line in enumerate(lines):
            pp=tf.paragraphs[0] if i==0 else tf.add_paragraph();pp.text=line;pp.space_before=Pt(0);pp.space_after=Pt(0);pp.line_spacing=Pt(leading)
            for run in pp.runs:
                run.font.name='Arial';run.font.size=Pt(size);run.font.bold=bold;run.font.color.rgb=rgb(color)
                if url:run.hyperlink.address=url
        cv.setFont(font,size);cv.setFillColor(pcolor(color))
        for i,line in enumerate(lines):cv.drawString(x,H-y-size-i*leading,line)
        if url:cv.linkURL(url,(x,H-y-h,x+w,H-y),relative=0,thickness=0)
        self.elements.append((x,y,w,h,text))
    def footer(self,note=''):
        self.rect(42,486,876,1,'355164' if self.dark else LINE)
        color='BBCBD5' if self.dark else MUTED
        if self.refs:
            xx=42
            for label,url in self.refs:
                idx=source(label,url);label2=f'[{idx}] {label}'
                tw=pdfmetrics.stringWidth(label2,'ArialRU',8.5)+18
                if xx+tw>920:raise ValueError('Footer sources too long')
                self.text(xx,495,tw,12,label2,8.5,color,url=url);xx+=tw
        else:self.text(42,495,800,12,'Срез исследования: 02.11.2026 • Только Санкт-Петербург',8.5,color)
        self.text(888,514,32,13,f'{len(SLIDES):02}',9,color,True)
        self.text(42,514,826,13,note or 'Факты, оценки и проекты цен разделены. Ссылки кликабельны; подробности — в заметках.',8.2,color)
        urls='\n'.join(f'{label}: {url}' for label,url in self.refs)
        self.s.notes_slide.notes_text_frame.text=f'{self.title}\n\nГеография: Санкт-Петербург. Дата исходного исследования: 02.11.2026. Это переработка ранее собранных данных, без нового обновления сайтов.\n\n{note}\n\nИсточники:\n{urls}'
        RECORDS.append({'slide':len(SLIDES),'title':self.title,'sources':[u for _,u in self.refs],'note':note})
        cv.showPage()

def cards(sl,items,y=143,height=260):
    n=len(items);gap=18;ww=(876-gap*(n-1))/n
    for i,(label,title,body) in enumerate(items):
        x=42+i*(ww+gap);sl.rect(x,y,ww,height,WHITE,True)
        sl.text(x+19,y+18,ww-38,26,label,12,TEAL,True)
        small=height<230
        sl.text(x+19,y+52,ww-38,78,title,23 if small else 27,NAVY,True)
        sl.text(x+19,y+(124 if small else 145),ww-38,height-(135 if small else 160),body,15 if small else 17,INK)

def table(sl,headers,rows,widths,y=140,rowh=47,fontsize=16):
    x0=42;sl.rect(x0,y,sum(widths),33,NAVY)
    xx=x0
    for h,ww in zip(headers,widths):sl.text(xx+10,y+7,ww-20,24,h,12,WHITE,True);xx+=ww
    yy=y+33
    for r,row in enumerate(rows):
        sl.rect(x0,yy,sum(widths),rowh,WHITE if r%2==0 else 'E9F0F3')
        xx=x0
        for val,ww in zip(row,widths):sl.text(xx+10,yy+9,ww-20,rowh-12,val,fontsize,INK);xx+=ww
        yy+=rowh
    return yy

TIO=[('Главная «Ти-О-Ту»','https://ti-o-ty.ru/'),('Чистка обуви','https://ti-o-ty.ru/himchistka-obuvi'),('Чистка кроссовок','https://ti-o-ty.ru/himchistka-krossovok')]
sl=Slide('Ти-О-Ту\nРынок и цены Санкт-Петербурга',dark=True)
sl.text(44,167,780,70,'Конкурентная среда, аудит предложения\nи проект ценовой стратегии',25,WHITE)
sl.rect(44,290,872,116,'25475D',True)
sl.text(65,311,830,75,'Фокус: понятный состав услуги → экономический минимум → проверка спроса',27,WHITE,True)
sl.text(44,438,830,24,'Управленческая презентация • данные исследования от 2 ноября 2026 года',15,'BBCBD5')
sl.footer('Проекты цен не являются утверждённым прайсом компании.')

sl=Slide('Три решения для руководства')
cards(sl,[('01 • ПРЕДЛОЖЕНИЕ','Один прайс','Устранить расхождения цен и условий доставки на собственном сайте.'),('02 • ЭКОНОМИКА','Считать минимум','Заполнить фактические затраты до запуска скидок и бесплатного курьера.'),('03 • ПОЗИЦИОНИРОВАНИЕ','Средний плюс','Проверить этот сценарий через смету, фотоотчёт и оплаченные пилоты.')],height=296)
sl.footer('Рекомендации аналитические. Оптимальная цена и фактическая прибыль пока не установлены.')

sl=Slide('Что вошло в петербургскую выборку')
cards(sl,[('ПУБЛИЧНЫЕ ПРЕДЛОЖЕНИЯ','27','Брендов и сервисов в основном локальном реестре.'),('ЦЕНОВЫЕ НАБЛЮДЕНИЯ','126','Строк цен из 19 компаний; разные составы и типы тарифов.'),('ТРЕБУЮТ ПРОВЕРКИ','20','Дополнительных кандидатов из справочников.')],height=255)
sl.text(44,419,870,52,'Поиск по всем 18 районам ≠ полный охват рынка. Работа организаций звонками и визитами не проверялась.',17,MUTED)
sl.footer('Санкт-Петербург в административных границах, включая Колпино и Кронштадт. Ленобласть исключена.')

sl=Slide('У «Ти-О-Ту» нет единой публичной цены',refs=TIO)
cards(sl,[('ГЛАВНАЯ','от 2 400 ₽','Базовый комплекс текстильной пары.'),('СТРАНИЦА ОБУВИ','1 500–2 000 ₽','Кроссовки из текстиля / сетки.'),('СТРАНИЦА КРОССОВОК','от 1 200 ₽','Общий вход; строки по материалам заполнены прочерками.')],height=252)
sl.rect(42,419,876,49,'E7D9C6',True);sl.text(58,430,844,34,'Действие: утвердить состав, единицу и одну версию тарифа.',20,NAVY,True)
sl.footer('Публикация подтверждена в исходном исследовании; какой тариф фактически действует, не установлено.')

sl=Slide('Конкуренция идёт за разные задачи клиента')
table(sl,['Задача','Примеры локальных предложений'],[
('Полный цикл ухода','Bonjour, Два Брата, 2S Lab, Алеганна, CleanStep'),
('Чистка и уход за кроссовками','SOLE FRESH, SneaknFresh, Чистотроник'),
('Восстановление и дорогие изделия','Династия, Bleach Saint-P, Герасим'),
('Сумки и локальный ремонт','Мобильный портной, Салонь, Реставратор'),
('Доступность и сеть приёма','Apetta, Prachka.com, Мастер Минутка, Май')],[290,586],rowh=56,fontsize=16)
sl.footer('Аналитическая группировка по опубликованному ассортименту. Не рейтинг качества или долей рынка.')

sl=Slide('Чистка обуви: открытые ценовые ориентиры',refs=[('SOLE FRESH СПб',C['SF']['url']),('2S Lab',C['2SL']['url']),('CleanStep',C['CS']['url']),('Edikon',C['EDI']['url'])])
table(sl,['Компания','Опубликованная цена','Какой продукт'],[
('Edikon','1 000–1 500 ₽','Чистка без покраски; единица не уточнена'),
('SOLE FRESH','2 500 ₽','Спортивная обувь из синтетики'),
('2S Lab','от 2 990 ₽*','Кроссовки / кеды, комплексная чистка'),
('CleanStep','от 3 300 ₽','Кроссовки; цена после осмотра')],[190,220,466],rowh=62,fontsize=16)
sl.text(44,431,870,43,'Это разные продукты. Из такой таблицы нельзя выводить рыночную медиану одинаковой услуги.',17,RED,True)
sl.footer('* 2S Lab: на главной «от», в подробном перечне без «от». Противоречие сохранено.')

sl=Slide('Реставрация: сравнивать нужно операции',refs=[('Ти-О-Ту','https://ti-o-ty.ru/pokraska-obuvi'),('2S Lab',C['2SL']['url']),('Династия',C['DIN']['url']),('CleanStep',C['CS']['url'])])
table(sl,['Компания','Цена','Состав / граница'],[
('Ти-О-Ту','от 1 500 ₽','Покраска кожаной обуви по странице услуги'),
('2S Lab','от 3 200 ₽','Полная покраска кожи / замши в один цвет'),
('CleanStep','от 4 000 ₽','Покраска обуви в один цвет'),
('Династия','от 4 000 ₽','Полное восстановление — более широкий комплекс')],[185,175,516],rowh=62,fontsize=16)
sl.text(44,431,870,43,'Подготовка, площадь, материалы и финиш должны быть выделены в одинаковой контрольной смете.',17,MUTED)
sl.footer('Разница входных цен сама по себе не доказывает возможность повышения тарифа «Ти-О-Ту».')

sl=Slide('Сумки: размер и подкладка меняют цену',refs=[('Мобильный портной',C['MP']['url']),('CleanStep',C['CS']['url']),('Алеганна',C['ALE']['url'])])
table(sl,['Компания','Цена','Что опубликовано'],[
('Алеганна','2 000 ₽','Чистка сумки; размер и состав уточнить'),
('Мобильный портной','4 500 ₽','Базовый уход средней сумки, без подкладки'),
('CleanStep','от 6 000 ₽','Чистка сумки M; размерную категорию уточнить'),
('Мобильный портной','11 200 ₽','Полное восстановление до 40 см: чистка, дефекты, цвет')],[210,170,496],rowh=62,fontsize=15)
sl.text(44,430,870,43,'Для «Ти-О-Ту»: единая размерная сетка + отдельные подкладка, урезы и фурнитура.',18,TEAL,True)
sl.footer('Это ориентиры разных комплексов. У Алеганны найдены расхождения между страницами прайса.')

sl=Slide('Бесплатный курьер уже есть у конкурентов',refs=[('Bonjour',C['BON']['url']),('Prachka.com',C['PRA']['url']),('Chisto Blisto',C['CB']['url']),('Ти-О-Ту',TIO[0][1])])
table(sl,['Сервис','Опубликованное условие'],[
('Bonjour','Бесплатно от 3 000 ₽'),
('Prachka.com','Бесплатно от 2 490 ₽; ниже порога — 490 ₽'),
('Chisto Blisto','Бесплатный забор и возврат от двух изделий'),
('Ти-О-Ту','Главная: от двух пар; внутренние страницы: без порога')],[235,641],rowh=55,fontsize=17)
sl.text(44,410,870,62,'Гипотеза для пилота: бесплатная доставка от 4 800 ₽ после скидок, в утверждённой зоне. Проверить стоимость обеих поездок.',19,TEAL,True)
sl.footer('Порог 4 800 ₽ — предложение для теста, не текущие условия компании и не доказанный экономический минимум.')

sl=Slide('Положение «Ти-О-Ту»: что известно, а что нет')
for x,y,label,body,color in [
 (42,142,'СИЛЬНЫЕ СТОРОНЫ ПРЕДЛОЖЕНИЯ','Широкий ассортимент, оценка по фото, курьер, согласование цены до работы.',TEAL),
 (489,142,'ПОДТВЕРЖДЁННЫЕ ПРОБЛЕМЫ САЙТА','Разные тарифы и доставка, прочерки в прайсе, неподтверждённые общие обещания.',RED),
 (42,307,'ВОЗМОЖНОСТИ — ГИПОТЕЗЫ','Пакеты нескольких пар, локальная реставрация, уход за сумками, партнёрский приём.',TEAL),
 (489,307,'РИСКИ — ОЦЕНКА','Убыток на доставке, переделки, сложная реставрация без учёта времени мастера.',AMBER)]:
    sl.rect(x,y,429,151,WHITE,True);sl.text(x+17,y+16,395,28,label,12,color,True);sl.text(x+17,y+53,395,91,body,18,INK)
sl.footer('Качество фактического исполнения, доли рынка и причины ухода клиентов не измерены.')

sl=Slide('Рекомендуемый сценарий: «средний плюс»')
cards(sl,[('МАССОВЫЙ','Ниже барьер','Стандартный продукт и самопривоз. Скидку должен компенсировать дополнительный вклад.'),('ОСНОВНОЙ ПИЛОТ','Средний плюс','Понятный состав, смета, фотоотчёт и доставка по экономически допустимому порогу.'),('СЛОЖНЫЕ ЗАКАЗЫ','Премиальный','Паспорт изделия, проба материала и цвета. Цена за труд и риск, а не за бренд.')],height=305)
sl.footer('Оптимальный сегмент — гипотеза для проверки. Публичных цен недостаточно для прогноза прибыли.')

sl=Slide('Проект цен: ориентиры для пилота')
table(sl,['Услуга','Гипотеза от','Граница предложения'],[
('Текстильная пара','2 400 ₽','Глубокая чистка + базовая защита'),
('Кожаная пара','2 700 ₽','Чистка и питание; без полной покраски'),
('Замшевая пара','2 900 ₽','Чистка и ворс; тонирование отдельно'),
('Покраска низкой пары','3 200 ₽','Чистая поверхность, исходный цвет, финиш'),
('Чистка сумки M','4 200 ₽','Макс. сторона >25–40 см, без подкладки')],[265,170,441],rowh=56,fontsize=16)
sl.footer('Проект из исследования. До публикации: подтвердить себестоимость, состав, срок и допустимость цены.')

sl=Slide('Пакеты: повышать вклад заказа')
table(sl,['Проект пакета','Цена','По отдельности','Состав'],[
('Две текстильные пары','4 600 ₽','4 800 ₽','Один забор и возврат'),
('Сезонные сапоги','5 000 ₽','5 300 ₽','Чистка кожаных сапог + профилактика'),
('Уход за сумкой M','5 600 ₽','6 000 ₽','Поверхность + доступная подкладка')],[255,125,145,351],rowh=77,fontsize=16)
sl.rect(42,428,876,43,'E7D9C6',True);sl.text(57,438,846,30,'Рентабельность пакетов не подтверждена: фактические затраты неизвестны.',18,NAVY,True)
sl.footer('Базовая защита уже включена в глубокую чистку: одну и ту же операцию повторно не продавать.')

sl=Slide('Цена начинается с экономики заказа')
sl.rect(42,141,876,93,NAVY,True)
sl.text(62,158,836,65,'Минимум: материалы + труд + логистика + накладные\nЗатем: комиссии, налоги, переделки и целевая маржа',23,WHITE,True)
cards(sl,[('НУЖНО ИЗМЕРИТЬ','Минуты мастера','И стоимость производительного часа со всеми начислениями.'),('НУЖНО УЧЕСТЬ','Обе поездки','Забор, возврат, отказы и повторную доставку.'),('НУЖНО ЗАПОЛНИТЬ','Фактические затраты','Без них невозможно подтвердить прибыль и минимальный тариф.')],y=254,height=213)
sl.footer('Финансовая модель уже подготовлена в Excel. Условные расчёты отделены от фактов компании.')

sl=Slide('TiO₂: обещание требует доказательств',refs=[('Аудит сайта',TIO[0][1]),('Исследование покрытия','https://pubmed.ncbi.nlm.nih.gov/36837027/'),('Проверка нубука','https://sltc.org/product/evaluation-of-self-cleaning-properties-of-leather-surface-with-tio2-nanoparticles/')])
sl.rect(42,141,420,296,WHITE,True);sl.rect(480,141,438,296,WHITE,True)
sl.text(61,160,382,30,'Что подтверждают исследования',18,TEAL,True)
sl.text(61,211,382,208,'Некоторые покрытия с TiO₂ дают эффект при заданных составе, материале и облучении.\n\nРезультаты не универсальны: для отдельных образцов нубука самоочистка не получена.',20,INK)
sl.text(499,160,400,30,'Что не доказано для «Ти-О-Ту»',18,RED,True)
sl.text(499,211,400,208,'Что конкретный процесс компании уничтожает бактерии и грибки, полностью удаляет запах и безопасен для любого материала.\n\nНужны состав и испытания процесса.',20,INK)
sl.footer('Научные данные относятся к исследованным материалам и режимам; не являются проверкой услуги компании.')

sl=Slide('План внедрения на 90 дней')
table(sl,['Период','Действия','Контроль результата'],[
('Дни 1–30','Единый прайс, смета, затраты, учёт курьера','Одна версия цен; хронометраж 20 операций'),
('Дни 31–60','Тест оффера, пакетов и ухода за сумками','30 пакетов; 10 сумок с учётом часов'),
('Дни 61–90','Пересчёт тарифов, анализ повторов, утверждение','Положительный вклад; соблюдение сроков')],[155,380,341],rowh=87,fontsize=17)
sl.footer('KPI — проектные цели пилота, не текущие показатели. При старте 02.11.2026: до 30.01.2027.')

sl=Slide('Что проверить перед утверждением прайса')
for i,(n,title,body) in enumerate([
 ('01','Одинаковая смета','Одинаковые материал, состав, единица, срок и доставка у 3–5 независимых мастерских.'),
 ('02','Прибыль на час','Ранжировать услуги по вкладу после всех затрат, а не по размеру чека.'),
 ('03','Спрос на новую цену','Проверить оплаченные заказы и отказы; не считать рост цены ростом прибыли.')]):
    y=145+i*103;sl.text(44,y,65,58,n,35,TEAL,True);sl.text(123,y+1,790,31,title,23,NAVY,True);sl.text(123,y+39,790,55,body,19,INK)
sl.footer('Строгие рыночные медианы в текущей выборке не рассчитаны: совместимость состава не подтверждена.')

sl=Slide('Решение: сначала сделать предложение управляемым',dark=True)
sl.text(44,158,860,118,'Единый состав услуги.\nИзвестный экономический минимум.\nПроверяемый результат для клиента.',31,WHITE,True)
sl.rect(44,320,872,121,'25475D',True)
sl.text(64,342,832,81,'Дальше — пилот «среднего плюса»\nи точечное развитие сумок и реставрации.',27,WHITE,True)
sl.footer('Все новые тарифы — проекты. Фактическая себестоимость и оптимальная цена пока не установлены.')

# Appendices retain only Saint Petersburg facts, including administrative satellite towns.
def local_address(c):
    ad=c['address']
    if c['id']=='CS':ad='Литейный пр., 58; Дальневосточный пр., 12к2'
    if c['id']=='SF':ad='Манежный пер., 19/40'
    return ad or 'Адрес в этой выборке не подтверждён'

for start in range(0,len(MAIN),7):
    part=MAIN[start:start+7]
    sl=Slide(f'Приложение • локальный реестр {start+1}–{start+len(part)}',kicker='ПРИЛОЖЕНИЕ • ПУБЛИЧНЫЕ ПРЕДЛОЖЕНИЯ')
    rows=[]
    for c in part:
        u=c['url'];idx=source(c['name'],u)
        price=[p for p in PRICES if p['company_id']==c['id']]
        status='Есть извлечённые цены' if price else 'Цена не извлечена'
        rows.append((f"[{idx}] {c['name']}",local_address(c),status))
    table(sl,['Компания / источник','Адреса в Петербурге','Статус цены'],rows,[286,395,195],rowh=43,fontsize=12.4)
    sl.refs=[(c['name'],c['url']) for c in part]
    # Many URLs are placed in notes, with source IDs resolving on the last slides.
    saved=sl.refs;sl.refs=[];sl.footer('Источники — по номерам в конце и прямыми ссылками в заметках слайда. Факт работы не проверен.')
    sl.s.notes_slide.notes_text_frame.text+='\n'+'\n'.join(c['name']+': '+c['url']+'\nСтатус: '+c['status'] for c in part)
    RECORDS[-1]['sources']=[c['url'] for c in part]

for start in range(0,len(CAND),10):
    part=CAND[start:start+10]
    sl=Slide(f'Приложение • кандидаты {start+1}–{start+len(part)}',kicker='ПРИЛОЖЕНИЕ • ТРЕБУЕТСЯ ДОПОЛНИТЕЛЬНАЯ ПРОВЕРКА')
    rows=[]
    for c in part:
        idx=source(c['name'],c['url'])
        rows.append((f"[{idx}] {c['name']}",c['district']))
    table(sl,['Карточка из справочника','Район'],rows,[646,230],rowh=29.5,fontsize=12.4)
    sl.footer('Не включены в основной конкурентный рейтинг: работа организации и полный набор услуг не подтверждены.')
    sl.s.notes_slide.notes_text_frame.text+='\n'+'\n'.join(c['name']+': '+c['url']+'\nАдрес: '+c['address'] for c in part)
    RECORDS[-1]['sources']=[c['url'] for c in part]

all_sources=sorted([(idx,label,url) for url,(idx,label) in USED.items()])
for start in range(0,len(all_sources),18):
    part=all_sources[start:start+18]
    sl=Slide(f'Источники {start+1}–{start+len(part)}',kicker='ПРИЛОЖЕНИЕ • ПРОИСХОЖДЕНИЕ ДАННЫХ')
    for i,(idx,label,url) in enumerate(part):
        col=i//9;row=i%9;x=42+col*447;y=141+row*35
        host=re.sub(r'^https?://','',url).split('/')[0]
        sl.text(x,y,429,18,f'[{idx}] {label}',12,TEAL,True,url=url)
        sl.text(x,y+18,429,15,host,9.3,MUTED,url=url)
    sl.footer('Нажмите на название источника. Дата исходной проверки — 02.11.2026; нового обновления сайтов не выполнялось.')
    sl.s.notes_slide.notes_text_frame.text+='\n'+'\n'.join(f'[{idx}] {label}: {url}' for idx,label,url in part)
    RECORDS[-1]['sources']=[u for _,_,u in part]

cv.save()
PPTPATH=OUT/'Ти-О-Ту_Санкт-Петербург_презентация.pptx'
PPT.save(PPTPATH)
doc=fitz.open(PDFPATH)
assert len(doc)==len(PPT.slides)
assert len(doc)==len(SLIDES)
assert all(page.get_text().strip() for page in doc)
preview_pages=[0,3,5,8,13,len(doc)-1]
from PIL import Image,ImageOps,ImageDraw
thumbs=[]
for pno in preview_pages:
    pix=doc[pno].get_pixmap(matrix=fitz.Matrix(1,1))
    img=Image.frombytes('RGB',[pix.width,pix.height],pix.samples)
    img.thumbnail((640,360))
    thumbs.append(img)
contact=Image.new('RGB',(1280,1080),'#d0d7dc')
for i,img in enumerate(thumbs):contact.paste(img,((i%2)*640,(i//2)*360))
contact.save(OUT/'preview_contact.png')
for pno in [3,5,13]:doc[pno].get_pixmap(matrix=fitz.Matrix(1.3,1.3)).save(OUT/f'preview_slide_{pno+1}.png')
validation={'slides':len(PPT.slides),'pdf_pages':len(doc),'main_competitors':len(MAIN),'candidate_records':len(CAND),'price_observations':len(PRICES),'source_links':len(USED),'scope':'Санкт-Петербург; Ленобласть и прочие регионы не включены','source_date':'2026-11-02','fresh_browsing':False,'shared_layout_overflow_checks':'passed','slide_index':RECORDS}
doc.close()
(OUT/'Проверка_и_источники.json').write_text(json.dumps(validation,ensure_ascii=False,indent=2),encoding='utf-8')
(OUT/'README.txt').write_text('Презентация только по Санкт-Петербургу. PPTX — редактируемый; PDF — для просмотра и пересылки. Исходный срез от02.11.2026, без повторного обновления сайтов. Источники кликабельны на слайдах и в заметках. Новые цены — проекты, не утверждённый прайс.\n',encoding='utf-8')
print(json.dumps({k:v for k,v in validation.items() if k!='slide_index'},ensure_ascii=False,indent=2))
