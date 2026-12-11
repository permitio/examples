/** Builds a request to one of the API routes, as the user switcher sends it. */
export function apiRequest(
  path: string,
  options: { method?: string; user?: string; body?: unknown } = {},
): Request {
  const headers = new Headers();
  if (options.user !== undefined) headers.set('x-user', options.user);
  const init: RequestInit = { method: options.method ?? 'GET', headers };
  if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
    init.body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
  }
  return new Request(`http://app.test${path}`, init);
}
