using System.ComponentModel.DataAnnotations;
using BlogApi;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration.Ini;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.FileProviders.Physical;
using PermitSDK;
using PermitSDK.Api;

// It stands in for your sign-in. A real app takes the key of the user from its session or token,
// never from a header that the caller sets.
const string UserHeader = "X-User";

const string Home = """
    Permit.io .NET quickstart: a blog API.

    Send the key of the user in the X-User header, for example X-User: editor@example.com.

      POST   /signup      {"key": "...", "role": "owner|editor|viewer"}  create a user in Permit
      GET    /blogs                                                  list the blogs (read)
      POST   /blogs       {"title": "..."}                           create a blog (write)
      DELETE /blogs/{id}                                             delete a blog (delete)

    """;

var builder = WebApplication.CreateBuilder(args);

// Read .env, as Compose does. A variable that is set in the environment wins over the file.
builder.Configuration.Sources.Insert(
    0,
    new IniConfigurationSource
    {
        // By default, a file provider hides the files whose name starts with a dot.
        FileProvider = new PhysicalFileProvider(
            builder.Environment.ContentRootPath,
            ExclusionFilters.None
        ),
        Path = ".env",
        Optional = true,
    }
);
if (string.IsNullOrWhiteSpace(builder.Configuration["PERMIT_API_KEY"]))
{
    Console.Error.WriteLine(
        "PERMIT_API_KEY is not set. Copy .env.example to .env, and set it to the API key of an "
            + "environment in Permit (Settings > API Keys)."
    );
    return 1;
}

// One client for the whole application.
builder.Services.AddSingleton(services => new Permit(
    new PermitClientOptions
    {
        ApiKey = builder.Configuration["PERMIT_API_KEY"],
        ApiUrl = builder.Configuration.GetValue<Uri>("PERMIT_API_URL"),
        PdpUrl = builder.Configuration.GetValue<Uri>("PERMIT_PDP_URL"),
        PdpTimeout = TimeSpan.FromSeconds(5),
    },
    services.GetRequiredService<ILoggerFactory>()
));
builder.Services.AddSingleton<BlogStore>();
builder.Services.AddProblemDetails();
builder.Services.AddValidation();

var app = builder.Build();
var permit = app.Services.GetRequiredService<Permit>();

if (args is ["setup"])
{
    return await new PermitSetup(permit, app.Configuration, app.Logger).RunAsync() ? 0 : 1;
}

app.UseStatusCodePages();
app.MapGet("/", () => Home);

// Picking your own role is a shortcut for the demo. A real app assigns roles another way.
app.MapPost(
    "/signup",
    async (Signup signup, CancellationToken cancellationToken) =>
    {
        try
        {
            await permit.Users.SyncAsync(new UserCreate { Key = signup.Key }, cancellationToken);
            if (signup.Role is not null)
            {
                await permit.Users.AssignRoleAsync(
                    signup.Key,
                    new UserRoleCreate { Role = signup.Role, Tenant = Demo.Tenant },
                    cancellationToken
                );
            }
            return Results.Json(signup, statusCode: StatusCodes.Status201Created);
        }
        catch (ArgumentException)
        {
            // The key becomes a part of a URL, so the client refuses some keys and sends nothing.
            return Results.Problem(
                "Permit can't take this key, for example because it has a slash.",
                statusCode: StatusCodes.Status400BadRequest
            );
        }
        catch (PermitException error)
        {
            app.Logger.LogError(error, "Permit did not save the user");
            return Results.Problem(
                "Permit did not save the user. Check PERMIT_API_KEY and PERMIT_API_URL.",
                statusCode: StatusCodes.Status502BadGateway
            );
        }
    }
);

var blogs = app.MapGroup("/blogs")
    .AddEndpointFilter(
        async (context, next) =>
            string.IsNullOrWhiteSpace(context.HttpContext.Request.Headers[UserHeader])
                ? Results.Problem(
                    $"Send the key of the user in the {UserHeader} header.",
                    statusCode: StatusCodes.Status401Unauthorized
                )
                : await next(context)
    );

blogs.MapGet(
    "/",
    async (
        BlogStore store,
        CancellationToken cancellationToken,
        [FromHeader(Name = UserHeader)] string user = ""
    ) =>
        await RefuseAsync(user, "read", new Resource("blog"), cancellationToken)
        ?? Results.Ok(store.List())
);

blogs.MapPost(
    "/",
    async (
        NewBlog blog,
        BlogStore store,
        CancellationToken cancellationToken,
        [FromHeader(Name = UserHeader)] string user = ""
    ) =>
        await RefuseAsync(user, "write", new Resource("blog"), cancellationToken)
        ?? Results.Json(store.Add(blog.Title, user), statusCode: StatusCodes.Status201Created)
);

blogs.MapDelete(
    "/{id:int}",
    async (
        int id,
        BlogStore store,
        CancellationToken cancellationToken,
        [FromHeader(Name = UserHeader)] string user = ""
    ) =>
    {
        if (store.Find(id) is not { } blog)
        {
            return Results.NotFound();
        }
        // The author goes with the check. The PDP allows the delete if the role of the user does
        // (RBAC: an owner), or if the user is an editor and the author (ABAC: the resource set
        // own_blogs in terraform/main.tf).
        var resource = new Resource("blog")
        {
            Key = $"{blog.Id}",
            Attributes = new Dictionary<string, object?> { ["author"] = blog.Author },
        };
        if (await RefuseAsync(user, "delete", resource, cancellationToken) is { } refusal)
        {
            return refusal;
        }
        store.Delete(id);
        return Results.NoContent();
    }
);

await app.RunAsync();
return 0;

// Asks the PDP, and returns null if the user may do the action. Otherwise it returns the answer for
// the caller. A check that fails is no decision, so the action is not done then either.
async Task<IResult?> RefuseAsync(
    string user,
    string action,
    Resource resource,
    CancellationToken cancellationToken
)
{
    try
    {
        return await permit.CheckAsync(user, action, resource, cancellationToken: cancellationToken)
            ? null
            : Results.Problem(
                $"Permit denied {user} the action {action}.",
                statusCode: StatusCodes.Status403Forbidden
            );
    }
    catch (PermitException error)
    {
        app.Logger.LogError(error, "The permission check failed");
        return Results.Problem(
            "The permission check failed. Is the PDP running at PERMIT_PDP_URL?",
            statusCode: StatusCodes.Status503ServiceUnavailable
        );
    }
}

// The validation of ASP.NET Core checks only public types.
public sealed record Signup(
    [Required] string Key,
    [AllowedValues(null, Demo.OwnerRole, Demo.EditorRole, Demo.ViewerRole)] string? Role
);

public sealed record NewBlog([Required] string Title);
