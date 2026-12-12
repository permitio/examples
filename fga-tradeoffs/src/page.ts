import type { Approach, ApproachId, RunResult } from '#src/approaches';
import { type Dataset, ruleAllows } from '#src/data';

/** The latest outcome of each approach: a result, an error, or nothing yet. */
export type Outcome = { kind: 'result'; result: RunResult } | { kind: 'error'; message: string };

export interface PageView {
  data: Dataset;
  approaches: readonly Approach[];
  outcomes: ReadonlyMap<ApproachId, Outcome>;
  /** A notice above the results, such as "Another run is in progress". */
  notice?: string;
}

export const POST_URL =
  'https://www.permit.io/blog/possible-tradoffs-of-fine-grained-authorization';

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
}

const STYLE = `
:root { color-scheme: light; --fg: #1d1b22; --muted: #5d5868; --bg: #f6f5f2; --card: #fff;
  --line: #e4e0ea; --accent: #6a32d1; --allow: #146c2e; --allow-bg: #e3f4e7; --deny: #a3261c;
  --deny-bg: #fbe6e3; --code-bg: #f3f0f8; }
* { box-sizing: border-box; }
body { margin: 0; font: 15px/1.5 system-ui, sans-serif; color: var(--fg); background: var(--bg); }
main { max-width: 1240px; margin: 0 auto; padding: 28px 24px 48px; }
header { display: flex; justify-content: space-between; align-items: end; gap: 24px;
  margin: 0 0 20px; }
h1 { font-size: 1.6rem; margin: 0 0 4px; }
h2 { font-size: 1.1rem; margin: 0 0 8px; }
h3 { font-size: 1rem; margin: 0 0 6px; }
p { margin: 0 0 12px; color: var(--muted); }
a { color: var(--accent); }
code, pre { font: 0.85em/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; }
pre { background: var(--code-bg); border-radius: 8px; padding: 10px 12px; margin: 0;
  overflow-x: auto; }
section { background: var(--card); border: 1px solid var(--line); border-radius: 12px;
  padding: 16px 18px; margin: 0 0 16px; }
.grid { display: grid; grid-template-columns: 5fr 7fr; gap: 16px; align-items: start; }
.cards { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; }
.cards section { margin: 0; }
table { border-collapse: collapse; width: 100%; }
th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--line);
  vertical-align: top; }
tbody th { white-space: nowrap; }
thead th { font-size: 0.85rem; color: var(--muted); font-weight: 600; }
td.allow, td.deny, td.none { font-weight: 600; text-align: center; white-space: nowrap; }
td.allow { color: var(--allow); background: var(--allow-bg); }
td.deny { color: var(--deny); background: var(--deny-bg); }
td.none { color: var(--muted); font-weight: 400; }
td.num { text-align: center; color: var(--muted); }
.yes { color: var(--allow); } .no { color: var(--deny); }
.error { color: var(--deny); }
.notice { background: #fff6dc; border: 1px solid #ecd58a; border-radius: 8px; padding: 8px 12px;
  color: var(--fg); }
dl { display: grid; grid-template-columns: max-content 1fr; gap: 2px 12px; margin: 0 0 10px; }
dt { color: var(--muted); } dd { margin: 0; }
form { margin: 0; }
button { font: inherit; font-weight: 600; color: #fff; background: var(--accent); border: 0;
  border-radius: 8px; padding: 8px 14px; cursor: pointer; }
button.secondary { color: var(--accent); background: transparent; border: 1px solid var(--accent);
  padding: 5px 10px; font-size: 0.85rem; }
.card-head { display: flex; justify-content: space-between; align-items: start; gap: 12px; }
ul.questions { list-style: none; margin: 0; padding: 0; font-size: 0.85rem; }
ul.questions li { display: inline-block; margin: 0 8px 0 0; }
`;

const RULE_CODE = `if (!visit.concealed &&
    !visit.diagnoses.some((d) => d.concealed) &&
    visit.practitioner.advertised) {
  return true;
}`;

const cell = (allowed: boolean) =>
  allowed ? '<td class="allow">Allowed</td>' : '<td class="deny">Denied</td>';

const flag = (on: boolean, yes: string, no: string) =>
  on ? `<span class="yes">${yes}</span>` : `<span class="no">${no}</span>`;

function dataSection(data: Dataset): string {
  const rows = data.Visit.map((visit) => {
    const practitioner = data.Practitioner.find((p) => p.practitioner_id === visit.practitioner_id);
    const diagnoses = visit.diagnosis.map((key) => {
      const diagnosis = data.Diagnosis.find((d) => d.id === key);
      const state = diagnosis ? flag(!diagnosis.concealment, 'open', 'concealed') : 'unknown';
      return `<code>${escapeHtml(key)}</code> ${state}`;
    });
    const advertised = practitioner
      ? flag(practitioner.is_advertised, 'advertised', 'not advertised')
      : 'unknown';
    return (
      `<tr><th scope="row">${escapeHtml(visit.appointment_id)}</th>` +
      `<td>${flag(!visit.concealed, 'open', 'concealed')}</td>` +
      `<td>${diagnoses.join('<br>')}</td>` +
      `<td><code>${escapeHtml(visit.practitioner_id)}</code> ${advertised}</td>` +
      `${cell(ruleAllows(visit, data))}</tr>`
    );
  });
  return `<section aria-labelledby="data-heading">
<h2 id="data-heading">The visits</h2>
<p>From <code>data/data.json</code>. The last column applies the rule in plain code.</p>
<table><thead><tr><th scope="col">Visit</th><th scope="col">Visit itself</th>
<th scope="col">Diagnoses</th><th scope="col">Practitioner</th><th scope="col">The rule</th>
</tr></thead><tbody>${rows.join('')}</tbody></table>
</section>`;
}

