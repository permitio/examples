using System.Collections.Concurrent;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;

namespace BlogApi.Tests;

/// <summary>
/// A local server that answers as Permit and a PDP do with the policy of terraform/main.tf, so the
/// tests use the real SDK.
/// </summary>
internal sealed class FakePermit : IAsyncDisposable
{
    private readonly WebApplication _server;

    private FakePermit(WebApplication server) => _server = server;

    public string Url => _server.Urls.Single();

    /// <summary>The role of each user in the tenant "default".</summary>
    public ConcurrentDictionary<string, string> Roles { get; } = new();

    public ConcurrentBag<string> Users { get; } = [];

    public bool HasPolicy { get; set; }

    /// <summary>If it is set, the server answers every request with this status.</summary>
    public int? Failure { get; set; }

    public static async Task<FakePermit> StartAsync()
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Logging.ClearProviders();
        var server = builder.Build();
        var fake = new FakePermit(server);
        fake.MapRoutes();
        await server.StartAsync();
        return fake;
    }

    public ValueTask DisposeAsync() => _server.DisposeAsync();

    private void MapRoutes()
    {
        _server.Use(
            (context, next) =>
            {
                if (Failure is not { } status)
                {
                    return next(context);
                }
                context.Response.StatusCode = status;
                return Task.CompletedTask;
            }
        );
        _server.MapPost("/allowed", (JsonElement check) => new { allow = IsAllowed(check) });
        _server.MapGet("/v2/api-key/scope", () => Entity());
        _server.MapGet(
            "/v2/schema/{project}/{environment}/resources/blog",
            () => HasPolicy ? Results.Json(Entity("blog")) : Results.NotFound()
        );
        _server.MapPut(
            "/v2/facts/{project}/{environment}/users/{user}",
            (string user) =>
            {
                Users.Add(user);
                return Entity(user);
            }
        );
        _server.MapPost(
            "/v2/facts/{project}/{environment}/users/{user}/roles",
            (string user, JsonElement assignment) =>
            {
                var role = assignment.GetProperty("role").GetString()!;
                Assert.Equal("default", assignment.GetProperty("tenant").GetString());
                if (!Roles.TryAdd(user, role))
                {
                    return Results.Conflict();
                }
                var reply = Entity();
                reply["user"] = user;
                reply["role"] = role;
                reply["tenant"] = "default";
                reply["user_id"] = reply["role_id"] = reply["tenant_id"] = Guid.Empty;
                return Results.Json(reply);
            }
        );
    }

    private bool IsAllowed(JsonElement check)
    {
        var user = check.GetProperty("user").GetProperty("key").GetString()!;
        var resource = check.GetProperty("resource");
        Assert.Equal("blog", resource.GetProperty("type").GetString());
        Assert.Equal("default", resource.GetProperty("tenant").GetString());
        var isAuthor =
            resource.TryGetProperty("attributes", out var attributes)
            && attributes.GetProperty("author").GetString() == user;
        return (Roles.GetValueOrDefault(user), check.GetProperty("action").GetString()) switch
        {
            ("owner", "read" or "write" or "delete") => true,
            ("editor", "read" or "write") => true,
            ("editor", "delete") => isAuthor,
            ("viewer", "read") => true,
            _ => false,
        };
    }

    private static Dictionary<string, object> Entity(string? key = null)
    {
        var entity = new Dictionary<string, object>
        {
            ["id"] = Guid.Empty,
            ["organization_id"] = Guid.Empty,
            ["project_id"] = Guid.Empty,
            ["environment_id"] = Guid.Empty,
            ["created_at"] = DateTimeOffset.UnixEpoch,
            ["updated_at"] = DateTimeOffset.UnixEpoch,
        };
        if (key is not null)
        {
            entity["key"] = entity["name"] = key;
        }
        return entity;
    }
}
