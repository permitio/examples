// The app as the visual test runs it: the real createApp, with Permit's SDK pointed at
// e2e/mock-permit.ts (or at a real PDP and API, through PERMIT_PDP_URL, PERMIT_API_URL and
// PERMIT_API_KEY), and a fake Cognito login page in place of the user pool. The tokens are signed
// with test/tokens.ts's throwaway key, which only the verifiers built here trust. This file is not
// in the Docker image and nothing in src/ imports it.
import { createHash, randomUUID } from 'node:crypto';
import express from 'express';
import { Permit } from 'permitio';
import { createApp } from '#src/app';
import { isPersonaName, PERSONAS, PORTS } from '#e2e/fixture';
import { accessToken, CLIENT_ID, idToken, testVerifiers } from '#test/tokens';

const APP_ORIGIN = `http://127.0.0.1:${PORTS.app}`;
const COGNITO_ORIGIN = `http://127.0.0.1:${PORTS.cognito}`;
const MOCK_PERMIT = `http://127.0.0.1:${PORTS.permit}`;

interface Grant {
  persona: keyof typeof PERSONAS;
  challenge: string;
}

/** Sign-ins waiting for a persona to be picked, by request ID, then codes waiting for /token. */
const pending = new Map<string, { state: string; challenge: string }>();
const codes = new Map<string, Grant>();

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const cognito = express();
cognito.disable('x-powered-by');
cognito.use(express.urlencoded({ extended: false }));

cognito.get('/oauth2/authorize', (req, res) => {
  const q = req.query;
  const problems = [
    q['response_type'] !== 'code' && 'response_type must be code',
    q['client_id'] !== CLIENT_ID && 'unknown client_id',
    q['redirect_uri'] !== APP_ORIGIN && `redirect_uri must be ${APP_ORIGIN}`,
    q['code_challenge_method'] !== 'S256' && 'code_challenge_method must be S256',
    typeof q['code_challenge'] !== 'string' && 'code_challenge is missing',
    typeof q['state'] !== 'string' && 'state is missing',
  ].filter((p) => p !== false);
  if (problems.length > 0) {
    res.status(400).type('text').send(problems.join('\n'));
    return;
  }
  const request = randomUUID();
  pending.set(request, { state: String(q['state']), challenge: String(q['code_challenge']) });
  const links = Object.entries(PERSONAS).map(
    ([name, p]) =>
      `<li><a href="/approve?request=${request}&amp;persona=${name}">` +
      `Sign in as ${escapeHtml(p.email)}</a></li>`,
  );
  res.type('html')
    .send(`<!doctype html><title>Fake Cognito</title><h1>Fake Cognito (tests only)</h1>
<ul>${links.join('')}</ul>`);
});

cognito.get('/approve', (req, res) => {
  const request = pending.get(String(req.query['request']));
  const persona = String(req.query['persona']);
  if (request === undefined || !isPersonaName(persona)) {
    res.status(400).type('text').send('Unknown sign-in request or persona');
    return;
  }
  pending.delete(String(req.query['request']));
  const code = randomUUID();
  codes.set(code, { persona, challenge: request.challenge });
  const back = new URL(APP_ORIGIN);
  back.search = new URLSearchParams({ code, state: request.state }).toString();
  res.redirect(back.toString());
});

cognito.options('/oauth2/token', (_req, res) => {
  res.set('Access-Control-Allow-Origin', APP_ORIGIN).sendStatus(204);
});

cognito.post('/oauth2/token', (req, res) => {
  res.set('Access-Control-Allow-Origin', APP_ORIGIN);
  const form = req.body as Record<string, string | undefined>;
  const grant = codes.get(form['code'] ?? '');
  codes.delete(form['code'] ?? '');
  const verifier = form['code_verifier'] ?? '';
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  if (
    grant === undefined ||
    form['grant_type'] !== 'authorization_code' ||
    form['client_id'] !== CLIENT_ID ||
    form['redirect_uri'] !== APP_ORIGIN ||
    challenge !== grant.challenge
  ) {
    res.status(400).json({ error: 'invalid_grant' });
    return;
  }
  const { sub, email } = PERSONAS[grant.persona];
  res.json({
    access_token: accessToken({ sub, username: sub }),
    id_token: idToken({ sub, email, 'cognito:username': sub }),
    expires_in: 3600,
    token_type: 'Bearer',
  });
});

cognito.get('/logout', (req, res) => {
  if (req.query['client_id'] !== CLIENT_ID || req.query['logout_uri'] !== APP_ORIGIN) {
    res.status(400).type('text').send('Unknown client_id or logout_uri');
    return;
  }
  res.redirect(APP_ORIGIN);
});

const permit = new Permit({
  token: process.env['PERMIT_API_KEY'] ?? 'e2e-mock-permit',
  apiUrl: process.env['PERMIT_API_URL'] ?? MOCK_PERMIT,
  pdp: process.env['PERMIT_PDP_URL'] ?? MOCK_PERMIT,
});
const app = createApp({
  verifiers: testVerifiers(),
  permit,
  cognito: { domain: COGNITO_ORIGIN, clientId: CLIENT_ID },
});

cognito.listen(PORTS.cognito, '127.0.0.1', () => {
  console.log(`Fake Cognito listening on ${COGNITO_ORIGIN}`);
});
app.listen(PORTS.app, '127.0.0.1', () => {
  console.log(`App listening on ${APP_ORIGIN}`);
});
