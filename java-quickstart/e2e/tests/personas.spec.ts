import { expect, operations as op, type SwaggerUi, test } from '#tests/swagger';

// One run's users. Unique keys keep a run against a real Permit environment from meeting roles an
// earlier run gave.
const run = Date.now().toString(36);
const persona = {
  noRole: `e2e-${run}-no-role`,
  editor: `e2e-${run}-editor`,
  viewer: `e2e-${run}-viewer`,
  admin: `e2e-${run}-admin`,
};

interface Created {
  id: number;
  author: string;
}

let blogId = 0;
let commentId = 0;

test.describe.configure({ mode: 'serial' });

async function signUpAs(swagger: SwaggerUi, userKey: string, role?: string): Promise<void> {
  await swagger.call(op.signup, { body: { key: userKey }, status: 201 });
  await swagger.signIn(userKey);
  if (role !== undefined) {
    await swagger.call(op.assignRole, { body: { role }, status: 204 });
  }
}

test('Swagger UI lists every route and the Authorize button', async ({ swagger }) => {
  for (const operation of Object.values(op)) {
    const block = swagger.block(operation);
    await expect(block).toBeVisible();
    await expect(block.locator('.opblock-summary-method')).toHaveText(operation.method);
    await expect(block.locator('.opblock-summary-path')).toHaveText(operation.path);
  }
  await expect(swagger.page.getByRole('button', { name: 'Authorize', exact: true })).toBeVisible();
});

test('anonymous: a request without a user key is 401', async ({ swagger }) => {
  await swagger.signIn('');
  await swagger.call(op.getAllBlogs, { status: 401 });
  await expect(swagger.responsePanel(op.getAllBlogs)).toContainText('Unauthorized');
});

test('a user with no role: Permit denies reading and creating blogs', async ({ swagger }) => {
  await signUpAs(swagger, persona.noRole);
  await swagger.call(op.getAllBlogs, { status: 403 });
  await expect(swagger.responsePanel(op.getAllBlogs)).toContainText('Forbidden');
  await swagger.call(op.addBlog, { body: { content: 'Not allowed' }, status: 403 });
});

test('editor: reads, creates and updates their own blog, but may not comment', async ({
  swagger,
}) => {
  await signUpAs(swagger, persona.editor, 'editor');
  const blog = (await swagger.call(op.addBlog, {
    body: { content: 'This is my blog' },
    status: 201,
  })) as Created;
  expect(blog.author).toBe(persona.editor);
  blogId = blog.id;

  await swagger.call(op.getAllBlogs, { status: 200 });
  await expect(swagger.responsePanel(op.getAllBlogs)).toContainText('This is my blog');
  await swagger.call(op.getBlog, { params: { id: blogId }, status: 200 });
  await swagger.call(op.updateBlog, {
    params: { id: blogId },
    body: { content: 'This is my updated blog' },
    status: 200,
  });
  await expect(swagger.responsePanel(op.updateBlog)).toContainText('This is my updated blog');
  await swagger.call(op.addComment, {
    params: { id: blogId },
    body: { content: "Editors don't comment" },
    status: 403,
  });
});

test('viewer: reads and comments, edits their own comment, may not touch the blog', async ({
  swagger,
}) => {
  await signUpAs(swagger, persona.viewer, 'viewer');
  await swagger.call(op.getAllBlogs, { status: 200 });
  await expect(swagger.responsePanel(op.getAllBlogs)).toContainText('This is my updated blog');
  await swagger.call(op.addBlog, { body: { content: "A viewer's blog" }, status: 403 });
  await swagger.call(op.updateBlog, {
    params: { id: blogId },
    body: { content: 'Changed by a viewer' },
    status: 403,
  });
  await swagger.call(op.deleteBlog, { params: { id: blogId }, status: 403 });

  const comment = (await swagger.call(op.addComment, {
    params: { id: blogId },
    body: { content: 'This blog is not good!' },
    status: 201,
  })) as Created;
  commentId = comment.id;
  await swagger.call(op.updateComment, {
    params: { id: blogId, commentId },
    body: { content: 'This blog is awful!' },
    status: 200,
  });

  const second = (await swagger.call(op.addComment, {
    params: { id: blogId },
    body: { content: 'This blog is great!' },
    status: 201,
  })) as Created;
  await swagger.call(op.deleteComment, {
    params: { id: blogId, commentId: second.id },
    status: 204,
  });
});

test("blog author: may delete, but not change, another user's comment on their blog", async ({
  swagger,
}) => {
  await swagger.signIn(persona.editor);
  await swagger.call(op.updateComment, {
    params: { id: blogId, commentId },
    body: { content: 'This blog is great!' },
    status: 403,
  });
  await swagger.call(op.deleteComment, { params: { id: blogId, commentId }, status: 204 });
});

test("admin: deletes another user's blog, but may not read or create blogs", async ({
  swagger,
}) => {
  await signUpAs(swagger, persona.admin, 'admin');
  await swagger.call(op.getAllBlogs, { status: 403 });
  await swagger.call(op.addBlog, { body: { content: "An admin's blog" }, status: 403 });
  await swagger.call(op.deleteBlog, { params: { id: blogId }, status: 204 });

  await swagger.signIn(persona.editor);
  await swagger.call(op.getBlog, { params: { id: blogId }, status: 404 });
});
