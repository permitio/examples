package com.example.blog;

import io.permit.client.Permit;
import java.io.IOException;
import java.util.List;

/** A {@link FakePermit} and an SDK client pointed at it, for tests outside this package. */
public final class FakePermitAccess implements AutoCloseable {

  private final FakePermit fake;
  private final Permit client;

  public FakePermitAccess() throws IOException {
    fake = new FakePermit();
    client =
        Permit.builder()
            .apiKey("test-environment-key")
            .apiUrl(fake.url())
            .pdpUrl(fake.url())
            .factsViaPdp(true)
            .build();
  }

  /** A client configured like the app's: checks and writes go to the PDP. */
  public Permit client() {
    return client;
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
    client.close();
    fake.close();
  }
}
