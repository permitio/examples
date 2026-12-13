import { describe, expect, it } from 'vitest';
import { currentUser, isOperation, mayUser } from '@/lib/access';
import { fakePermit } from '#test/permit-fake';

describe('currentUser', () => {
  it('is the user in src/utils/user.json', () => {
    expect(currentUser()).toEqual({ key: 'blog-user', email: 'blog-user@example.com' });
  });
});

describe('isOperation', () => {
  it.each(['read', 'update', 'delete'])('accepts %s', (operation) => {
    expect(isOperation(operation)).toBe(true);
  });

  it.each([null, '', 'create', 'READ', 'read ', 1])('rejects %j', (operation) => {
    expect(isOperation(operation)).toBe(false);
  });
});

describe('mayUser', () => {
  it('asks about the Blog resource type in blog-tenant', async () => {
    const { fake } = fakePermit();
    fake.check.mockResolvedValueOnce(false);
    await expect(mayUser(fake, 'blog-user', 'delete')).resolves.toBe(false);
    expect(fake.check).toHaveBeenCalledWith('blog-user', 'delete', {
      type: 'Blog',
      tenant: 'blog-tenant',
    });
  });
});
