import uuid
from datetime import datetime, timezone

from cobs.logic import mail as mail_module
from cobs.logic.mail_text import (
    DEFAULT_COMPLETION_BODY,
    PAYMENT_DETAILS_MARKER,
    confirmation_parts,
    confirmation_subject,
    format_deadline,
    render_completion,
    voting_parts,
    voting_subject,
    waitlisted_parts,
    waitlisted_subject,
)
from cobs.logic.secrets import encrypt_secret
from cobs.models.tournament import Tournament


def test_deadline_is_berlin_time():
    when = datetime(2026, 12, 29, 17, 4, tzinfo=timezone.utc)  # 18:04 Berlin
    assert format_deadline(when) == "29.12.2026, 18:04"


def test_confirmation_subject():
    when = datetime(2026, 12, 29, 17, 4, tzinfo=timezone.utc)
    assert confirmation_subject("Cube Open Potsdam 2027", when) == (
        "Cube Open Potsdam 2027 - bis 29.12.2026, 18:04 bestätigen"
    )


def test_confirmation_body_is_bilingual():
    text, html = confirmation_parts(
        tournament_name="Cube Open Potsdam 2027", username="Anna",
        url="http://x/confirm/1.a", deadline="29.12.2026, 18:04",
    )
    assert text.startswith("(English below)\n\nHallo Anna,")
    assert html.startswith(
        '<div style="font-family:sans-serif;font-size:14px;color:#1a1a1a;">\n<p>(English below)</p>'
    )
    assert "du bist noch nicht ganz für das Cube Open Potsdam 2027 angemeldet;" in text
    assert "- - - English - - -" in text
    assert "[ Anmeldung bestätigen ]" not in text
    assert "[ Confirm signup ]" not in text
    assert "http://x/confirm/1.a" in text and "http://x/confirm/1.a" in html
    assert 'style="color:#1d4ed8;text-decoration:underline">http://x/confirm/1.a</a>' in html
    assert "background:#1d4ed8" not in html
    assert "Sobald du vollständig angemeldet bist bekommst du eine Bestätigungsmail." in text


def test_completion_placeholders_and_unknown_left_literal():
    subject, text, _ = render_completion(
        "{event} - {name} - {unknown}",
        "Hallo {name}, {amount} bis {deadline} in {event} {url}",
        name="Anna", event="Cube Open", amount="20 €",
        deadline="04.01.2027, 18:04",
    )
    assert subject == "Cube Open - Anna - {unknown}"
    assert text == "Hallo Anna, 20 € bis 04.01.2027, 18:04 in Cube Open {url}"


def test_completion_html_escapes_and_autolinks():
    _, _, html = render_completion(
        "Subj", "Hallo {name}\nInfo: https://example.com/a?x=1&y=2<br>",
        name="<b>Anna</b>", event="E", amount="1", deadline="d",
    )
    assert "&lt;b&gt;Anna&lt;/b&gt;" in html
    assert '<a href="https://example.com/a?x=1&amp;y=2"' in html
    assert "https://example.com/a?x=1&amp;y=2" in html
    assert "<br>" in html
    assert "&lt;br&gt;" in html  # template's literal tag is escaped, never raw HTML


def test_default_completion_body_has_two_payment_details_markers():
    assert DEFAULT_COMPLETION_BODY.startswith("(English below)\n\nHallo {name},")
    assert DEFAULT_COMPLETION_BODY.count(PAYMENT_DETAILS_MARKER) == 2
    assert "Hallo {name}," in DEFAULT_COMPLETION_BODY
    assert "- - - English - - -" in DEFAULT_COMPLETION_BODY


def test_waitlisted_subject():
    assert waitlisted_subject("Cube Open Potsdam 2027") == "Cube Open Potsdam 2027 - Warteliste"


def test_waitlisted_body_is_bilingual_and_honest():
    text, html = waitlisted_parts("Cube Open Potsdam 2027", "Anna", 48)
    assert text.startswith("(English below)\n\nHallo Anna,")
    assert "(English below)" in html
    assert "Hallo Anna,\ndas Cube Open Potsdam 2027 ist aktuell voll, daher bist du auf der Warteliste." in text
    assert "Wichtig: Läuft dieser Bestätigungslink ab (nach 48h), ist dein Platz (auch auf der Warteliste) weg." in text
    assert "- - - English - - -" in text
    assert "Important: If that confirmation link expires (after 48h), your spot (also on the waiting list) is gone." in text
    assert "{expiry_hours}" not in text and "{timelimit}" not in text
    assert "http" not in text
    assert "Warteliste" in html and "nach 48h" in html


def test_voting_subject():
    assert voting_subject("Cube Open Potsdam 2027") == "Cube Open Potsdam 2027 - Cube voting"


def test_voting_body_is_bilingual_with_plain_url():
    url = "https://cobs.example/tournament/t1/vote"
    text, html = voting_parts("Cube Open Potsdam 2027", "Anna", url)
    assert text.startswith("(English below)\n\nHallo Anna,")
    assert "(English below)" in html
    assert "Hallo Anna,\ndu kannst jetzt abstimmen welche Cubes du (nicht) spielen möchtest: " + url in text
    assert "Wenn du nicht abstimmst bist du einfach Lückenfüller (gut für die anderen)." in text
    assert "- - - English - - -" in text
    assert "If you do not vote you will just fill open spots (good for everyone else)." in text
    assert f'<a href="{url}" style="color:#1d4ed8;text-decoration:underline">{url}</a>' in html
    assert "background:#1d4ed8" not in html
    assert "{" not in text and "{" not in html


async def test_send_waitlisted_passes_settings(monkeypatch):
    sent = []

    async def fake_send(account, message):
        sent.append((account, message))

    monkeypatch.setattr(mail_module, "_send", fake_send)
    tournament = Tournament(
        name="Cube Open Potsdam 2027",
        join_code="abc",
        mail_host="smtp.example.com",
        mail_port=465,
        mail_username="username@example.com",
        mail_password_enc=encrypt_secret("app-pw"),
        confirm_expiry_hours=48,
    )

    await mail_module.send_waitlisted(tournament, to="anna@example.com", username="Anna")

    assert len(sent) == 1
    account, message = sent[0]
    assert account.host == "smtp.example.com" and account.port == 465
    assert account.username == "username@example.com" and account.password == "app-pw"
    assert message.to == "anna@example.com"
    assert message.subject == "Cube Open Potsdam 2027 - Warteliste"
    assert "nach 48h" in message.text


async def test_send_voting_passes_settings(monkeypatch):
    sent = []

    async def fake_send(account, message):
        sent.append((account, message))

    monkeypatch.setattr(mail_module, "_send", fake_send)
    monkeypatch.setattr(mail_module.settings, "public_base_url", "https://cobs.example")
    tournament_id = uuid.UUID("11111111-1111-1111-1111-111111111111")
    tournament = Tournament(
        id=tournament_id,
        name="Cube Open Potsdam 2027",
        join_code="abc",
        mail_host="smtp.example.com",
        mail_port=465,
        mail_username="username@example.com",
        mail_password_enc=encrypt_secret("app-pw"),
    )

    await mail_module.send_voting(tournament, to="anna@example.com", username="Anna")

    assert len(sent) == 1
    account, message = sent[0]
    assert account.host == "smtp.example.com" and account.port == 465
    assert account.username == "username@example.com" and account.password == "app-pw"
    assert message.to == "anna@example.com"
    assert message.subject == "Cube Open Potsdam 2027 - Cube voting"
    url = f"https://cobs.example/tournament/{tournament_id}/vote"
    assert url in message.text and url in message.html
