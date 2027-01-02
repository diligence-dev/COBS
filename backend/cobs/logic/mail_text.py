import re
from html import escape
from datetime import datetime
from zoneinfo import ZoneInfo

_TZ = ZoneInfo("Europe/Berlin")
_PLACEHOLDER_RE = re.compile(r"\{(\w+)\}")
_URL_RE = re.compile(r'https?://[^\s<>"]+')

_DIV_STYLE = "font-family:sans-serif;font-size:14px;color:#1a1a1a;"

DEFAULT_COMPLETION_SUBJECT = "{event} - Anmeldung vollständig"
PAYMENT_DETAILS_MARKER = "{payment_details}"
DEFAULT_COMPLETION_BODY = """(English below)

Hallo {name},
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
    return f"{tournament_name} - Warteliste"


def voting_subject(tournament_name: str) -> str:
    return f"{tournament_name} - Cube voting"


WAITLISTED_BODY = """(English below)

Hallo {name},
das {event} ist aktuell voll, daher bist du auf der Warteliste.
Sobald ein Platz frei wird bekommst du eine Mail mit Bestätigungslink - darüber kannst du dir dann deinen Platz sichern.
Wichtig: Läuft dieser Bestätigungslink ab (nach {expiry_hours}h), ist dein Platz (auch auf der Warteliste) weg.

- - - English - - -

Hi {name},
the {event} is currently full, so you are on the waiting list.
As soon as a seat opens up you will get a mail with a confirmation link - click it to secure your spot.
Important: If that confirmation link expires (after {expiry_hours}h), your spot (also on the waiting list) is gone."""

VOTING_BODY = """(English below)

Hallo {name},
du kannst jetzt abstimmen welche Cubes du (nicht) spielen möchtest: {url}
Wenn du nicht abstimmst bist du einfach Lückenfüller (gut für die anderen).

- - - English - - -

Hi {name},
you can now vote which cubes you (do not) want to play: {url}
If you do not vote you will just fill open spots (good for everyone else)."""


def confirmation_parts(
    tournament_name: str, username: str, url: str, deadline: str
) -> tuple[str, str]:
    text = (
        "(English below)\n"
        "\n"
        f"Hallo {username},\n"
        f"du bist noch nicht ganz für das {tournament_name} angemeldet;\n"
        "bitte bestätige deine Anmeldung hier:\n"
        "\n"
        f"{url}\n"
        f"(Link läuft am {deadline} ab)\n"
        "\n"
        "Sobald du vollständig angemeldet bist bekommst du eine Bestätigungsmail.\n"
        "\n"
        "- - - English - - -\n"
        "\n"
        f"Hi {username},\n"
        f"you are not quite registered for the {tournament_name}, yet;\n"
        "please confirm your registration here:\n"
        "\n"
        f"{url}\n"
        f"(link expires on {deadline})\n"
        "\n"
        "Once you are fully signed up you will get a confirmation mail.\n"
    )
    html = (
        f'<div style="{_DIV_STYLE}">\n'
        "<p>(English below)</p>\n"
        f"<p>Hallo {escape(username)},<br>\n"
        f"du bist noch nicht ganz für das {escape(tournament_name)} angemeldet;<br>\n"
        "bitte bestätige deine Anmeldung hier:</p>\n"
        f'<p><a href="{escape(url)}" style="color:#1d4ed8;text-decoration:underline">{escape(url)}</a></p>\n'
        f"<p>(Link läuft am {deadline} ab)</p>\n"
        "<p>Sobald du vollständig angemeldet bist bekommst du eine Bestätigungsmail.</p>\n"
        "<p>- - - English - - -</p>\n"
        f"<p>Hi {escape(username)},<br>\n"
        f"you are not quite registered for the {escape(tournament_name)}, yet;<br>\n"
        "please confirm your registration here:</p>\n"
        f'<p><a href="{escape(url)}" style="color:#1d4ed8;text-decoration:underline">{escape(url)}</a></p>\n'
        f"<p>(link expires on {deadline})</p>\n"
        "<p>Once you are fully signed up you will get a confirmation mail.</p>\n"
        "</div>"
    )
    return text, html


def _substitute(template: str, values: dict[str, str]) -> str:
    return _PLACEHOLDER_RE.sub(
        lambda match: values[match.group(1)]
        if match.group(1) in values
        else match.group(0),
        template,
    )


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


def waitlisted_parts(
    tournament_name: str, username: str, expiry_hours: int
) -> tuple[str, str]:
    values = {
        "name": username,
        "event": tournament_name,
        "expiry_hours": str(expiry_hours),
    }
    text = _substitute(WAITLISTED_BODY, values)
    return text, _completion_html(text)


def voting_parts(
    tournament_name: str, username: str, url: str
) -> tuple[str, str]:
    values = {"name": username, "event": tournament_name, "url": url}
    text = _substitute(VOTING_BODY, values)
    return text, _completion_html(text)
