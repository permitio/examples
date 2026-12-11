package com.example.blog;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

class OpenApiTest extends ApiTestBase {

  @Test
  void theOpenApiDocumentListsEveryRouteWithTheBearerScheme() throws Exception {
    var result = mvc.perform(mvc.get().uri("/v3/api-docs"));

    assertThat(result).hasStatus(HttpStatus.OK);
    String body = result.getResponse().getContentAsString();
    assertThat(body)
        .contains(
            "\"/api/blogs\"",
            "\"/api/blogs/{id}\"",
            "\"/api/blogs/{id}/comments\"",
            "\"/api/blogs/{id}/comments/{commentId}\"",
            "\"/api/users/signup\"",
            "\"/api/users/assign-role\"",
            "\"scheme\":\"bearer\"");
    assertThat(body).doesNotContain("\"name\":\"user\"");
  }

  @Test
  void swaggerUiIsServed() {
    assertThat(mvc.perform(mvc.get().uri("/swagger-ui/index.html"))).hasStatus(HttpStatus.OK);
  }
}
