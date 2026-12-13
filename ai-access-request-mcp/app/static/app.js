// The chat page: sign in with /token, then talk to the agent over /ws/chat.
const EXAMPLES = {
  child: [
    'Which restaurants are there?',
    'Show me the dishes at Fancy French',
    'Request access to Fancy French because it is my birthday',
    'Order the Pepperoni Pizza from Pizza Palace',
    'Request approval for the Pepperoni Pizza at Pizza Palace because I finished my homework',
  ],
  parent: [
    'Show the access requests for Fancy French',
    "Approve henry's access request for Fancy French",
    'Show the dish approval requests',
    "Approve henry's dish request",
    'Show me the dishes at Sushi World',
  ],
};

const $ = (id) => document.getElementById(id);
let socket = null;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function append(node) {
  $('thread').append(node);
  node.scrollIntoView({ block: 'end' });
}

function addBubble(kind, text) {
  const item = element('li', `bubble ${kind}`);
  item.append(element('p', '', text));
  append(item);
}

function addTool(event) {
  const item = element('li', `tool-card ${event.is_error ? 'denied' : 'allowed'}`);
  const head = element('div', 'tool-head');
  head.append(element('span', 'verdict', event.is_error ? 'Refused' : 'Done'));
  head.append(element('code', 'tool-name', event.name));
  const args = Object.entries(event.args)
    .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
    .join(', ');
  if (args) head.append(element('span', 'tool-args', args));
  item.append(head);
  const details = element('details');
  details.append(element('summary', '', 'Tool result'));
  details.append(element('pre', '', event.result));
  item.append(details);
  append(item);
}

function setBusy(busy) {
  $('send').disabled = busy;
  $('message').disabled = busy;
  if (busy) {
    append(element('li', 'typing', 'The agent is working…'));
  } else {
    for (const node of document.querySelectorAll('.typing')) node.remove();
    $('message').focus();
  }
}

function showChat(ready) {
  $('sign-in').hidden = true;
  $('chat').hidden = false;
  $('who-name').textContent = ready.username;
  $('who-avatar').textContent = ready.username[0].toUpperCase();
  $('who-avatar').className = `avatar ${ready.role}`;
  $('who-role').textContent = ready.role;
  $('who-role').className = `badge ${ready.role}`;
  $('model').textContent = `Model: ${ready.model}`;
  $('tools').replaceChildren(...ready.tools.map((name) => element('li', '', name)));
  $('examples').replaceChildren(
    ...EXAMPLES[ready.role].map((text) => {
      const button = element('button', 'example', text);
      button.type = 'button';
      button.addEventListener('click', () => send(text));
      return button;
    }),
  );
  addBubble(
    'assistant',
    `Hi ${ready.username}! I can show restaurants and dishes, place orders, and handle access ` +
      'requests and approvals. Every tool I call is checked by Permit.',
  );
  setBusy(false);
}

function connect(token) {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  socket = new WebSocket(`${scheme}://${location.host}/ws/chat`);
  socket.addEventListener('open', () => socket.send(JSON.stringify({ token })));
  socket.addEventListener('message', (message) => {
    const event = JSON.parse(message.data);
    if (event.type === 'ready') showChat(event);
    else if (event.type === 'text') addBubble('assistant', event.content);
    else if (event.type === 'tool') addTool(event);
    else if (event.type === 'error') addBubble('error', event.content);
    else if (event.type === 'done') {
      // Answered messages, for tests that wait for a reply.
      $('thread').dataset.answered = String(Number($('thread').dataset.answered ?? 0) + 1);
      setBusy(false);
    }
  });
  socket.addEventListener('close', (event) => {
    if (event.code === 1008) signOut('Your session ended. Sign in again.');
    else if (!$('chat').hidden) addBubble('error', 'The connection closed. Reload the page.');
  });
}

function send(text) {
  if (!socket || socket.readyState !== WebSocket.OPEN || $('send').disabled) return;
  addBubble('user', text);
  socket.send(JSON.stringify({ message: text }));
  setBusy(true);
}

async function signIn(username, password) {
  $('sign-in-error').textContent = '';
  const response = await fetch('/token', {
    method: 'POST',
    body: new URLSearchParams({ username, password }),
  });
  if (!response.ok) {
    $('sign-in-error').textContent = 'Incorrect username or password.';
    return;
  }
  const { access_token: token } = await response.json();
  sessionStorage.setItem('token', token);
  connect(token);
}

function signOut(reason) {
  sessionStorage.removeItem('token');
  socket?.close();
  socket = null;
  $('thread').replaceChildren();
  $('chat').hidden = true;
  $('sign-in').hidden = false;
  $('sign-in-error').textContent = reason ?? '';
}

$('sign-in-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = new FormData(event.target);
  signIn(String(form.get('username')), String(form.get('password')));
});
for (const button of document.querySelectorAll('.persona')) {
  button.addEventListener('click', () => {
    const user = button.dataset.user;
    signIn(user, `${user}_password`);
  });
}
$('composer').addEventListener('submit', (event) => {
  event.preventDefault();
  const text = $('message').value.trim();
  if (!text) return;
  $('message').value = '';
  send(text);
});
$('sign-out').addEventListener('click', () => signOut());

const saved = sessionStorage.getItem('token');
if (saved) connect(saved);
