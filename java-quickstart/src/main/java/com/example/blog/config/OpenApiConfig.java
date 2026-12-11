package com.example.blog.config;

import io.swagger.v3.oas.annotations.OpenAPIDefinition;
import io.swagger.v3.oas.annotations.enums.SecuritySchemeType;
import io.swagger.v3.oas.annotations.info.Info;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.security.SecurityScheme;
import org.springframework.context.annotation.Configuration;

/** Lets Swagger UI send the user key as a bearer token ("Authorize" button). */
@Configuration
@OpenAPIDefinition(
    info = @Info(title = "Blog API", version = "v1"),
    security = @SecurityRequirement(name = "user-key"))
@SecurityScheme(
    name = "user-key",
    type = SecuritySchemeType.HTTP,
    scheme = "bearer",
    description = "The user key, as passed to /api/users/signup")
public class OpenApiConfig {}
