using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Logging;

namespace BlogApi.Tests;

/// <summary>
/// The app starts with blog 1 of the owner and blog 2 of the editor. The fake server has the policy
/// of terraform/main.tf.
/// </summary>
public sealed class BlogApiTests : IAsyncLifetime
{
    private FakePermit _permit = null!;
    private WebApplicationFactory<Program> _app = null!;
    private HttpClient _client = null!;

    public async ValueTask InitializeAsync()
    {
        _permit = await FakePermit.StartAsync();
        foreach (var (user, role) in Demo.Users)
        {
            _permit.Roles[user] = role;
        }
        _app = new WebApplicationFactory<Program>().WithWebHostBuilder(host =>
            host.UseSetting("PERMIT_API_KEY", "test")
                .UseSetting("PERMIT_API_URL", _permit.Url)
                .UseSetting("PERMIT_PDP_URL", _permit.Url)
                .ConfigureLogging(logging => logging.ClearProviders())
        );
        _client = _app.CreateClient();
    }

    public async ValueTask DisposeAsync()
    {
        _client.Dispose();
        await _app.DisposeAsync();
        await _permit.DisposeAsync();
    }

    [Theory]
    [InlineData(Demo.Owner, HttpStatusCode.OK)]
    [InlineData(Demo.Editor, HttpStatusCode.OK)]
    [InlineData(Demo.Viewer, HttpStatusCode.OK)]
    [InlineData("nobody@example.com", HttpStatusCode.Forbidden)]
    [InlineData(null, HttpStatusCode.Unauthorized)]
    [InlineData(" ", HttpStatusCode.Unauthorized)]
    public async Task Every_role_may_read(string? user, HttpStatusCode expected) =>
        Assert.Equal(expected, await SendAsync(HttpMethod.Get, "/blogs", user));

    [Theory]
    [InlineData(Demo.Owner, HttpStatusCode.Created)]
    [InlineData(Demo.Editor, HttpStatusCode.Created)]
    [InlineData(Demo.Viewer, HttpStatusCode.Forbidden)]
    [InlineData(null, HttpStatusCode.Unauthorized)]
    public async Task Owners_and_editors_may_write(string? user, HttpStatusCode expected)
    {
        var status = await SendAsync(HttpMethod.Post, "/blogs", user, new { title = "New" });

        Assert.Equal(expected, status);
        var added = (await ListAsync()).Where(blog => blog.Id > 2);
        Assert.Equal(
            expected == HttpStatusCode.Created ? [new Blog(3, "New", user!)] : Array.Empty<Blog>(),
            added
        );
    }

    [Theory]
    [InlineData(Demo.Owner, 1, HttpStatusCode.NoContent)]
    [InlineData(Demo.Owner, 2, HttpStatusCode.NoContent)]
    [InlineData(Demo.Editor, 1, HttpStatusCode.Forbidden)]
    [InlineData(Demo.Editor, 2, HttpStatusCode.NoContent)]
    [InlineData(Demo.Viewer, 2, HttpStatusCode.Forbidden)]
    [InlineData(null, 2, HttpStatusCode.Unauthorized)]
    [InlineData(Demo.Owner, 7, HttpStatusCode.NotFound)]
    [InlineData(null, 7, HttpStatusCode.Unauthorized)]
    public async Task Owners_delete_any_blog_and_editors_their_own(
        string? user,
        int id,
        HttpStatusCode expected
    )
    {
        Assert.Equal(expected, await SendAsync(HttpMethod.Delete, $"/blogs/{id}", user));

        var isDeleted = (await ListAsync()).All(blog => blog.Id != id);
        Assert.Equal(expected == HttpStatusCode.NoContent || id == 7, isDeleted);
    }

    [Fact]
    public async Task A_failed_check_changes_nothing()
    {
        _permit.Failure = 400;

        Assert.Equal(
            HttpStatusCode.ServiceUnavailable,
            await SendAsync(HttpMethod.Delete, "/blogs/1", Demo.Owner)
        );
        Assert.Equal(
            HttpStatusCode.ServiceUnavailable,
            await SendAsync(HttpMethod.Post, "/blogs", Demo.Owner, new { title = "New" })
        );

        _permit.Failure = null;
        Assert.Equal([1, 2], (await ListAsync()).Select(blog => blog.Id));
    }

    [Fact]
    public async Task Signup_saves_the_user_with_the_role()
    {
        var signup = new { key = "new@example.com", role = "editor" };

        // The second time, the user has the role already.
        Assert.Equal(HttpStatusCode.Created, await SignUpAsync(signup));
        Assert.Equal(HttpStatusCode.Created, await SignUpAsync(signup));

        Assert.Contains("new@example.com", _permit.Users);
        Assert.Equal("editor", _permit.Roles["new@example.com"]);
    }

    [Fact]
    public async Task Signup_without_a_role_gives_no_access()
    {
        Assert.Equal(HttpStatusCode.Created, await SignUpAsync(new { key = "new@example.com" }));

        Assert.Contains("new@example.com", _permit.Users);
        Assert.Equal(
            HttpStatusCode.Forbidden,
            await SendAsync(HttpMethod.Get, "/blogs", "new@example.com")
        );
    }

    [Fact]
    public async Task Signup_reports_that_Permit_failed()
    {
        _permit.Failure = 400;

        Assert.Equal(HttpStatusCode.BadGateway, await SignUpAsync(new { key = "new@example.com" }));
    }

    [Theory]
    [InlineData("/signup", """{"key": " "}""")]
    [InlineData("/signup", """{"role": "editor"}""")]
    [InlineData("/signup", """{"key": "new/user@example.com"}""")]
    [InlineData("/signup", """{"key": "new@example.com", "role": "admin"}""")]
    [InlineData("/blogs", """{"title": ""}""")]
    [InlineData("/blogs", """{"title": """)]
    public async Task A_wrong_body_is_refused(string path, string body)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, path);
        request.Headers.Add("X-User", Demo.Owner);
        request.Content = new StringContent(body, null, "application/json");

        using var response = await _client.SendAsync(
            request,
            TestContext.Current.CancellationToken
        );

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Empty(_permit.Users);
        Assert.Equal(2, (await ListAsync()).Length);
    }

    [Fact]
    public async Task The_home_page_lists_the_routes()
    {
        var home = await _client.GetStringAsync("/", TestContext.Current.CancellationToken);

        Assert.Contains("DELETE /blogs/{id}", home);
    }

    private Task<HttpStatusCode> SignUpAsync(object signup) =>
        SendAsync(HttpMethod.Post, "/signup", null, signup);

    private async Task<HttpStatusCode> SendAsync(
        HttpMethod method,
        string path,
        string? user,
        object? body = null
    )
    {
        using var request = new HttpRequestMessage(method, path);
        if (user is not null)
        {
            request.Headers.Add("X-User", user);
        }
        request.Content = body is null ? null : JsonContent.Create(body);
        using var response = await _client.SendAsync(
            request,
            TestContext.Current.CancellationToken
        );
        return response.StatusCode;
    }

    private async Task<Blog[]> ListAsync()
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, "/blogs");
        request.Headers.Add("X-User", Demo.Owner);
        using var response = await _client.SendAsync(
            request,
            TestContext.Current.CancellationToken
        );
        response.EnsureSuccessStatusCode();
        return (
            await response.Content.ReadFromJsonAsync<Blog[]>(TestContext.Current.CancellationToken)
        )!;
    }
}
