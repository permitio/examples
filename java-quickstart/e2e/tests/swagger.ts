import { expect, test as base, type Locator, type Page } from '@playwright/test';

/** A route as Swagger UI shows it: its tag and operation ID name the block's element ID. */
export interface Operation {
  tag: string;
  id: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;
}

const blogs = 'blog-controller';
const users = 'user-controller';

export const operations = {
  signup: { tag: users, id: 'signup', method: 'POST', path: '/api/users/signup' },
  assignRole: { tag: users, id: 'assignRole', method: 'POST', path: '/api/users/assign-role' },
  getAllBlogs: { tag: blogs, id: 'getAllBlogs', method: 'GET', path: '/api/blogs' },
  addBlog: { tag: blogs, id: 'addBlog', method: 'POST', path: '/api/blogs' },
  getBlog: { tag: blogs, id: 'getBlog', method: 'GET', path: '/api/blogs/{id}' },
  updateBlog: { tag: blogs, id: 'updateBlog', method: 'PUT', path: '/api/blogs/{id}' },
  deleteBlog: { tag: blogs, id: 'deleteBlog', method: 'DELETE', path: '/api/blogs/{id}' },
  addComment: {
    tag: blogs,
    id: 'addComment',
    method: 'POST',
    path: '/api/blogs/{id}/comments',
  },
  updateComment: {
    tag: blogs,
    id: 'updateComment',
    method: 'PUT',
    path: '/api/blogs/{id}/comments/{commentId}',
  },
  deleteComment: {
    tag: blogs,
    id: 'deleteComment',
    method: 'DELETE',
    path: '/api/blogs/{id}/comments/{commentId}',
  },
} as const satisfies Record<string, Operation>;

export interface Call {
  params?: Record<string, number | string>;
  body?: unknown;
  /** The status the app must answer with, and Swagger UI show. */
  status: number;
}

/** Swagger UI, driven the way a reader of the README uses it. */
export class SwaggerUi {
  readonly page: Page;
  readonly #expectedFailures: Set<string>;

  constructor(page: Page, expectedFailures: Set<string>) {
    this.page = page;
    this.#expectedFailures = expectedFailures;
  }

  async open(): Promise<void> {
    await this.page.goto('/swagger-ui/index.html');
    await expect(this.page.getByRole('heading', { name: /Blog API/ })).toBeVisible();
    await expect(this.block(operations.getAllBlogs)).toBeVisible();
  }

  block(operation: Operation): Locator {
    return this.page.locator(`#operations-${operation.tag}-${operation.id}`);
  }

  /** "Authorize" with a user key; an empty key logs out and leaves the requests anonymous. */
  async signIn(userKey: string): Promise<void> {
    await this.page.getByRole('button', { name: 'Authorize', exact: true }).click();
    const dialog = this.page.locator('.dialog-ux');
    await expect(dialog.getByRole('heading', { name: 'Available authorizations' })).toBeVisible();
    const logout = dialog.getByRole('button', { name: /Remove authorization|Logout/ });
    if (await logout.isVisible()) {
      await logout.click();
    }
    if (userKey !== '') {
      await dialog.getByRole('textbox', { name: 'auth-bearer-value' }).fill(userKey);
      await dialog.getByRole('button', { name: 'Apply credentials' }).click();
      await expect(logout).toBeVisible();
    }
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toBeHidden();
  }

  /**
   * Opens the route's block, fills it in, presses Execute, and checks the status the app answered
   * with and Swagger UI shows. Returns the parsed response body (null when there is none).
   */
  async call(operation: Operation, call: Call): Promise<unknown> {
    const block = this.block(operation);
    const summary = block.locator('.opblock-summary-control');
    const tryItOut = block.getByRole('button', { name: 'Try it out' });
    const execute = block.getByRole('button', { name: 'Execute' });
    if ((await summary.getAttribute('aria-expanded')) !== 'true') {
      await summary.click();
    }
    await expect(tryItOut.or(execute)).toBeVisible();
    if (await tryItOut.isVisible()) {
      await tryItOut.click();
    }
    await expect(execute).toBeVisible();
    let path: string = operation.path;
    for (const [name, value] of Object.entries(call.params ?? {})) {
      await block.locator(`tr[data-param-name="${name}"] input`).fill(String(value));
      path = path.replace(`{${name}}`, String(value));
    }
    if (call.body !== undefined) {
      await block.locator('textarea.body-param__text').fill(JSON.stringify(call.body));
    }
    if (call.status >= 400) {
      this.#expectedFailures.add(`${operation.method} ${path}`);
    }
    const clear = block.getByRole('button', { name: 'Clear' });
    if (await clear.isVisible()) {
      await clear.click();
    }
    const responsePromise = this.page.waitForResponse(
      (response) =>
        response.request().method() === operation.method &&
        new URL(response.url()).pathname === path,
    );
    await execute.click();
    const response = await responsePromise;
    expect(response.status(), `${operation.method} ${path}`).toBe(call.status);
    const shownStatus = this.responsePanel(operation).locator('tr.response .response-col_status');
    await expect(shownStatus).toHaveText(String(call.status));
    const text = await response.text();
    return text === '' ? null : (JSON.parse(text) as unknown);
  }

  /** The response panel of the route's last call, as Swagger UI shows it. */
  responsePanel(operation: Operation): Locator {
    return this.block(operation).locator('.live-responses-table');
  }
}

/**
 * `swagger`: Swagger UI on a fresh page. After each test it fails on any console error, page
 * error or failed request, except the 4xx answers the test itself asked for.
 */
export const test = base.extend<{ swagger: SwaggerUi }>({
  swagger: async ({ page }, use) => {
    const expectedFailures = new Set<string>();
    const problems: string[] = [];
    const isExpected = (method: string, url: string): boolean =>
      expectedFailures.has(`${method} ${new URL(url).pathname}`);
    page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() !== 'error') {
        return;
      }
      const url = message.location().url;
      const expectedHttpError =
        message.text().startsWith('Failed to load resource') &&
        [...expectedFailures].some((failure) => url.endsWith(failure.split(' ')[1] ?? ''));
      if (!expectedHttpError) {
        problems.push(`console error: ${message.text()} (${url})`);
      }
    });
    page.on('requestfailed', (request) =>
      problems.push(`request failed: ${request.method()} ${request.url()}`),
    );
    page.on('response', (response) => {
      const method = response.request().method();
      if (response.status() >= 400 && !isExpected(method, response.url())) {
        problems.push(`unexpected ${response.status()}: ${method} ${response.url()}`);
      }
    });

    const swagger = new SwaggerUi(page, expectedFailures);
    await swagger.open();
    await use(swagger);
    expect(problems, 'console errors and failed requests').toEqual([]);
  },
});

export { expect };
