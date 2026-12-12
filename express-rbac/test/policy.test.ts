import { describe, expect, test } from 'vitest';
import { ACTIONS, decide, RESOURCES } from '#src/policy';

const ADMIN = 'admin@permit-blog.app';
const WRITER = 'writer@permit-blog.app';
const APPROVED = 'approved_writer@permit-blog.app';
const COMMENTER = 'commenter@permit-blog.app';

const post = (attributes: Record<string, unknown> = {}) => ({ type: 'post', attributes });
const on = (type: string) => ({ type, attributes: {} });

/** What each user may do, as the blog post's ABAC section lists it. */
describe('the policy, as the blog post states it', () => {
  test('admins may take any action on any resource', () => {
    for (const type of RESOURCES)
      for (const action of ACTIONS) expect(decide(ADMIN, action, on(type))).toBe(true);
  });

  test('writers edit and delete posts, and create only unpublished ones', () => {
    for (const user of [WRITER, APPROVED]) {
      for (const action of ['get', 'put', 'delete', 'patch'])
        expect(decide(user, action, post())).toBe(true);
      expect(decide(user, 'post', post({ published: false }))).toBe(true);
      expect(decide(user, 'get', on('comment'))).toBe(true);
      for (const action of ['post', 'put', 'delete'])
        expect(decide(user, action, on('author'))).toBe(false);
      expect(decide(user, 'post', on('comment'))).toBe(false);
    }
    expect(decide(WRITER, 'post', post({ published: true }))).toBe(false);
    expect(decide(WRITER, 'post', post())).toBe(false);
  });

  test('approved writers may create any post', () => {
    expect(decide(APPROVED, 'post', post({ published: true }))).toBe(true);
    expect(decide(APPROVED, 'post', post())).toBe(true);
  });

  test('commenters read and create comments, and nothing else', () => {
    expect(decide(COMMENTER, 'get', on('comment'))).toBe(true);
    expect(decide(COMMENTER, 'post', on('comment'))).toBe(true);
    for (const action of ['put', 'delete', 'patch'])
      expect(decide(COMMENTER, action, on('comment'))).toBe(false);
    for (const action of ACTIONS) {
      expect(decide(COMMENTER, action, post({ published: false }))).toBe(false);
      expect(decide(COMMENTER, action, on('author'))).toBe(false);
    }
  });

  test('an attribute must match exactly: "false" is not false', () => {
    expect(decide(WRITER, 'post', post({ published: 'false' }))).toBe(false);
  });

  test('unknown users, actions and resources are denied', () => {
    expect(decide('mallory@example.com', 'get', post())).toBe(false);
    expect(decide(ADMIN, 'publish', post())).toBe(false);
    expect(decide(ADMIN, 'get', on('blog'))).toBe(false);
  });
});
