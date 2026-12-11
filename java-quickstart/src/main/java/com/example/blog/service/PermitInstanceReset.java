package com.example.blog.service;

import io.permit.sdk.Permit;
import io.permit.sdk.api.PermitApiError;
import io.permit.sdk.api.PermitContextError;
import io.permit.sdk.openapi.models.ResourceInstanceRead;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.stereotype.Component;

/**
 * Deletes the blog and comment instances a previous run left in Permit.
 *
 * <p>The app keeps blogs in memory and numbers them from 1, so after a restart Permit would still
 * hold {@code blog:1}, with the previous author's role on it. Starting from an empty Permit keeps
 * both sides in step.
 */
@Component
public class PermitInstanceReset implements ApplicationRunner {

  private static final Logger log = LoggerFactory.getLogger(PermitInstanceReset.class);
  private static final int PAGE_SIZE = 100;
  private static final Set<String> TYPES = Set.of(BlogService.BLOG, BlogService.COMMENT);

  private final Permit permit;

  public PermitInstanceReset(Permit permit) {
    this.permit = permit;
  }

  @Override
  public void run(ApplicationArguments args)
      throws IOException, PermitApiError, PermitContextError {
    List<String> stale = new ArrayList<>();
    for (int page = 1; ; page++) {
      ResourceInstanceRead[] instances = permit.api.resourceInstances.list(page, PAGE_SIZE);
      for (ResourceInstanceRead instance : instances) {
        if (TYPES.contains(instance.resource)) {
          stale.add(instance.resource + ":" + instance.key);
        }
      }
      if (instances.length < PAGE_SIZE) {
        break;
      }
    }
    for (String instance : stale) {
      permit.api.resourceInstances.delete(instance);
    }
    log.info(
        "Deleted {} blog and comment instances left in Permit by a previous run", stale.size());
  }
}
