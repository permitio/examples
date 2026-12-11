package com.example.blog.web;

import com.example.blog.service.UserService;
import io.permit.sdk.enforcement.User;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpHeaders;
import org.springframework.web.servlet.HandlerInterceptor;

/**
 * Stand-in for real authentication: the bearer token is the user key itself, with no password.
 *
 * <p>In a real app, validate the user's session or JWT here and use its user ID as the key. The key
 * is what Permit knows the user by. A token that isn't a valid user key counts as no user (401).
 */
public class CurrentUserInterceptor implements HandlerInterceptor {

  /** The request attribute that holds the current {@link User}, when there is one. */
  public static final String USER_ATTRIBUTE = "user";

  private static final String BEARER_PREFIX = "Bearer ";

  @Override
  public boolean preHandle(
      HttpServletRequest request, HttpServletResponse response, Object handler) {
    String header = request.getHeader(HttpHeaders.AUTHORIZATION);
    if (header != null && header.startsWith(BEARER_PREFIX)) {
      String userKey = header.substring(BEARER_PREFIX.length()).strip();
      if (UserService.USER_KEY.matcher(userKey).matches()) {
        request.setAttribute(USER_ATTRIBUTE, User.fromString(userKey));
      }
    }
    return true;
  }
}
