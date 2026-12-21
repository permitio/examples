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
  void theOpenApiDocumentListsTheErrorResponsesOfEachRoute() throws Exception {
    var result = mvc.perform(mvc.get().uri("/v3/api-docs"));

    assertThat(result)
        .bodyJson()
        .satisfies(json -> {
          assertThat(json)
              .extractingPath("$.paths['/api/blogs/{id}'].put.responses")
              .asMap()
              .containsKeys("200", "400", "401", "403", "404", "502");
          assertThat(json)
              .extractingPath("$.paths['/api/blogs'].get.responses")
              .asMap()
              .containsKeys("200", "401", "403", "502")
              .doesNotContainKey("404");
          assertThat(json)
              .extractingPath("$.paths['/api/users/signup'].post.responses")
              .asMap()
              .containsKeys("201", "400", "502")
              .doesNotContainKeys("401", "403");
          assertThat(json)
              .extractingPath("$.components.schemas.Problem.properties")
              .asMap()
              .containsKeys("title", "status", "detail");
        });
  }

  @Test
  void swaggerUiIsServed() {
    assertThat(mvc.perform(mvc.get().uri("/swagger-ui/index.html"))).hasStatus(HttpStatus.OK);
  }
}
