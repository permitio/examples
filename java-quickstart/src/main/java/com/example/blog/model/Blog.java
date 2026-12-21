package com.example.blog.model;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentSkipListMap;

/** A blog post, kept in memory. Its author is the key of the user who created it. */
public final class Blog {
  private final int id;
  private final String author;
  private volatile String content;
  private final Map<Integer, Comment> comments = new ConcurrentSkipListMap<>();

  public Blog(int id, String author, String content) {
    this.id = id;
    this.author = author;
    this.content = content;
  }

  public int getId() {
    return id;
  }

  public String getAuthor() {
    return author;
  }

  public String getContent() {
    return content;
  }

  public void setContent(String content) {
    this.content = content;
  }

  /** The blog's comments, oldest first. */
  public List<Comment> getComments() {
    return List.copyOf(comments.values());
  }

  public Optional<Comment> findComment(int commentId) {
    return Optional.ofNullable(comments.get(commentId));
  }

  public void addComment(Comment comment) {
    comments.put(comment.getId(), comment);
  }

  public void removeComment(int commentId) {
    comments.remove(commentId);
  }
}
