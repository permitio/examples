using System.Collections.Concurrent;

namespace BlogApi;

/// <summary>What the setup creates in Permit and the app starts with.</summary>
internal static class Demo
{
    /// <summary>The tenant that the roles are assigned in and the checks are made in.</summary>
    public const string Tenant = "default";

    // The keys of the roles in terraform/main.tf.
    public const string OwnerRole = "owner";
    public const string EditorRole = "editor";
    public const string ViewerRole = "viewer";

    public const string Owner = "owner@example.com";
    public const string Editor = "editor@example.com";
    public const string Viewer = "viewer@example.com";

    public static readonly (string User, string Role)[] Users =
    [
        (Owner, OwnerRole),
        (Editor, EditorRole),
        (Viewer, ViewerRole),
    ];
}

internal sealed record Blog(int Id, string Title, string Author);

/// <summary>The blogs, in memory. A restart brings back the two that the app starts with.</summary>
internal sealed class BlogStore
{
    private readonly ConcurrentDictionary<int, Blog> _blogs = new();
    private int _lastId;

    public BlogStore()
    {
        Add("Welcome to the blog", Demo.Owner);
        Add("Release notes", Demo.Editor);
    }

    public IEnumerable<Blog> List() => _blogs.Values.OrderBy(blog => blog.Id);

    public Blog? Find(int id) => _blogs.GetValueOrDefault(id);

    public Blog Add(string title, string author)
    {
        var blog = new Blog(Interlocked.Increment(ref _lastId), title, author);
        _blogs[blog.Id] = blog;
        return blog;
    }

    public void Delete(int id) => _blogs.TryRemove(id, out _);
}
