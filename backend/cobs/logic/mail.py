import logging
import uuid
from dataclasses import dataclass
from datetime import datetime
from email.message import EmailMessage
from email.utils import formatdate, make_msgid

import aiosmtplib

from cobs.config import settings
from cobs.logic.mail_text import (
    DEFAULT_COMPLETION_BODY,
    DEFAULT_COMPLETION_SUBJECT,
    confirmation_parts,
    confirmation_subject,
    format_deadline,
    render_completion,
    voting_parts,
    voting_subject,
    waitlisted_parts,
    waitlisted_subject,
)
from cobs.logic.secrets import decrypt_secret
from cobs.models.tournament import Tournament

logger = logging.getLogger(__name__)

# A hanging mail server must not hold a join request (and its database
# connection) for long.
SEND_TIMEOUT_SECONDS = 10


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
    # Not every server adds these, and a mail without them looks like spam.
    email["Date"] = formatdate(usegmt=True)
    email["Message-ID"] = make_msgid(domain=(account.username or "").rpartition("@")[2] or None)
    email.set_content(message.text)
    email.add_alternative(message.html, subtype="html")
    implicit_tls = account.port == 465
    try:
        await aiosmtplib.send(
            email,
            # Exactly this one recipient, whatever the To header parses to.
            recipients=[message.to],
            hostname=account.host,
            port=account.port,
            username=account.username,
            password=account.password,
            use_tls=implicit_tls,
            # Never hand the password to a server that offers no encryption;
            # an account without login (local Mailpit) may stay plain.
            start_tls=None if implicit_tls or not account.password else True,
            timeout=SEND_TIMEOUT_SECONDS,
        )
    except (aiosmtplib.SMTPException, OSError, ValueError) as exc:
        # The reason for the organizer, without the recipient's address.
        code = getattr(exc, "code", None)
        logger.warning(
            "mail via %s:%s could not be sent: %s%s",
            account.host, account.port, type(exc).__name__,
            f" (SMTP {code})" if code else "",
        )
        raise RuntimeError("mail could not be sent") from exc


def confirm_url(token: str) -> str:
    return f"{settings.public_base_url}/confirm/{token}"


def voting_url(tournament_id: uuid.UUID) -> str:
    return f"{settings.public_base_url}/tournament/{tournament_id}/vote"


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
    amount: str,
    pay_deadline: datetime,
) -> None:
    if not tournament.mail_configured:
        raise RuntimeError("tournament has no mail account")
    account = MailAccount(
        host=tournament.mail_host,
        port=tournament.mail_port or 587,
        username=tournament.mail_username or None,
        password=_decrypt_password(tournament.mail_password_enc),
    )
    subject, text, html = render_completion(
        tournament.completion_subject or DEFAULT_COMPLETION_SUBJECT,
        tournament.completion_body or DEFAULT_COMPLETION_BODY,
        name=username,
        event=tournament.name,
        amount=amount,
        deadline=format_deadline(pay_deadline),
    )
    await _send(
        account,
        Message(
            to=to,
            subject=subject,
            text=text,
            html=html,
        ),
    )


async def try_send_completion(
    tournament: Tournament,
    *,
    to: str,
    username: str,
    amount: str,
    pay_deadline: datetime,
) -> None:
    """After the response: the player is registered whether or not this mail leaves."""
    try:
        await send_completion(
            tournament,
            to=to,
            username=username,
            amount=amount,
            pay_deadline=pay_deadline,
        )
    except Exception as exc:
        # Not the traceback: SMTP errors can quote the recipient's address.
        logger.warning("completion mail could not be sent: %s", type(exc).__name__)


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
    text, html = waitlisted_parts(
        tournament.name, username, tournament.confirm_expiry_hours
    )
    await _send(
        account,
        Message(
            to=to,
            subject=waitlisted_subject(tournament.name),
            text=text,
            html=html,
        ),
    )


async def send_voting(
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
    text, html = voting_parts(tournament.name, username, voting_url(tournament.id))
    await _send(
        account,
        Message(
            to=to,
            subject=voting_subject(tournament.name),
            text=text,
            html=html,
        ),
    )


async def try_send_voting(
    tournament: Tournament,
    *,
    to: str,
    username: str,
) -> None:
    try:
        await send_voting(tournament, to=to, username=username)
    except Exception as exc:
        logger.warning("voting mail could not be sent: %s", type(exc).__name__)


async def try_send_new_player_mails(
    tournament: Tournament,
    *,
    to: str,
    username: str,
    amount: str,
    pay_deadline: datetime | None,
    voting: bool,
) -> None:
    if pay_deadline is not None:
        await try_send_completion(
            tournament,
            to=to,
            username=username,
            amount=amount,
            pay_deadline=pay_deadline,
        )
    if voting:
        await try_send_voting(tournament, to=to, username=username)


def _decrypt_password(password_enc: str | None) -> str | None:
    if not password_enc:
        return None
    try:
        return decrypt_secret(password_enc)
    except ValueError as exc:
        # COBS_SECRET_KEY changed since the password was stored.
        logger.warning("stored mail password cannot be decrypted; save it again")
        raise RuntimeError("mail password cannot be decrypted") from exc
