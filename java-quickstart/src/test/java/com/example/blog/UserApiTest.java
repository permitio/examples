package com.example.blog;

import static org.assertj.core.api.Assertions.assertThat;

import com.example.blog.FakePermit.Call;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpStatus;

class UserApiTest extends ApiTestBase {

  @Test
  void signupSyncsTheUserToPermit() {
    assertThat(mvc.perform(json(mvc.post().uri("/api/users/signup"), "{\"key\":\"alice\"}")))
        .hasStatus(HttpStatus.CREATED)
        .bodyJson()
        .extractingPath("$.key")
        .isEqualTo("alice");

    Call sync = PERMIT.factCalls().getFirst();
    assertThat(sync.method()).isEqualTo("PUT");
    assertThat(sync.path()).isEqualTo("/facts/users/alice");
    assertThat(sync.body().path("key").asString()).isEqualTo("alice");
  }

  @ParameterizedTest
  @ValueSource(strings = {"{}", "{\"key\":\"\"}", "{\"key\":\"has space\"}", "{\"key\":\"-x\"}"})
  void signupRejectsAnInvalidKey(String body) {
    assertThat(mvc.perform(json(mvc.post().uri("/api/users/signup"), body)))
        .hasStatus(HttpStatus.BAD_REQUEST);
    assertThat(PERMIT.factCalls()).isEmpty();
  }

  @Test
  void signupReportsAPermitFailure() {
    PERMIT.failOn("/facts/users", 500);

    assertThat(mvc.perform(json(mvc.post().uri("/api/users/signup"), "{\"key\":\"alice\"}")))
        .hasStatus(HttpStatus.BAD_GATEWAY);
  }

  @Test
  void assignRoleGivesTheCallerTheRoleInTheDefaultTenant() {
    assertThat(
            mvc.perform(
                as(
                    "alice",
                    json(mvc.post().uri("/api/users/assign-role"), "{\"role\":\"editor\"}"))))
        .hasStatus(HttpStatus.NO_CONTENT);

    Call assign = PERMIT.factCalls().getFirst();
    assertThat(assign.method()).isEqualTo("POST");
    assertThat(assign.path()).isEqualTo("/facts/users/alice/roles");
    assertThat(assign.body().path("role").asString()).isEqualTo("editor");
    assertThat(assign.body().path("tenant").asString()).isEqualTo("default");
  }

  @Test
  void assigningARoleTheUserAlreadyHasSucceeds() {
    PERMIT.failOn("/facts/users/alice/roles", 409);

    assertThat(
            mvc.perform(
                as(
                    "alice",
                    json(mvc.post().uri("/api/users/assign-role"), "{\"role\":\"viewer\"}"))))
        .hasStatus(HttpStatus.NO_CONTENT);
  }

  @Test
  void assignRoleReportsAPermitFailure() {
    PERMIT.failOn("/facts/users/alice/roles", 500);

    assertThat(
            mvc.perform(
                as(
                    "alice",
                    json(mvc.post().uri("/api/users/assign-role"), "{\"role\":\"viewer\"}"))))
        .hasStatus(HttpStatus.BAD_GATEWAY);
  }

  @Test
  void assignRoleNeedsAUser() {
    assertThat(mvc.perform(json(mvc.post().uri("/api/users/assign-role"), "{\"role\":\"viewer\"}")))
        .hasStatus(HttpStatus.UNAUTHORIZED);
    assertThat(PERMIT.factCalls()).isEmpty();
  }

  @ParameterizedTest
  @ValueSource(strings = {"{}", "{\"role\":\"author\"}", "{\"role\":\"root\"}"})
  void assignRoleRejectsARoleMainTfDoesNotDefineAtTheTopLevel(String body) {
    assertThat(mvc.perform(as("alice", json(mvc.post().uri("/api/users/assign-role"), body))))
        .hasStatus(HttpStatus.BAD_REQUEST);
    assertThat(PERMIT.factCalls()).isEmpty();
  }
}
