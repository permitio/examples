package com.example.blog.model;

/** A comment on a blog post. Its author is the key of the user who wrote it. */
public final class Comment {
  private final int id;
  private final int blogId;
  private final String author;
  private volatile String content;

  public Comment(int id, int blogId, String author, String content) {
    this.id = id;
    this.blogId = blogId;
    this.author = author;
    this.content = content;
  }

  public int getId() {
    return id;
  }

  public int getBlogId() {
    return blogId;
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
}
