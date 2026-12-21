import { createHash, timingSafeEqual } from 'node:crypto';
import express, {
  type ErrorRequestHandler,
  type Express,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import { rateLimit } from 'express-rate-limit';
import session from 'express-session';
import type { FusionAuthConfig } from '#src/config';
import { FusionAuthError, authorizeUrl, logoutUrl, signInUser } from '#src/fusionauth';
import {
  type FusionAuthUser,
  mayDo,
  type PermitClient,
  PermitError,
  syncUserToPermit,
} from '#src/permit';
import { challengeFor, generateState, generateVerifier } from '#src/pkce';
import { ACTIONS, CARD, DEMO_GPG_KEY, isAction } from '#src/policy';

declare module 'express-session' {
  interface SessionData {
    /** The signed-in user, from FusionAuth's user info. */
    user: FusionAuthUser;
    /** The sign-in in progress: its PKCE verifier and its state. */
    signIn: { verifier: string; state: string };
  }
}

export interface AppDeps {
  permit: PermitClient;
  fusionAuth: FusionAuthConfig;
  appUrl: string;
  webhookSecret: string;
  sessionSecret: string;
  /** Serves the React client: the built files, or Vite's dev server in dev mode. */
  client: RequestHandler;
  /** Off in dev mode, where Vite's dev server injects inline scripts. */
  contentSecurityPolicy: boolean;
}

/** The OAuth error codes FusionAuth can send to the callback (RFC 6749, section 4.1.2.1). */
const OAUTH_ERRORS = [
  'invalid_request',
  'unauthorized_client',
  'access_denied',
  'unsupported_response_type',
  'invalid_scope',
  'server_error',
  'temporarily_unavailable',
];

/** Sign-ins per minute from one IP address: each one stores a session and calls FusionAuth. */
const SIGN_INS_PER_MINUTE = 20;

/** Compares two secrets in constant time, whatever their lengths. */
function sameSecret(given: string, expected: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

/** The signed-in user, or a 401 answer and `undefined`. */
function signedInUser(req: Request, res: Response): FusionAuthUser | undefined {
  const user = req.session.user;
  if (user === undefined) res.status(401).json({ message: 'Sign in first.' });
  return user;
}

/** The user in a FusionAuth `user.create` webhook event, or why the event is not one. */
function createdUser(body: unknown): FusionAuthUser | 'other-event' | 'malformed' {
  const event = (body as { event?: { type?: unknown; user?: { id?: unknown; email?: unknown } } })
    ?.event;
  if (typeof event?.type !== 'string') return 'malformed';
  if (event.type !== 'user.create') return 'other-event';
  const { id, email } = event.user ?? {};
  if (typeof id !== 'string' || id === '' || typeof email !== 'string' || email === '')
    return 'malformed';
  return { id, email };
}

export function createApp(deps: AppDeps): Express {
  const { permit, fusionAuth, appUrl } = deps;
  const redirectUri = `${appUrl}/oauth-callback`;
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set({ 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' });
    if (deps.contentSecurityPolicy)
      res.set(
        'Content-Security-Policy',
        "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; " +
          "form-action 'self'",
      );
    next();
  });
  app.use(express.json());
  app.use(
    session({
      name: 'fusionauth-example.sid',
      secret: deps.sessionSecret,
      resave: false,
      saveUninitialized: false,
      // Lax: the cookie comes back with FusionAuth's redirect to /oauth-callback.
      cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: appUrl.startsWith('https:'),
        maxAge: 3_600_000,
      },
    }),
  );

  const signInLimit = rateLimit({
    windowMs: 60_000,
    limit: SIGN_INS_PER_MINUTE,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { message: 'Too many sign-ins. Wait a minute and try again.' },
  });

  // Starts a sign-in: keeps a PKCE verifier and a state in the session, and sends the browser to
  // FusionAuth's login page with the verifier's hash.
  app.get('/login', signInLimit, (req, res) => {
    const verifier = generateVerifier();
    const state = generateState();
    req.session.signIn = { verifier, state };
    res.redirect(
      authorizeUrl(fusionAuth, { redirectUri, challenge: challengeFor(verifier), state }),
    );
  });

  // FusionAuth sends the browser back here with an authorization code.
  app.get('/oauth-callback', signInLimit, async (req, res) => {
    const { code, state, error } = req.query;
    const signIn = req.session.signIn;
    if (error !== undefined) {
      // Only a known error code goes back in the page, never what the query says.
      const reason = typeof error === 'string' && OAUTH_ERRORS.includes(error) ? `: ${error}` : '.';
      res.status(400).type('text/plain').send(`FusionAuth refused the sign-in${reason}`);
      return;
    }
    if (signIn === undefined || typeof state !== 'string' || !sameSecret(state, signIn.state)) {
      res.status(400).type('text/plain').send('This sign-in has expired. Sign in again.');
      return;
    }
    if (typeof code !== 'string' || code === '') {
      res.status(400).type('text/plain').send('FusionAuth sent no authorization code.');
      return;
    }
    const user = await signInUser(fusionAuth, { code, verifier: signIn.verifier, redirectUri });
    // A new session ID on sign-in, so an ID set before it can't be used to ride the session.
    await new Promise<void>((resolve, reject) =>
      req.session.regenerate((err: unknown) => (err ? reject(err) : resolve())),
    );
    req.session.user = user;
    res.redirect('/');
  });

  // Ends the app's session, then FusionAuth's, which sends the browser back to the app.
  app.get('/logout', (req, res) => {
    req.session.destroy(() => {
      res.clearCookie('fusionauth-example.sid');
      res.redirect(logoutUrl(fusionAuth, `${appUrl}/`));
    });
  });

  // Who is signed in, for the client.
  app.get('/user', (req, res) => {
    res.json({ user: req.session.user ?? null });
  });

  // FusionAuth's webhook: when FusionAuth creates a user, add it to Permit with its role. The user
  // key is the FusionAuth user ID, the same `sub` the sign-in puts in the session.
  app.post('/sync-user', async (req, res) => {
    const given = req.get('authorization') ?? '';
    if (!sameSecret(given, `Bearer ${deps.webhookSecret}`)) {
      res.status(401).json({ message: 'Unknown webhook caller.' });
      return;
    }
    const user = createdUser(req.body);
    if (user === 'other-event') {
      res.json({ ignored: true });
      return;
    }
    if (user === 'malformed') {
      res.status(400).json({ message: 'Expected a FusionAuth event with a user id and email.' });
      return;
    }
    const role = await syncUserToPermit(permit, user);
    console.info(`Synced ${user.id} (${user.email}) to Permit with the ${role} role.`);
    res.json({ user: user.id, role });
  });

  // ?action=&resource=: asks the PDP whether the signed-in user may do the action on the card. A
  // GET, because the check changes nothing. A deny is an answer, not a failure: 200 with
  // `permitted: false`.
  app.get('/permit', async (req, res) => {
    const user = signedInUser(req, res);
    if (user === undefined) return;
    const { action, resource } = req.query;
    if (!isAction(action) || resource !== CARD) {
      res.status(400).json({
        message: `Send ?action=${ACTIONS.join('|')}&resource=${CARD}.`,
      });
      return;
    }
    const permitted = await mayDo(permit, user.id, action);
    const message = `${user.email} is ${permitted ? '' : 'NOT '}PERMITTED to ${action} on ${CARD}`;
    console.info(message);
    res.json({ permitted, message });
  });

  // The card's GPG key, only for users Permit allows `view-gpg-key` on the card.
  app.get('/gpg-key', async (req, res) => {
    const user = signedInUser(req, res);
    if (user === undefined) return;
    if (!(await mayDo(permit, user.id, 'view-gpg-key'))) {
      res
        .status(403)
        .json({ message: `${user.email} is NOT PERMITTED to view-gpg-key on ${CARD}` });
      return;
    }
    res.json({ gpg: DEMO_GPG_KEY });
  });

  app.use(deps.client);

  const onError: ErrorRequestHandler = (err: unknown, req, res, _next) => {
    if (err instanceof PermitError || err instanceof FusionAuthError) {
      console.error(err.message);
      // A failed webhook answers 500, so FusionAuth records the delivery as failed.
      const status = err instanceof PermitError && req.path === '/sync-user' ? 500 : 502;
      res.status(status).json({ message: err.message });
      return;
    }
    // Express's body parser marks a body it can't read (malformed JSON, too large) with a 4xx.
    const status = (err as { status?: unknown } | null)?.status;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      res.status(status).json({ message: 'The app could not read the request body.' });
      return;
    }
    console.error('Unexpected error:', err);
    res.status(500).json({ message: 'Internal error' });
  };
  app.use(onError);
  return app;
}
