from datetime import datetime, timezone

from cobs.logic.mail_text import (
    completion_parts,
    confirmation_parts,
    confirmation_subject,
    format_deadline,
)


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
