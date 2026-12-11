package com.example.blog;

import io.permit.sdk.Permit;
import io.permit.sdk.PermitConfig;
import java.io.IOException;
import java.util.List;

/** A {@link FakePermit} and an SDK client pointed at it, for tests outside this package. */
public final class FakePermitAccess implements AutoCloseable {

  private final FakePermit fake;

  public FakePermitAccess() throws IOException {
    fake = new FakePermit();
  }

  /** A client configured like the app's: checks and writes go to the PDP. */
  public Permit client() {
    return new Permit(
        new PermitConfig.Builder("test-environment-key")
            .withApiUrl(fake.url())
            .withPdpAddress(fake.url())
            .withProxyFactsViaPdp(true)
            .build());
  }

  public void addInstance(String resource, String key) {
    fake.addInstance(resource, key);
  }

  public void failOn(String pathPrefix, int status) {
    fake.failOn(pathPrefix, status);
  }

  /** The {@code resource:key} of each instance deleted, in order. */
  public List<String> deletedInstances() {
    String prefix = "/facts/resource_instances/";
    return fake.factCalls().stream()
        .filter(call -> call.method().equals("DELETE") && call.path().startsWith(prefix))
        .map(call -> call.path().substring(prefix.length()))
        .toList();
  }

  @Override
  public void close() {
    fake.close();
  }
}
