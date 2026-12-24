package com.example.blog.service;

import io.permit.client.Permit;
import io.permit.client.model.ResourceInstanceRead;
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
  private static final Set<String> TYPES = Set.of(BlogService.BLOG, BlogService.COMMENT);

  private final Permit permit;

  public PermitInstanceReset(Permit permit) {
    this.permit = permit;
  }

  @Override
  public void run(ApplicationArguments args) {
    // Every page is read before the first delete, because a delete moves the pages after it.
    List<String> stale = new ArrayList<>();
    for (ResourceInstanceRead instance : permit.resourceInstances().all()) {
      if (TYPES.contains(instance.resource())) {
        stale.add(instance.resource() + ":" + instance.key());
      }
    }
    for (String instance : stale) {
      permit.resourceInstances().delete(instance);
    }
    log.info(
        "Deleted {} blog and comment instances left in Permit by a previous run", stale.size());
  }
}
