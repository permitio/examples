package com.example.blog.service;

import static com.example.blog.service.Authorizer.TENANT;

import com.example.blog.model.Blog;
import com.example.blog.model.Comment;
import com.example.blog.web.ApiErrors.NotFoundException;
import com.example.blog.web.ApiErrors.PermitUnavailableException;
import io.permit.sdk.Permit;
import io.permit.sdk.api.PermitApiError;
import io.permit.sdk.api.PermitContextError;
import io.permit.sdk.enforcement.Resource;
import io.permit.sdk.enforcement.User;
import io.permit.sdk.openapi.models.RelationshipTupleCreate;
import io.permit.sdk.openapi.models.ResourceInstanceCreate;
import io.permit.sdk.openapi.models.RoleAssignmentCreate;
import java.io.IOException;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentSkipListMap;
import java.util.concurrent.atomic.AtomicInteger;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;

/**
 * Blogs and comments, kept in memory. Every method asks Permit first.
 *
 * <ul>
 *   <li>RBAC: the {@code viewer}, {@code editor} and {@code admin} roles, checked against the
 *       resource type.
 *   <li>ABAC: the {@code author} attribute sent with each check, which the {@code own_blog} and
 *       {@code own_comment} resource sets compare with the user key.
 *   <li>ReBAC: each blog is a resource instance whose creator gets its {@code author} role, and
 *       each comment is an instance whose {@code parent} is the blog. A blog's author therefore
 *       gets the {@code moderator} role on its comments.
 * </ul>
 */
@Service
public class BlogService {

  /** The Permit resource type of a blog post. */
  public static final String BLOG = "blog";

  /** The Permit resource type of a comment. */
  public static final String COMMENT = "comment";

  private final Map<Integer, Blog> blogs = new ConcurrentSkipListMap<>();
  private final AtomicInteger blogIds = new AtomicInteger();
  private final AtomicInteger commentIds = new AtomicInteger();
  private final Authorizer authorizer;
  private final Permit permit;

  public BlogService(Authorizer authorizer, Permit permit) {
    this.authorizer = authorizer;
    this.permit = permit;
  }

  public List<Blog> getAllBlogs(@Nullable User user) {
    authorizer.authorize(user, "read", resourceType(BLOG));
    return List.copyOf(blogs.values());
  }

  public Blog getBlog(@Nullable User user, int id) {
    authorizer.authorize(user, "read", resourceType(BLOG));
    return findBlog(id);
  }

  /** Creates the blog, its resource instance in Permit and the creator's {@code author} role. */
  public Blog addBlog(@Nullable User user, String content) {
    authorizer.authorize(user, "create", resourceType(BLOG));
    Blog blog = new Blog(blogIds.incrementAndGet(), requireUser(user).getKey(), content);
    String key = Integer.toString(blog.getId());
    callPermit(
        "create resource instance " + BLOG + ":" + key,
        () ->
            permit.api.resourceInstances.create(
                new ResourceInstanceCreate(key, BLOG).withTenant(TENANT)));
    callPermit(
        "assign role author on " + BLOG + ":" + key,
        () ->
            permit.api.roleAssignments.assign(
                new RoleAssignmentCreate("author", blog.getAuthor())
                    .withResourceInstance(BLOG + ":" + key)
                    .withTenant(TENANT)));
    blogs.put(blog.getId(), blog);
    return blog;
  }

  public Blog updateBlog(@Nullable User user, int id, String content) {
    Blog blog = findBlog(id);
    authorizer.authorize(user, "update", resource(BLOG, blog.getId(), blog.getAuthor()));
    blog.setContent(content);
    return blog;
  }

  /** Deletes the blog with its comments, here and in Permit. */
  public void deleteBlog(@Nullable User user, int id) {
    Blog blog = findBlog(id);
    authorizer.authorize(user, "delete", resource(BLOG, blog.getId(), blog.getAuthor()));
    for (Comment comment : blog.getComments()) {
      deleteInstance(COMMENT, comment.getId());
    }
    deleteInstance(BLOG, id);
    blogs.remove(id);
  }

  /** Creates the comment and its resource instance, with the blog as its {@code parent}. */
  public Comment addComment(@Nullable User user, int blogId, String content) {
    authorizer.authorize(user, "create", resourceType(COMMENT));
    Blog blog = findBlog(blogId);
    Comment comment =
        new Comment(commentIds.incrementAndGet(), blogId, requireUser(user).getKey(), content);
    String key = Integer.toString(comment.getId());
    callPermit(
        "create resource instance " + COMMENT + ":" + key,
        () ->
            permit.api.resourceInstances.create(
                new ResourceInstanceCreate(key, COMMENT).withTenant(TENANT)));
    callPermit(
        "relate " + BLOG + ":" + blogId + " as parent of " + COMMENT + ":" + key,
        () ->
            permit.api.relationshipTuples.create(
                new RelationshipTupleCreate(BLOG + ":" + blogId, "parent", COMMENT + ":" + key)
                    .withTenant(TENANT)));
    blog.addComment(comment);
    return comment;
  }

  public Comment updateComment(@Nullable User user, int blogId, int commentId, String content) {
    Comment comment = findComment(blogId, commentId);
    authorizer.authorize(user, "update", resource(COMMENT, commentId, comment.getAuthor()));
    comment.setContent(content);
    return comment;
  }

  public void deleteComment(@Nullable User user, int blogId, int commentId) {
    Comment comment = findComment(blogId, commentId);
    authorizer.authorize(user, "delete", resource(COMMENT, commentId, comment.getAuthor()));
    deleteInstance(COMMENT, commentId);
    findBlog(blogId).removeComment(commentId);
  }

  private Blog findBlog(int id) {
    Blog blog = blogs.get(id);
    if (blog == null) {
      throw new NotFoundException("No blog with id " + id + ".");
    }
    return blog;
  }

  private Comment findComment(int blogId, int commentId) {
    return findBlog(blogId)
        .findComment(commentId)
        .orElseThrow(() ->
            new NotFoundException("No comment with id " + commentId + " on blog " + blogId + "."));
  }

  private void deleteInstance(String type, int id) {
    String instance = type + ":" + id;
    callPermit(
        "delete resource instance " + instance,
        () -> {
          permit.api.resourceInstances.delete(instance);
          return null;
        });
  }

  private static Resource resourceType(String type) {
    return new Resource.Builder(type).withTenant(TENANT).build();
  }

  /** A resource instance, with the {@code author} attribute that the ABAC rules compare. */
  private static Resource resource(String type, int id, String author) {
    HashMap<String, Object> attributes = new HashMap<>();
    attributes.put("author", author);
    return new Resource.Builder(type)
        .withKey(Integer.toString(id))
        .withTenant(TENANT)
        .withAttributes(attributes)
        .build();
  }

  /** Authorization has already failed for a null user, so this only narrows the type. */
  private static User requireUser(@Nullable User user) {
    if (user == null) {
      throw new IllegalStateException("authorize() let a request without a user through");
    }
    return user;
  }

  private static void callPermit(String operation, PermitCall call) {
    try {
      call.run();
    } catch (IOException | PermitApiError | PermitContextError e) {
      throw new PermitUnavailableException(operation, e);
    }
  }

  @FunctionalInterface
  private interface PermitCall {
    @Nullable Object run() throws IOException, PermitApiError, PermitContextError;
  }
}
