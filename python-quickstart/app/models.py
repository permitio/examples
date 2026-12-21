"""The database tables: users, designs and comments."""

from sqlalchemy import ForeignKey, String, Text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    """Base class of every table."""


class User(Base):
    """A user who signed up. Their role lives in Permit, not here."""

    __tablename__ = "users"

    email: Mapped[str] = mapped_column(String(320), primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    password_hash: Mapped[str] = mapped_column(String(200))


class Design(Base):
    """A design. Its creator is the `creator` attribute of the matching Permit resource instance."""

    __tablename__ = "designs"

    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    creator_email: Mapped[str] = mapped_column(ForeignKey("users.email"))

    comments: Mapped[list["Comment"]] = relationship(
        back_populates="design", cascade="all, delete-orphan", passive_deletes=True
    )


class Comment(Base):
    """A comment on a design. In Permit, the design is the comment's `parent`."""

    __tablename__ = "comments"

    id: Mapped[int] = mapped_column(primary_key=True)
    content: Mapped[str] = mapped_column(Text)
    design_id: Mapped[int] = mapped_column(ForeignKey("designs.id", ondelete="CASCADE"))
    author_email: Mapped[str] = mapped_column(ForeignKey("users.email"))

    design: Mapped[Design] = relationship(back_populates="comments")
