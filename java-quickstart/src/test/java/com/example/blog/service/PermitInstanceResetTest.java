package com.example.blog.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.example.blog.FakePermitAccess;
import io.permit.sdk.api.PermitApiError;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.DefaultApplicationArguments;

class PermitInstanceResetTest {

  private FakePermitAccess permit;

  @BeforeEach
  void start() throws Exception {
    permit = new FakePermitAccess();
  }

  @AfterEach
  void stop() {
    permit.close();
  }

  @Test
  void deletesOnlyBlogAndCommentInstancesOnEveryPage() throws Exception {
    for (int i = 1; i <= 150; i++) {
      permit.addInstance("blog", Integer.toString(i));
    }
    permit.addInstance("comment", "7");
    permit.addInstance("document", "keep-me");

    new PermitInstanceReset(permit.client()).run(new DefaultApplicationArguments());

    assertThat(permit.deletedInstances())
        .hasSize(151)
        .contains("blog:1", "blog:150", "comment:7")
        .doesNotContain("document:keep-me");
  }

  @Test
  void doesNothingInAnEmptyEnvironment() throws Exception {
    new PermitInstanceReset(permit.client()).run(new DefaultApplicationArguments());

    assertThat(permit.deletedInstances()).isEmpty();
  }

  @Test
  void stopsTheStartWhenPermitFails() {
    permit.failOn("/facts/resource_instances", 503);

    assertThatThrownBy(
            () -> new PermitInstanceReset(permit.client()).run(new DefaultApplicationArguments()))
        .isInstanceOf(PermitApiError.class);
  }
}
