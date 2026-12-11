package com.example.blog;

import java.io.IOException;
import java.io.UncheckedIOException;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MockMvcTester.MockMvcRequestBuilder;

/** Runs the whole app against one {@link FakePermit}, which every test resets first. */
@SpringBootTest
@AutoConfigureMockMvc
abstract class ApiTestBase {

  static final FakePermit PERMIT = startFake();

  @Autowired MockMvcTester mvc;

  @DynamicPropertySource
  static void permitProperties(DynamicPropertyRegistry registry) {
    registry.add("permit.api-key", () -> "test-environment-key");
    registry.add("permit.api-url", PERMIT::url);
    registry.add("permit.pdp-url", PERMIT::url);
  }

  @BeforeEach
  void resetPermit() {
    PERMIT.reset();
  }

  static MockMvcRequestBuilder as(String userKey, MockMvcRequestBuilder request) {
    return request.header(HttpHeaders.AUTHORIZATION, "Bearer " + userKey);
  }

  static MockMvcRequestBuilder json(MockMvcRequestBuilder request, String body) {
    return request.contentType(MediaType.APPLICATION_JSON).content(body);
  }

  private static FakePermit startFake() {
    try {
      return new FakePermit();
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }
}
