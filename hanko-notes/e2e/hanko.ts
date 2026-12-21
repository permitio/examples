/**
 * Signs a persona in through the local Hanko of the Compose `local-hanko` profile, as a user does:
 * email, then the passcode Hanko mails, which the test reads from Mailpit's API. No real mailbox
 * and no Hanko Cloud account.
 */
import { expect, type Locator, type Page } from '@playwright/test';

const MAILPIT_URL = `http://localhost:${process.env['MAILPIT_PORT'] ?? '8025'}`;

interface MailpitMessage {
  ID: string;
  Subject: string;
}

async function messagesTo(email: string): Promise<MailpitMessage[]> {
  const query = encodeURIComponent(`to:${email}`);
  const response = await fetch(`${MAILPIT_URL}/api/v1/search?query=${query}`);
  if (!response.ok) {
    throw new Error(
      `Mailpit's search answered ${response.status} at ${MAILPIT_URL}. ` +
        'Is the Compose stack up with the local-hanko profile?',
    );
  }
  return ((await response.json()) as { messages: MailpitMessage[] }).messages;
}

/** The six-digit code of the first passcode email to `email` that is not in `seen`. */
async function newPasscode(email: string, seen: Set<string>): Promise<string> {
  let code: string | undefined;
  await expect
    .poll(
      async () => {
        const message = (await messagesTo(email)).find(({ ID }) => !seen.has(ID));
        code = message === undefined ? undefined : /\b(\d{6})\b/.exec(message.Subject)?.[1];
        return code;
      },
      { message: `Hanko's passcode email to ${email} in Mailpit`, timeout: 15_000 },
    )
    .toBeDefined();
  if (code === undefined) throw new Error(`No passcode email to ${email}.`);
  return code;
}

async function submitEmailAndPasscode(page: Page, email: string): Promise<void> {
  const seen = new Set((await messagesTo(email)).map(({ ID }) => ID));
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Enter passcode' })).toBeVisible();
  const code = await newPasscode(email, seen);
  await page.getByRole('textbox', { name: 'passcode-digit-1' }).click();
  await page.keyboard.type(code);
  // Hanko then offers to create a passkey; the test signs in with email codes only.
  await expect(page.getByRole('heading', { name: 'Create a passkey' })).toBeVisible();
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(page).toHaveURL(/\/notes$/);
}

/** Records the name of every state the Hanko elements on `page` show, in `window.hankoStates`. */
async function recordHankoStates(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const states: string[] = [];
    Object.assign(window, { hankoStates: states });
    document.addEventListener('hanko-after-state-change', (event) => {
      const detail = (event as CustomEvent<{ state?: { name?: string } }>).detail;
      states.push(detail.state?.name ?? '');
    });
  });
}

async function timesShown(page: Page, state: string): Promise<number> {
  return page.evaluate(
    (name) =>
      ((window as { hankoStates?: string[] }).hankoStates ?? []).filter((s) => s === name).length,
    state,
  );
}

/**
 * Runs `start` and waits until the Hanko flow it starts (`login`, `registration` or `profile`) is
 * ready. A Hanko element announces a new flow's first state twice: when it renders it, and again
 * 500 ms later, which renders it once more and undoes what was typed or clicked in between.
 */
async function startFlow(page: Page, flow: string, start: () => Promise<unknown>): Promise<void> {
  const state = `${flow}_init`;
  const before = await timesShown(page, state);
  await start();
  await expect
    .poll(() => timesShown(page, state), { message: `Hanko's ${flow} flow to settle` })
    .toBe(before + 2);
}

/** Creates the Hanko account of `email` and signs in with it; the app then syncs it to Permit. */
export async function signUp(page: Page, email: string): Promise<void> {
  await recordHankoStates(page);
  await startFlow(page, 'login', () => page.goto('/auth/login'));
  await startFlow(page, 'registration', () =>
    page.getByRole('button', { name: 'Create account' }).click(),
  );
  await expect(page.getByRole('heading', { name: 'Create account' })).toBeVisible();
  await submitEmailAndPasscode(page, email);
}

/** Signs in with the existing Hanko account of `email`. */
export async function signIn(page: Page, email: string): Promise<void> {
  await recordHankoStates(page);
  await startFlow(page, 'login', () => page.goto('/auth/login'));
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await submitEmailAndPasscode(page, email);
}

/** Opens the account menu, with Hanko's profile element in it. */
export async function openAccountMenu(page: Page): Promise<Locator> {
  await startFlow(page, 'profile', () =>
    page.getByRole('button', { name: 'Your account' }).click(),
  );
  return page.getByRole('presentation');
}

/** Logs out through the account menu, as a user does. */
export async function logOut(page: Page): Promise<void> {
  const menu = await openAccountMenu(page);
  await menu.getByRole('button', { name: 'Log out' }).click();
  await expect(page).toHaveURL(/\/auth\/login$/);
}
