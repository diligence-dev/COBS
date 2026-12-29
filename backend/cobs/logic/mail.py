from dataclasses import dataclass
from datetime import datetime
from email.message import EmailMessage

import aiosmtplib

from cobs.config import settings
from cobs.logic.mail_text import (
    completion_parts,
    completion_subject,
    confirmation_parts,
    confirmation_subject,
    format_deadline,
    waitlisted_parts,
    waitlisted_subject,
)
from cobs.logic.secrets import decrypt_secret
from cobs.models.tournament import Tournament


@dataclass
class MailAccount:
    host: str
    port: int
    username: str | None
    password: str | None


@dataclass
class Message:
    to: str
    subject: str
    text: str
    html: str


async def _send(account: MailAccount, message: Message) -> None:
    email = EmailMessage()
    email["From"] = account.username or ""
    email["To"] = message.to
    email["Subject"] = message.subject
    email.set_content(message.text)
    email.add_alternative(message.html, subtype="html")
    try:
        await aiosmtplib.send(
            email,
            hostname=account.host,
            port=account.port,
            username=account.username,
            password=account.password,
            use_tls=account.port == 465,
        )
    except (aiosmtplib.SMTPException, OSError) as exc:
        raise RuntimeError("mail could not be sent") from exc


def confirm_url(token: str) -> str:
    return f"{settings.public_base_url}/confirm/{token}"


async def send_confirmation(
    tournament: Tournament,
    *,
    to: str,
    username: str,
    token: str,
    expires_at: datetime,
) -> None:
    if not tournament.mail_configured:
        raise RuntimeError("tournament has no mail account")
    account = MailAccount(
        host=tournament.mail_host,
        port=tournament.mail_port or 587,
        username=tournament.mail_username or None,
        password=_decrypt_password(tournament.mail_password_enc),
    )
    deadline = format_deadline(expires_at)
    url = confirm_url(token)
    text, html = confirmation_parts(tournament.name, username, url, deadline)
    await _send(
        account,
        Message(
            to=to,
            subject=confirmation_subject(tournament.name, expires_at),
            text=text,
            html=html,
        ),
    )


async def send_completion(
    tournament: Tournament,
    *,
    to: str,
    username: str,
    pay_deadline: datetime | None = None,
) -> None:
    if not tournament.mail_configured:
        raise RuntimeError("tournament has no mail account")
    account = MailAccount(
        host=tournament.mail_host,
        port=tournament.mail_port or 587,
        username=tournament.mail_username or None,
        password=_decrypt_password(tournament.mail_password_enc),
    )
    url = f"{settings.public_base_url}/tournament/{tournament.id}"
    if pay_deadline is None:
        text, html = completion_parts(tournament.name, username, url)
    else:
        text, html = completion_parts(
            tournament.name,
            username,
            url,
            payment_de=tournament.payment_info_de,
            payment_en=tournament.payment_info_en,
            deadline=format_deadline(pay_deadline),
        )
    await _send(
        account,
        Message(
            to=to,
            subject=completion_subject(tournament.name),
            text=text,
            html=html,
        ),
    )


async def send_waitlisted(
    tournament: Tournament,
    *,
    to: str,
    username: str,
) -> None:
    if not tournament.mail_configured:
        raise RuntimeError("tournament has no mail account")
    account = MailAccount(
        host=tournament.mail_host,
        port=tournament.mail_port or 587,
        username=tournament.mail_username or None,
        password=_decrypt_password(tournament.mail_password_enc),
    )
    text, html = waitlisted_parts(tournament.name, username)
    await _send(
        account,
        Message(
            to=to,
            subject=waitlisted_subject(tournament.name),
            text=text,
            html=html,
        ),
    )


def _decrypt_password(password_enc: str | None) -> str | None:
    if not password_enc:
        return None
    return decrypt_secret(password_enc)
