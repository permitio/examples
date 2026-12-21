package com.example.blog.config;

import io.swagger.v3.oas.annotations.OpenAPIDefinition;
import io.swagger.v3.oas.annotations.enums.SecuritySchemeType;
import io.swagger.v3.oas.annotations.info.Info;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.security.SecurityScheme;
import io.swagger.v3.oas.models.Operation;
import io.swagger.v3.oas.models.media.Content;
import io.swagger.v3.oas.models.media.IntegerSchema;
import io.swagger.v3.oas.models.media.MediaType;
import io.swagger.v3.oas.models.media.ObjectSchema;
import io.swagger.v3.oas.models.media.Schema;
import io.swagger.v3.oas.models.media.StringSchema;
import io.swagger.v3.oas.models.responses.ApiResponse;
import java.util.Map;
import org.springdoc.core.customizers.OpenApiCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * The OpenAPI document behind Swagger UI: the bearer scheme for the user key ("Authorize"), and the
 * error responses each route can return.
 */
@Configuration
@OpenAPIDefinition(
    info = @Info(title = "Blog API", version = "v1"),
    security = @SecurityRequirement(name = "user-key"))
@SecurityScheme(
    name = "user-key",
    type = SecuritySchemeType.HTTP,
    scheme = "bearer",
    description = "The user key, as passed to /api/users/signup")
public class OpenApiConfig {

  private static final String BLOGS_PATH = "/api/blogs";

  private static final String PROBLEM_SCHEMA = "Problem";

  private static final Map<String, String> EVERY_ROUTE_ERRORS =
      Map.of(
          "400", "The body or a path parameter is invalid",
          "502", "The call to the PDP or the Permit API failed; nothing was allowed");

  private static final Map<String, String> BLOG_ROUTE_ERRORS =
      Map.of(
          "401", "No user: send Authorization: Bearer <user key>",
          "403", "Permit denied the action");

  private static final Map<String, String> BLOG_ID_ROUTE_ERRORS =
      Map.of("404", "No blog or comment with that ID");

  @Bean
  OpenApiCustomizer errorResponses() {
    return openApi -> {
      openApi.getComponents().addSchemas(PROBLEM_SCHEMA, problemSchema());
      openApi
          .getPaths()
          .forEach((path, item) ->
              item.readOperations()
                  .forEach(operation -> {
                    addErrors(operation, EVERY_ROUTE_ERRORS);
                    if (path.startsWith(BLOGS_PATH)) {
                      addErrors(operation, BLOG_ROUTE_ERRORS);
                    }
                    if (path.startsWith(BLOGS_PATH + "/{id}")) {
                      addErrors(operation, BLOG_ID_ROUTE_ERRORS);
                    }
                  }));
    };
  }

  private static ObjectSchema problemSchema() {
    var schema = new ObjectSchema();
    schema.setDescription("An RFC 9457 problem");
    schema.addProperty("title", new StringSchema());
    schema.addProperty("status", new IntegerSchema());
    schema.addProperty("detail", new StringSchema());
    return schema;
  }

  private static void addErrors(Operation operation, Map<String, String> errors) {
    errors.forEach((code, description) ->
        operation
            .getResponses()
            .addApiResponse(
                code,
                new ApiResponse()
                    .description(description)
                    .content(
                        new Content()
                            .addMediaType(
                                "application/problem+json",
                                new MediaType()
                                    .schema(
                                        new Schema<Object>()
                                            .$ref("#/components/schemas/" + PROBLEM_SCHEMA))))));
  }
}
