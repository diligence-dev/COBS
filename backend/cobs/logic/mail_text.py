from html import escape
from datetime import datetime
from zoneinfo import ZoneInfo

_TZ = ZoneInfo("Europe/Berlin")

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


def completion_subject(tournament_name: str) -> str:
    return f"{tournament_name} - Anmeldung vollständig"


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


def completion_parts(
    tournament_name: str,
    username: str,
    url: str,
    payment_de: str | None = None,
    payment_en: str | None = None,
    deadline: str | None = None,
) -> tuple[str, str]:
    de_payment = (
        f"{payment_de}\nBitte zahl bis zum {deadline}.\n"
        if payment_de is not None and deadline is not None
        else ""
    )
    en_payment = (
        f"{payment_en}\nPlease pay by {deadline}.\n"
        if payment_en is not None and deadline is not None
        else ""
    )
    de_payment_html = (
        f"<p>{payment_de}<br>\nBitte zahl bis zum {deadline}.</p>\n"
        if payment_de is not None and deadline is not None
        else ""
    )
    en_payment_html = (
        f"<p>{payment_en}<br>\nPlease pay by {deadline}.</p>\n"
        if payment_en is not None and deadline is not None
        else ""
    )
    text = (
        f"Hallo {username},\n"
        f"deine Anmeldung zum {tournament_name} ist vollständig, "
        "schön, dass du dabei bist!!\n"
        f"Turnierseite: {url}\n"
        "Dort kannst du zu gegebener Zeit (wir schreiben dir eine Mail) voten welche\n"
        "Cubes du spielen möchtest, und dort wirst du auch beim Event\n"
        "- Fotos von deinem Draft-Pool hochladen\n"
        "- seatings, pairings, standings sehen\n"
        "- Ergebnisse eintragen.\n"
        f"{de_payment}"
        "\n"
        "- - - English - - -\n"
        "\n"
        f"Hi {username},\n"
        f"your signup for {tournament_name} is complete, so cool to have you!!\n"
        f"tournament page: {url}\n"
        "There you'll in due time (we'll let you know via mail) be able to vote which\n"
        "cubes you want to play, and there you will also during the event\n"
        "- upload draft pool photos\n"
        "- see seatings, pairings, standings\n"
        "- enter results.\n"
        f"{en_payment}"
    )
    html = (
        f'<div style="{_DIV_STYLE}">\n'
        f"<p>Hallo {escape(username)},<br>\n"
        f"deine Anmeldung zum {escape(tournament_name)} ist vollständig, "
        "schön, dass du dabei bist!!</p>\n"
        f'<p><a href="{escape(url)}" style="{_BUTTON_STYLE}">Turnierseite</a></p>\n'
        "<p>Dort kannst du zu gegebener Zeit (wir schreiben dir eine Mail) "
        "voten welche Cubes du spielen möchtest, und dort wirst du auch beim Event</p>\n"
        "<ul>\n"
        "<li>Fotos von deinem Draft-Pool hochladen</li>\n"
        "<li>seatings, pairings, standings sehen</li>\n"
        "<li>Ergebnisse eintragen.</li>\n"
        "</ul>\n"
        f"{de_payment_html}"
        "<p>- - - English - - -</p>\n"
        f"<p>Hi {escape(username)},<br>\n"
        f"your signup for {escape(tournament_name)} is complete, so cool to have you!!</p>\n"
        f'<p><a href="{escape(url)}" style="{_BUTTON_STYLE}">tournament page</a></p>\n'
        "<p>There you'll in due time (we'll let you know via mail) be able to vote "
        "which cubes you want to play, and there you will also during the event</p>\n"
        "<ul>\n"
        "<li>upload draft pool photos</li>\n"
        "<li>see seatings, pairings, standings</li>\n"
        "<li>enter results.</li>\n"
        "</ul>\n"
        f"{en_payment_html}"
        "</div>"
    )
    return text, html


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
