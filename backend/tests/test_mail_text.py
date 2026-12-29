from datetime import datetime, timezone

from cobs.logic import mail as mail_module
from cobs.logic.mail_text import (
    completion_parts,
    confirmation_parts,
    confirmation_subject,
    format_deadline,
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


def test_completion_body_lists_what_the_page_offers():
    text, _ = completion_parts(
        tournament_name="Cube Open Potsdam 2027", username="Anna",
        url="http://x/tournament/abc",
    )
    assert "deine Anmeldung zum Cube Open Potsdam 2027 ist vollständig" in text
    assert "Ergebnisse eintragen." in text
    assert "- upload draft pool photos" in text


def test_completion_payment_block_is_bilingual_and_dated():
    text, html = completion_parts(
        "Cube Open Potsdam 2027", "Anna", "http://x/tournament/abc",
        payment_de="Überweise 10€ an den Verein.", payment_en="Transfer 10 EUR to the club.",
        deadline="04.01.2027, 18:04",
    )
    de_block = text.split("- - - English - - -")[0]
    en_block = text.split("- - - English - - -")[1]
    assert "Überweise 10€ an den Verein." in de_block
    assert "Bitte zahl bis zum 04.01.2027, 18:04." in de_block
    assert "Transfer 10 EUR to the club." in en_block
    assert "Please pay by 04.01.2027, 18:04." in en_block
    assert "Bitte zahl bis zum" in html


def test_completion_without_payment_is_unchanged():
    text, html = completion_parts(
        tournament_name="Cube Open Potsdam 2027", username="Anna",
        url="http://x/tournament/abc",
    )
    assert "Bitte zahl" not in text and "Please pay" not in text
    assert "Bitte zahl" not in html and "Please pay" not in html
    assert "http://x/tournament/abc" in text and "http://x/tournament/abc" in html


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
