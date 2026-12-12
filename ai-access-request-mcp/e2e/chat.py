"""Driving the chat page as a person would. The browser test and the screenshots share it."""

import re
import time
from dataclasses import dataclass

from playwright.sync_api import Locator, Page, expect

REPLY_TIMEOUT_MS = 60_000
# Permit can take a few seconds to bring an approval to the PDP.
PDP_SYNC_SECONDS = 30


@dataclass(frozen=True)
class Answer:
    """What the agent did for one message: its tool cards and its last text."""

    tools: list[tuple[str, bool]]
    text: str


def sign_in(page: Page, base_url: str, username: str) -> None:
    """Opens the page and signs in with the persona button."""
    page.goto(base_url)
    page.locator(f'.persona[data-user="{username}"]').click()
    expect(page.locator("#who-name")).to_have_text(username)
    expect(page.locator("#send")).to_be_enabled()


def ask(page: Page, message: str) -> Answer:
    """Sends a message and waits for the agent's answer."""
    thread = page.locator("#thread")
    answered = int(thread.get_attribute("data-answered") or 0)
    cards_before = page.locator(".tool-card").count()
    page.locator("#message").fill(message)
    page.locator("#send").click()
    expect(thread).to_have_attribute("data-answered", str(answered + 1), timeout=REPLY_TIMEOUT_MS)
    cards = page.locator(".tool-card")
    tools = [
        (card_name(cards.nth(i)), "denied" in (cards.nth(i).get_attribute("class") or ""))
        for i in range(cards_before, cards.count())
    ]
    return Answer(tools, page.locator(".bubble.assistant p").last.inner_text())


def card_name(card: Locator) -> str:
    """The tool name on a tool card."""
    return card.locator(".tool-name").inner_text()


def ask_until(page: Page, message: str, pattern: str) -> Answer:
    """Asks again until the answer matches, while Permit brings a change to the PDP."""
    deadline = time.monotonic() + PDP_SYNC_SECONDS
    while True:
        answer = ask(page, message)
        if re.search(pattern, answer.text) or time.monotonic() > deadline:
            return answer
        time.sleep(2)
