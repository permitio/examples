using System.Runtime.Versioning;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using PermitSDK;

namespace BlogApi.Tests;

/// <summary>A script stands in for Terraform. It records how the setup calls it.</summary>
[UnsupportedOSPlatform("windows")]
public sealed class PermitSetupTests : IAsyncLifetime
{
    private readonly DirectoryInfo _folder = Directory.CreateTempSubdirectory("blog-api-");
    private readonly string _path = Environment.GetEnvironmentVariable("PATH")!;
    private FakePermit _permit = null!;

    private string State => Path.Combine(_folder.FullName, "terraform.tfstate");

    private string Calls => Path.Combine(_folder.FullName, "calls.txt");

    public async ValueTask InitializeAsync() => _permit = await FakePermit.StartAsync();

    public async ValueTask DisposeAsync()
    {
        Environment.SetEnvironmentVariable("PATH", _path);
        _folder.Delete(recursive: true);
        await _permit.DisposeAsync();
    }

    [Fact]
    public async Task Applies_the_policy_and_gives_each_demo_user_a_role()
    {
        InstallTerraform("exit 0");

        Assert.True(await RunAsync());

        Assert.Equal(
            [
                "test "
                    + _permit.Url
                    + " init -input=false -lockfile=readonly"
                    + " -backend-config=path=terraform.tfstate",
                $"test {_permit.Url} apply -input=false -auto-approve",
            ],
            await File.ReadAllLinesAsync(Calls, TestContext.Current.CancellationToken)
        );
        Assert.Equal(Demo.Users.ToDictionary(), _permit.Roles);
    }

    [Fact]
    public async Task Keeps_a_policy_that_has_no_state()
    {
        InstallTerraform("exit 1");
        _permit.HasPolicy = true;

        Assert.True(await RunAsync());

        Assert.False(File.Exists(Calls));
        Assert.Equal(Demo.Users.ToDictionary(), _permit.Roles);
    }

    [Fact]
    public async Task Applies_the_policy_again_if_there_is_a_state()
    {
        InstallTerraform("exit 0");
        _permit.HasPolicy = true;
        await File.WriteAllTextAsync(State, "{}", TestContext.Current.CancellationToken);

        Assert.True(await RunAsync());
        Assert.True(await RunAsync());

        var calls = await File.ReadAllLinesAsync(Calls, TestContext.Current.CancellationToken);
        Assert.Equal(4, calls.Length);
    }

    [Fact]
    public async Task Fails_if_Terraform_fails()
    {
        InstallTerraform("exit 1");

        Assert.False(await RunAsync());
        Assert.Empty(_permit.Roles);
    }

    [Fact]
    public async Task Fails_if_Terraform_is_not_installed()
    {
        Environment.SetEnvironmentVariable("PATH", _folder.FullName);

        Assert.False(await RunAsync());
        Assert.Empty(_permit.Roles);
    }

    [Fact]
    public async Task Fails_if_Permit_refuses_the_key()
    {
        InstallTerraform("exit 0");
        _permit.Failure = 401;

        Assert.False(await RunAsync());
        Assert.False(File.Exists(Calls));
    }

    [Fact]
    public async Task Fails_if_the_PDP_does_not_get_the_policy()
    {
        InstallTerraform("exit 0");
        // Someone gave the viewer another role, so the PDP allows them to write.
        _permit.Roles[Demo.Viewer] = "owner";

        Assert.False(await RunAsync());
    }

    private void InstallTerraform(string result)
    {
        Assert.SkipWhen(OperatingSystem.IsWindows(), "The script needs a Unix shell.");
        var bin = Directory.CreateDirectory(Path.Combine(_folder.FullName, "bin")).FullName;
        var script = Path.Combine(bin, "terraform");
        File.WriteAllText(
            script,
            $"""
            #!/bin/sh
            echo "$TF_VAR_permit_api_key $TF_VAR_permit_api_url $*" >> "{Calls}"
            {result}

            """
        );
        File.SetUnixFileMode(script, UnixFileMode.UserRead | UnixFileMode.UserExecute);
        Environment.SetEnvironmentVariable("PATH", bin + Path.PathSeparator + _path);
    }

    private async Task<bool> RunAsync()
    {
        var url = new Uri(_permit.Url);
        using var permit = new Permit(
            new PermitClientOptions
            {
                ApiKey = "test",
                ApiUrl = url,
                PdpUrl = url,
            }
        );
        var settings = new ConfigurationBuilder()
            .AddInMemoryCollection(
                new Dictionary<string, string?>
                {
                    ["PERMIT_API_KEY"] = "test",
                    ["PERMIT_API_URL"] = _permit.Url,
                }
            )
            .Build();
        var setup = new PermitSetup(permit, settings, NullLogger.Instance)
        {
            PdpDeadline = TimeSpan.Zero,
            PdpPause = TimeSpan.Zero,
            TerraformFolder = _folder.FullName,
        };
        return await setup.RunAsync();
    }
}
