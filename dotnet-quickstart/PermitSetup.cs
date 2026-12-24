using System.ComponentModel;
using System.Diagnostics;
using PermitSDK;
using PermitSDK.Api;

namespace BlogApi;

/// <summary>
/// Puts the policy and the demo users into a Permit environment, and waits until the PDP answers as
/// the policy says. It is safe to run again.
/// </summary>
internal sealed class PermitSetup(Permit permit, IConfiguration settings, ILogger logger)
{
    /// <summary>The PDP gets a change a few seconds after Permit has stored it.</summary>
    public TimeSpan PdpDeadline { get; init; } = TimeSpan.FromSeconds(90);

    public TimeSpan PdpPause { get; init; } = TimeSpan.FromSeconds(2);

    /// <summary>The folder with main.tf.</summary>
    public string TerraformFolder { get; init; } = Path.GetFullPath("terraform");

    /// <returns>Whether everything is in place. If not, the log says why.</returns>
    public async Task<bool> RunAsync()
    {
        try
        {
            if (!await ApplyPolicyAsync())
            {
                return false;
            }
            await CreateUsersAsync();
            return await WaitForPdpAsync();
        }
        catch (PermitException error)
        {
            logger.LogError("Setup failed. {Reason}", error.Message);
            return false;
        }
    }

    private async Task<bool> ApplyPolicyAsync()
    {
        // The default stays a relative path. With the absolute path of the same file, Terraform can
        // take it for another place, and remove the state.
        var state = settings["TERRAFORM_STATE_PATH"] ?? "terraform.tfstate";
        // Without its state, Terraform would try to create what exists, and fail.
        if (!File.Exists(Path.Combine(TerraformFolder, state)) && await HasPolicyAsync())
        {
            logger.LogWarning(
                "The policy is in this environment, but there is no Terraform state for it at "
                    + "{State}. The policy stays as it is. To apply main.tf again, use a new "
                    + "environment",
                state
            );
            return true;
        }
        return await TerraformAsync(
                "init",
                "-input=false",
                "-lockfile=readonly",
                $"-backend-config=path={state}"
            ) && await TerraformAsync("apply", "-input=false", "-auto-approve");
    }

    private async Task<bool> HasPolicyAsync()
    {
        try
        {
            await permit.Resources.GetAsync("blog");
            return true;
        }
        catch (PermitNotFoundException)
        {
            return false;
        }
    }

    private async Task<bool> TerraformAsync(params string[] arguments)
    {
        var command = new ProcessStartInfo("terraform", arguments)
        {
            WorkingDirectory = TerraformFolder,
        };
        command.Environment["TF_VAR_permit_api_key"] = settings["PERMIT_API_KEY"];
        if (settings["PERMIT_API_URL"] is { Length: > 0 } apiUrl)
        {
            command.Environment["TF_VAR_permit_api_url"] = apiUrl;
        }
        try
        {
            using var terraform = Process.Start(command)!;
            await terraform.WaitForExitAsync();
            if (terraform.ExitCode == 0)
            {
                return true;
            }
            logger.LogError("terraform {Command} failed", arguments[0]);
        }
        catch (Win32Exception error)
        {
            logger.LogError("Terraform did not start. Is it installed? {Reason}", error.Message);
        }
        return false;
    }

    private async Task CreateUsersAsync()
    {
        foreach (var (user, role) in Demo.Users)
        {
            await permit.Users.SyncAsync(new UserCreate { Key = user, Email = user });
            await permit.AssignDemoRoleAsync(user, role);
            logger.LogInformation("{User} has the role {Role}", user, role);
        }
    }

    private async Task<bool> WaitForPdpAsync()
    {
        logger.LogInformation("Waiting until the PDP answers as the policy says");
        var waiting = Stopwatch.StartNew();
        while (true)
        {
            var wrong = await FindWrongAnswersAsync();
            if (wrong.Count == 0)
            {
                logger.LogInformation("Setup is done");
                return true;
            }
            if (waiting.Elapsed > PdpDeadline)
            {
                logger.LogError(
                    "The PDP still does not answer as expected: {Checks}",
                    string.Join("; ", wrong)
                );
                return false;
            }
            await Task.Delay(PdpPause);
        }
    }

    private async Task<List<string>> FindWrongAnswersAsync()
    {
        // One check for each kind of rule in main.tf, allowed and denied.
        (string User, string Action, string? Author, bool Allowed)[] checks =
        [
            (Demo.Viewer, "read", null, true),
            (Demo.Viewer, "write", null, false),
            (Demo.Editor, "write", null, true),
            (Demo.Editor, "delete", Demo.Editor, true),
            (Demo.Editor, "delete", Demo.Owner, false),
            (Demo.Owner, "delete", Demo.Editor, true),
        ];
        var wrong = new List<string>();
        foreach (var (user, action, author, allowed) in checks)
        {
            var blog = new Resource("blog")
            {
                Attributes = author is null
                    ? null
                    : new Dictionary<string, object?> { ["author"] = author },
            };
            var check = $"{user} {action} blog{(author is null ? "" : $" by {author}")}";
            try
            {
                if (await permit.CheckAsync(user, action, blog) != allowed)
                {
                    wrong.Add($"{check} is {(allowed ? "denied" : "allowed")}");
                }
            }
            catch (PermitException error)
            {
                wrong.Add($"{check}: {error.Message}");
            }
        }
        return wrong;
    }
}

internal static class PermitExtensions
{
    /// <summary>Gives the user the role in the demo tenant, if they don't have it yet.</summary>
    public static async Task AssignDemoRoleAsync(
        this Permit permit,
        string user,
        string role,
        CancellationToken cancellationToken = default
    )
    {
        try
        {
            await permit.Users.AssignRoleAsync(
                user,
                new UserRoleCreate { Role = role, Tenant = Demo.Tenant },
                cancellationToken
            );
        }
        catch (PermitConflictException)
        {
            // The user has the role already.
        }
    }
}
