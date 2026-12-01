"""Текст згоди на обробку персональних даних (DG-09, DG-10). Нова редакція = нова версія.

Зміна версії записується в журнал аудиту (CONFIG_CHANGE) під час розгортання; після входу користувач,
який приймав стару версію, бачить нову (UC-03 AC2).
"""

from datetime import UTC, datetime

CURRENT_VERSION = "1.1"  # 1.1 (S-57, S-59): назва пристрою й час входів; менше полів особистого запису
PUBLISHED_AT = datetime(2026, 12, 1, tzinfo=UTC)

TEXTS = {
    "1.0": """Згода на обробку персональних даних — GEDH (навчальний проєкт, демонстраційна версія)

1. Хто обробляє. Команда навчального проєкту GEDH (група ОІ-34). Контакт — через форму на сайті.
2. Які дані. ПІБ, e-mail, країна, організація, посада, мета використання, документ про працевлаштування
   (якщо ви його додали), записи цієї згоди (версія, час, IP-адреса).
3. Навіщо. Щоб створити й перевірити ваш обліковий запис і надати доступ до даних платформи.
   Підстава — виконання умов користування (GDPR ст. 6(1)(b)); ця згода фіксує ваше волевиявлення.
4. Скільки зберігаємо. Дані облікового запису — поки він активний і ще 30 днів, потім анонімізація.
   Документ — до рішення адміністратора і ще 30 днів. Записи згоди — строк облікового запису і ще 3 роки
   (доказ наданої згоди, GDPR ст. 7(1)).
5. Де зберігаємо. Сервери в ЄС (Франкфурт). Персональні дані не передаються третім особам; поштовий
   сервіс отримує лише вашу адресу й текст сповіщення.
6. Ваші права. Переглядати й виправляти свої дані, отримати їх копію, відкликати згоду або видалити
   обліковий запис — у профілі. Відкликання згоди означає видалення облікового запису.
""",
    "1.1": """Згода на обробку персональних даних — GEDH (навчальний проєкт, демонстраційна версія)

1. Хто обробляє. Команда навчального проєкту GEDH (група ОІ-34). Контакт — через форму на сайті.
2. Які дані. Нікнейм, e-mail, країна; ПІБ — за бажанням. Лише якщо ви подаєтесь як представник
   організації — ПІБ, організація, посада, мета й документ про працевлаштування (якщо ви його додали).
   Записи цієї згоди (версія, час, IP-адреса), входи (час, результат і назва пристрою, наприклад
   «Windows 11 · Chrome», без IP-адреси).
3. Навіщо. Щоб створити ваш обліковий запис, перевірити належність до організації (якщо ви її вказали) і
   надати доступ до даних платформи. Підстава — виконання умов користування (GDPR ст. 6(1)(b)); ця згода
   фіксує ваше волевиявлення.
4. Скільки зберігаємо. Реєстрацію без підтвердження пошти стираємо через добу. Дані облікового запису —
   поки він активний і ще 30 днів, потім анонімізація. Документ — до рішення адміністратора і ще 30
   днів. Записи згоди — строк облікового запису і ще 3 роки (доказ наданої згоди, GDPR ст. 7(1)). Назва
   пристрою — до завершення входу і ще 30 днів: за нею ви бачите свої входи й можете завершити чужий.
5. Де зберігаємо. Сервери в ЄС (Франкфурт). Персональні дані не передаються третім особам; поштовий
   сервіс отримує лише вашу адресу й текст сповіщення.
6. Ваші права. Переглядати й виправляти свої дані, отримати їх копію, відкликати згоду або видалити
   обліковий запис — у профілі. Відкликання згоди означає видалення облікового запису.
""",
}


# Довідковий переклад тієї самої версії для англійського інтерфейсу (S-46); чинний — український текст.
TEXTS_EN = {
    "1.0": """Consent to personal data processing — GEDH (educational project, demo version)

1. Who processes it. The GEDH educational project team (group OI-34). Contact: the form on the
   website.
2. What data. Full name, e-mail, country, organisation, position, purpose of use, a document
   confirming employment (if you attached one), records of this consent (version, time, IP address).
3. Why. To create and verify your account and give you access to the platform data. The legal basis
   is performance of the terms of use (GDPR Art. 6(1)(b)); this consent records your expression of
   will.
4. How long we keep it. Account data is kept while the account is active and for 30 more days, then
   anonymised. The document is kept until the administrator decides and for 30 more days. Consent
   records are kept for the account lifetime and 3 more years (proof of consent, GDPR Art. 7(1)).
5. Where it is stored. Servers in the EU (Frankfurt). Personal data is not passed to third parties;
   the mail service receives only your address and the notification text.
6. Your rights. View and correct your data, get a copy of it, withdraw consent or delete the account
   in your profile. Withdrawing consent means deleting the account.
""",
    "1.1": """Consent to personal data processing — GEDH (educational project, demo version)

1. Who processes it. The GEDH educational project team (group OI-34). Contact: the form on the website.
2. What data. Nickname, e-mail, country; full name is optional. Only if you apply as a representative of
   an organisation: full name, organisation, position, purpose and a document confirming employment (if
   you attached one). Records of this consent (version, time, IP address), sign-ins (time, result and
   device name, for example “Windows 11 · Chrome”, without the IP address).
3. Why. To create your account, check that you belong to the organisation (if you named one) and give
   you access to the platform data. The legal basis is performance of the terms of use (GDPR Art.
   6(1)(b)); this consent records your expression of will.
4. How long we keep it. A registration without e-mail confirmation is erased after one day. Account data
   is kept while the account is active and for 30 more days, then anonymised. The document is kept until
   the administrator decides and for 30 more days. Consent records are kept for the account lifetime and
   3 more years (proof of consent, GDPR Art. 7(1)). The device name is kept until the sign-in ends and
   for 30 more days: it lets you see your sign-ins and close someone else’s.
5. Where it is stored. Servers in the EU (Frankfurt). Personal data is not passed to third parties; the
   mail service receives only your address and the notification text.
6. Your rights. View and correct your data, get a copy of it, withdraw consent or delete the account in
   your profile. Withdrawing consent means deleting the account.
""",
}


def current_text() -> str:
    return TEXTS[CURRENT_VERSION]


def current_text_en() -> str | None:
    return TEXTS_EN.get(CURRENT_VERSION)
