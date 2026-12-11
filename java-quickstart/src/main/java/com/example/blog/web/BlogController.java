package com.example.blog.web;

import static com.example.blog.web.CurrentUserInterceptor.USER_ATTRIBUTE;

import com.example.blog.model.Blog;
import com.example.blog.model.Comment;
import com.example.blog.service.BlogService;
import com.example.blog.web.ApiErrors.BadRequestException;
import io.permit.sdk.enforcement.User;
import java.util.List;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** Blogs and their comments. */
@RestController
@RequestMapping("/api/blogs")
public class BlogController {

  private static final int MAX_CONTENT_LENGTH = 10_000;

  private final BlogService blogService;

  public BlogController(BlogService blogService) {
    this.blogService = blogService;
  }

  /** The body of a create or update request. */
  public record ContentRequest(@Nullable String content) {

    String validContent() {
      if (content == null || content.isBlank()) {
        throw new BadRequestException("content must not be empty.");
      }
      if (content.length() > MAX_CONTENT_LENGTH) {
        throw new BadRequestException(
            "content must be at most " + MAX_CONTENT_LENGTH + " characters.");
      }
      return content;
    }
  }

  @GetMapping
  public List<Blog> getAllBlogs(
      @RequestAttribute(name = USER_ATTRIBUTE, required = false) @Nullable User user) {
    return blogService.getAllBlogs(user);
  }

  @GetMapping("/{id}")
  public Blog getBlog(
      @RequestAttribute(name = USER_ATTRIBUTE, required = false) @Nullable User user,
      @PathVariable int id) {
    return blogService.getBlog(user, id);
  }

  @PostMapping
  @ResponseStatus(HttpStatus.CREATED)
  public Blog addBlog(
      @RequestAttribute(name = USER_ATTRIBUTE, required = false) @Nullable User user,
      @RequestBody ContentRequest body) {
    return blogService.addBlog(user, body.validContent());
  }

  @PutMapping("/{id}")
  public Blog updateBlog(
      @RequestAttribute(name = USER_ATTRIBUTE, required = false) @Nullable User user,
      @PathVariable int id,
      @RequestBody ContentRequest body) {
    return blogService.updateBlog(user, id, body.validContent());
  }

  @DeleteMapping("/{id}")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  public void deleteBlog(
      @RequestAttribute(name = USER_ATTRIBUTE, required = false) @Nullable User user,
      @PathVariable int id) {
    blogService.deleteBlog(user, id);
  }

  @PostMapping("/{id}/comments")
  @ResponseStatus(HttpStatus.CREATED)
  public Comment addComment(
      @RequestAttribute(name = USER_ATTRIBUTE, required = false) @Nullable User user,
      @PathVariable int id,
      @RequestBody ContentRequest body) {
    return blogService.addComment(user, id, body.validContent());
  }

  @PutMapping("/{id}/comments/{commentId}")
  public Comment updateComment(
      @RequestAttribute(name = USER_ATTRIBUTE, required = false) @Nullable User user,
      @PathVariable int id,
      @PathVariable int commentId,
      @RequestBody ContentRequest body) {
    return blogService.updateComment(user, id, commentId, body.validContent());
  }

  @DeleteMapping("/{id}/comments/{commentId}")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  public void deleteComment(
      @RequestAttribute(name = USER_ATTRIBUTE, required = false) @Nullable User user,
      @PathVariable int id,
      @PathVariable int commentId) {
    blogService.deleteComment(user, id, commentId);
  }
}
