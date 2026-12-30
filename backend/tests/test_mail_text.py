from datetime import datetime, timezone

from cobs.logic import mail as mail_module
from cobs.logic.mail_text import (
    DEFAULT_COMPLETION_BODY,
    PAYMENT_DETAILS_MARKER,
    confirmation_parts,
    confirmation_subject,
    format_deadline,
    render_completion,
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
    assert "du bist noch nicht ganz für das Cube Open Potsdam 2027 angemeldet;" in text
    assert "- - - English - - -" in text
    assert "you are not quite registered for the Cube Open Potsdam 2027, yet;" in text
    assert "http://x/confirm/1.a" in text and "http://x/confirm/1.a" in html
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
    assert DEFAULT_COMPLETION_BODY.count(PAYMENT_DETAILS_MARKER) == 2
    assert "Hallo {name}," in DEFAULT_COMPLETION_BODY
    assert "- - - English - - -" in DEFAULT_COMPLETION_BODY


def test_waitlisted_subject():
    assert waitlisted_subject("Cube Open Potsdam 2027") == (
        "Cube Open Potsdam 2027 - Anmeldung auf der Warteliste"
    )


def test_waitlisted_body_is_bilingual_and_honest():
    text, html = waitlisted_parts("Cube Open Potsdam 2027", "Anna")
    assert "wir haben deine Anmeldung für das Cube Open Potsdam 2027 erhalten." in text
    assert "deshalb bist du auf der Warteliste." in text
    assert "- - - English - - -" in text
    assert "so you are on the waiting list." in text
    assert "Läuft dieser Bestätigungslink ab, wird deine Anmeldung vollständig gelöscht." in text
    assert "If that confirmation link expires, your signup is deleted entirely." in text
    assert "http" not in text  # no link in this mail
    assert "Warteliste" in html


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
    )

    await mail_module.send_waitlisted(tournament, to="anna@example.com", username="Anna")

    assert len(sent) == 1
    account, message = sent[0]
    assert account.host == "smtp.example.com" and account.port == 465
    assert account.username == "username@example.com" and account.password == "app-pw"
    assert message.to == "anna@example.com"
    assert message.subject == "Cube Open Potsdam 2027 - Anmeldung auf der Warteliste"