function resultsSection(view: PageView): string {
  const head = view.approaches.map(
    (a) => `<th scope="col"><a href="#${a.id}">${escapeHtml(shortTitle(a))}</a></th>`,
  );
  const rows = view.data.Visit.map((visit, i) => {
    const cells = view.approaches.map((approach) => {
      const outcome = view.outcomes.get(approach.id);
      if (outcome?.kind !== 'result') return '<td class="none">not run</td>';
      const decision = outcome.result.decisions[i];
      return decision ? cell(decision.allowed) : '<td class="none">no answer</td>';
    });
    return (
      `<tr><th scope="row">Visit ${escapeHtml(visit.appointment_id)}</th>` +
      `${cell(ruleAllows(visit, view.data))}${cells.join('')}</tr>`
    );
  });
  const metric = (label: string, value: (r: RunResult) => string) => {
    const cells = view.approaches.map((approach) => {
      const outcome = view.outcomes.get(approach.id);
      return `<td class="num">${outcome?.kind === 'result' ? value(outcome.result) : ''}</td>`;
    });
    return `<tr><th scope="row">${label}</th><td class="num"></td>${cells.join('')}</tr>`;
  };
  return `<section id="results" aria-labelledby="results-heading">
<div class="card-head"><div><h2 id="results-heading">Results</h2>
<p>Each approach runs on its own: it removes what the previous one wrote, syncs its data, waits
for the PDP, then checks all six visits as <code>fga_user</code>.</p></div>
<form method="post" action="/run"><button type="submit">Run all four</button></form></div>
${view.notice ? `<p class="notice" role="status">${escapeHtml(view.notice)}</p>` : ''}
<table><thead><tr><th scope="col">Visit</th><th scope="col">The rule</th>${head.join('')}</tr>
</thead><tbody>${rows.join('')}
${metric('Writes to Permit', (r) => String(r.syncWrites))}
${metric('PDP requests', (r) => String(r.pdpRequests))}
${metric('Sync and wait', (r) => `${(r.syncMs / 1000).toFixed(1)} s`)}
${metric('Checks', (r) => `${r.checkMs} ms`)}
</tbody></table>
</section>`;
}

/** "Tradeoff 1: dirty enforcement code" becomes "Dirty enforcement code". */
function shortTitle(approach: Approach): string {
  const title = approach.title.replace(/^(Tradeoff \d|The fix): /, '');
  return title.charAt(0).toUpperCase() + title.slice(1);
}

function answersTable(view: PageView, result: RunResult): string {
  const rows = view.data.Visit.map((visit, i) => {
    const decision = result.decisions[i];
    if (!decision) return '';
    const questions = decision.questions.map(
      (q) => `<li>${escapeHtml(q.label)}: ${flag(q.allowed, 'allow', 'deny')}</li>`,
    );
    return (
      `<tr><th scope="row">Visit ${escapeHtml(visit.appointment_id)}</th>` +
      `<td><ul class="questions">${questions.join('')}</ul></td>${cell(decision.allowed)}</tr>`
    );
  });
  return `<table><thead><tr><th scope="col">Visit</th><th scope="col">What the PDP answered</th>
<th scope="col">Result</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

function approachSection(view: PageView, approach: Approach): string {
  const outcome = view.outcomes.get(approach.id);
  let body = '<p>Not run yet.</p>';
  if (outcome?.kind === 'error') body = `<p class="error">${escapeHtml(outcome.message)}</p>`;
  if (outcome?.kind === 'result') body = answersTable(view, outcome.result);
  const files = approach.files.map((f) => `<code>${escapeHtml(f)}</code>`).join(', ');
  return `<section id="${approach.id}" aria-labelledby="${approach.id}-heading">
<div class="card-head"><h3 id="${approach.id}-heading">${escapeHtml(approach.title)}</h3>
<form method="post" action="/run/${approach.id}">
<button class="secondary" type="submit">Run</button>
</form></div>
<p>${escapeHtml(approach.tradeoff)}</p>
<dl><dt>The rule lives in</dt><dd>${escapeHtml(approach.ruleLivesIn)}</dd>
<dt>Read</dt><dd>${files}</dd></dl>
${body}
</section>`;
}

/** The demo page: the visits, the four approaches' answers side by side, and each one's detail. */
export function renderPage(view: PageView): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Fine-grained authorization tradeoffs</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<header><div><h1>Fine-grained authorization tradeoffs</h1>
<p>Four ways to model one rule with Permit, from the blog post
<a href="${POST_URL}">The Unspoken Tradeoffs of Fine-Grained Authorization</a>.</p></div></header>
<div class="grid">
<section aria-labelledby="rule-heading">
<h2 id="rule-heading">The rule</h2>
<p>A user may read a visit when the visit is not concealed, none of its diagnoses is concealed,
and its practitioner is advertised.</p>
<pre><code>${escapeHtml(RULE_CODE)}</code></pre>
</section>
${dataSection(view.data)}
</div>
${resultsSection(view)}
<div class="cards">
${view.approaches.map((approach) => approachSection(view, approach)).join('\n')}
</div>
</main>
</body>
</html>
`;
}
