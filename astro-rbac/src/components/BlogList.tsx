import { type SubmitEvent, useState } from 'react';
import type { Operation } from '@/lib/access';
import { askPermission } from '@/lib/ask-permission';
import blogsData, { type Blog } from '@/utils/blogs';
import user from '@/utils/user.json';

interface Notice {
  kind: 'done' | 'denied' | 'error';
  text: string;
}

interface Busy {
  path: string;
  operation: Operation;
}

/**
 * The blog list. Edit and delete ask Permit first (through `/api/getPermissions.json`) and change
 * the list only when it permits. The list lives in this page: a reload brings the posts back.
 */
export default function BlogList() {
  const [blogs, setBlogs] = useState<Blog[]>(() => [...blogsData]);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState<Busy | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  async function act(
    blog: Blog,
    operation: Operation,
    change: () => void,
    done: string,
  ): Promise<void> {
    setBusy({ path: blog.path, operation });
    setNotice(null);
    try {
      const decision = await askPermission(operation);
      if (decision === 'permitted') {
        change();
        setNotice({ kind: 'done', text: `Permit allowed ${operation}: ${done}` });
      } else {
        setNotice({
          kind: 'denied',
          text: `Permit denied ${operation} to ${user.key}: "${blog.title}" is unchanged.`,
        });
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      setNotice({ kind: 'error', text: `No decision from Permit (${reason}). Nothing changed.` });
    } finally {
      setBusy(null);
    }
  }

  function startEditing(blog: Blog): void {
    setEditing(blog.path);
    setDraft(blog.title);
    setNotice(null);
  }

  async function saveTitle(event: SubmitEvent<HTMLFormElement>, blog: Blog): Promise<void> {
    event.preventDefault();
    const title = draft.trim();
    if (title === '') return;
    await act(
      blog,
      'update',
      () => {
        setBlogs((list) =>
          list.map((item) => (item.path === blog.path ? { ...item, title } : item)),
        );
      },
      `"${blog.title}" is now "${title}".`,
    );
    setEditing(null);
  }

  async function remove(blog: Blog): Promise<void> {
    await act(
      blog,
      'delete',
      () => {
        setBlogs((list) => list.filter((item) => item.path !== blog.path));
      },
      `"${blog.title}" is deleted.`,
    );
  }

  return (
    <>
      <h1 className="page-title">Blog Org</h1>
      <p className="signed-in">
        Signed in as {user.email} (Permit user <code>{user.key}</code>)
      </p>
      {notice === null ? null : (
        <p role={notice.kind === 'done' ? 'status' : 'alert'} className={`notice ${notice.kind}`}>
          {notice.text}
        </p>
      )}
      <section className="blog-grid">
        {blogs.map((blog) => {
          const working = busy?.path === blog.path ? busy.operation : null;
          return (
            <article key={blog.path} className="blog-card" aria-label={blog.title}>
              <img src={blog.img} alt="" width="350" height="200" />
              <div className="blog-body">
                {editing === blog.path ? (
                  <form className="title-form" onSubmit={(event) => void saveTitle(event, blog)}>
                    <label>
                      New title
                      <input
                        value={draft}
                        onChange={(event) => setDraft(event.target.value)}
                        required
                      />
                    </label>
                    <button type="submit" disabled={busy !== null}>
                      {working === 'update' ? 'Saving…' : 'Save'}
                    </button>
                    <button type="button" onClick={() => setEditing(null)}>
                      Cancel
                    </button>
                  </form>
                ) : (
                  <h2>{blog.title}</h2>
                )}
                <span className="author">written by {blog.author}</span>
                <p>{blog.description}</p>
              </div>
              <div className="blog-actions">
                <a className="action" href={blog.path}>
                  Read post
                </a>
                <button
                  type="button"
                  className="action"
                  aria-label={`Edit post: ${blog.title}`}
                  disabled={busy !== null || editing === blog.path}
                  onClick={() => startEditing(blog)}
                >
                  {editing === blog.path ? 'Editing' : 'Edit post'}
                </button>
                <button
                  type="button"
                  className="action"
                  aria-label={`Delete post: ${blog.title}`}
                  disabled={busy !== null}
                  onClick={() => void remove(blog)}
                >
                  {working === 'delete' ? 'Deleting…' : 'Delete post'}
                </button>
              </div>
            </article>
          );
        })}
      </section>
      {blogs.length === 0 ? (
        <p className="empty">No posts left. Reload the page to get them back.</p>
      ) : null}
    </>
  );
}
