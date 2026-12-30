import re
from html import escape
from datetime import datetime
from zoneinfo import ZoneInfo

_TZ = ZoneInfo("Europe/Berlin")
_PLACEHOLDER_RE = re.compile(r"\{(name|event|amount|deadline)\}")
_URL_RE = re.compile(r'https?://[^\s<>"]+')

_BUTTON_STYLE = (
    "display:inline-block;padding:12px 24px;background:#1d4ed8;"
    "color:#ffffff;text-decoration:none;border-radius:6px;"
)
_DIV_STYLE = "font-family:sans-serif;font-size:14px;color:#1a1a1a;"

DEFAULT_COMPLETION_SUBJECT = "{event} - Anmeldung vollständig"
PAYMENT_DETAILS_MARKER = "{payment_details}"
DEFAULT_COMPLETION_BODY = """Hallo {name},
du bist für's {event} registriert, schön, dass du dabei bist!!
Bitte leiste deinen finanziellen Beitrag ({amount}) am besten jetzt gleich, damit du es nicht vergessen kannst, aber spätestens bis {deadline} an:

{payment_details}

Sobald du deine Cube-Präferenzen angeben kannst schicken wir dir eine weitere Mail.

Viele Grüße vom
Orga Team

- - - English - - -

Hello {name},
You are signed up for the {event}, so cool to have you!!
Please pay your contribution ({amount}) ideally right now, so you cannot forget, but not later than {deadline} to:

{payment_details}

As soon as you can submit your cube preferences we'll send you another mail.

Best,
orga team"""


def format_deadline(expires_at: datetime) -> str:
    return expires_at.astimezone(_TZ).strftime("%d.%m.%Y, %H:%M")


def confirmation_subject(tournament_name: str, expires_at: datetime) -> str:
    return f"{tournament_name} - bis {format_deadline(expires_at)} bestätigen"


def waitlisted_subject(tournament_name: str) -> str:
    return f"{tournament_name} - Anmeldung auf der Warteliste"


def confirmation_parts(
    tournament_name: str, username: str, url: str, deadline: str
) -> tuple[str, str]:
    text = (
        f"Hallo {username},\n"
        f"du bist noch nicht ganz für das {tournament_name} angemeldet;\n"
        "bitte bestätige deine Anmeldung hier:\n"
        "\n"
        "        [ Anmeldung bestätigen ]\n"
        f"        {url}\n"
        f"        (Link läuft am {deadline} ab)\n"
        "\n"
        "Sobald du vollständig angemeldet bist bekommst du eine Bestätigungsmail.\n"
        "\n"
        "- - - English - - -\n"
        "\n"
        f"Hi {username},\n"
        f"you are not quite registered for the {tournament_name}, yet;\n"
        "please confirm your registration here:\n"
        "\n"
        "        [ Confirm signup ]\n"
        f"        {url}\n"
        f"        (link expires on {deadline})\n"
        "\n"
        "Once you are fully signed up you will get a confirmation mail.\n"
    )
    html = (
        f'<div style="{_DIV_STYLE}">\n'
        f"<p>Hallo {escape(username)},<br>\n"
        f"du bist noch nicht ganz für das {escape(tournament_name)} angemeldet;<br>\n"
        "bitte bestätige deine Anmeldung hier:</p>\n"
        f'<p><a href="{escape(url)}" style="{_BUTTON_STYLE}">Anmeldung bestätigen</a></p>\n'
        f"<p>(Link läuft am {deadline} ab)</p>\n"
        "<p>Sobald du vollständig angemeldet bist bekommst du eine Bestätigungsmail.</p>\n"
        "<p>- - - English - - -</p>\n"
        f"<p>Hi {escape(username)},<br>\n"
        f"you are not quite registered for the {escape(tournament_name)}, yet;<br>\n"
        "please confirm your registration here:</p>\n"
        f'<p><a href="{escape(url)}" style="{_BUTTON_STYLE}">Confirm signup</a></p>\n'
        f"<p>(link expires on {deadline})</p>\n"
        "<p>Once you are fully signed up you will get a confirmation mail.</p>\n"
        "</div>"
    )
    return text, html


def _substitute(template: str, values: dict[str, str]) -> str:
    return _PLACEHOLDER_RE.sub(lambda match: values[match.group(1)], template)


def _completion_html(body: str) -> str:
    parts: list[str] = []
    pos = 0
    for match in _URL_RE.finditer(body):
        parts.append(escape(body[pos:match.start()]))
        url = match.group(0)
        link = url.rstrip(".,;:!?")
        href = escape(link, quote=True)
        parts.append(
            f'<a href="{href}" style="color:#1d4ed8;text-decoration:underline">{href}</a>'
        )
        parts.append(escape(url[len(link):]))
        pos = match.end()
    parts.append(escape(body[pos:]))
    inner = "".join(parts).replace("\n", "<br>")
    return f'<div style="{_DIV_STYLE}">{inner}</div>'


def render_completion(
    subject_template: str,
    body_template: str,
    *,
    name: str,
    event: str,
    amount: str,
    deadline: str,
) -> tuple[str, str, str]:
    values = {"name": name, "event": event, "amount": amount, "deadline": deadline}
    subject = _substitute(subject_template, values)
    text = _substitute(body_template, values)
    return subject, text, _completion_html(text)


def waitlisted_parts(tournament_name: str, username: str) -> tuple[str, str]:
    text = (
        f"Hallo {username},\n"
        f"wir haben deine Anmeldung für das {tournament_name} erhalten.\n"
        "Das Turnier ist gerade voll, deshalb bist du auf der Warteliste.\n"
        "Sobald ein Platz frei wird, bekommst du eine Mail mit einem Bestätigungslink - "
        "nur damit ist dein Platz sicher.\n"
        "Wichtig: Läuft dieser Bestätigungslink ab, wird deine Anmeldung vollständig gelöscht. "
        "Du müsstest dich dann neu anmelden und landest am Ende der Warteliste.\n"
        "\n"
        "- - - English - - -\n"
        "\n"
        f"Hi {username},\n"
        f"we received your signup for the {tournament_name}.\n"
        "The tournament is currently full, so you are on the waiting list.\n"
        "As soon as a seat opens up you will get a mail with a confirmation link - "
        "only with that your spot is secured.\n"
        "Important: If that confirmation link expires, your signup is deleted entirely. "
        "You would have to sign up again and would land at the end of the waiting list.\n"
    )
    html = (
        f'<div style="{_DIV_STYLE}">\n'
        f"<p>Hallo {username},<br>\n"
        f"wir haben deine Anmeldung für das {tournament_name} erhalten.<br>\n"
        "Das Turnier ist gerade voll, deshalb bist du auf der Warteliste.<br>\n"
        "Sobald ein Platz frei wird, bekommst du eine Mail mit einem Bestätigungslink - "
        "nur damit ist dein Platz sicher.<br>\n"
        "Wichtig: Läuft dieser Bestätigungslink ab, wird deine Anmeldung vollständig gelöscht. "
        "Du müsstest dich dann neu anmelden und landest am Ende der Warteliste.</p>\n"
        "<p>- - - English - - -</p>\n"
        f"<p>Hi {username},<br>\n"
        f"we received your signup for the {tournament_name}.<br>\n"
        "The tournament is currently full, so you are on the waiting list.<br>\n"
        "As soon as a seat opens up you will get a mail with a confirmation link - "
        "only with that your spot is secured.<br>\n"
        "Important: If that confirmation link expires, your signup is deleted entirely. "
        "You would have to sign up again and would land at the end of the waiting list.</p>\n"
        "</div>"
    )
    return text, html
