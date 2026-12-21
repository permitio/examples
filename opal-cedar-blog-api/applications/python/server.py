"""The blog API in Flask. Every route asks the Cedar agent before it runs."""

import logging
import os
from collections.abc import Callable
from functools import wraps

import requests
from flask import Flask, Response, request
from flask.typing import ResponseReturnValue

from authorization import AgentError, Post, build_authorization_request, is_authorized

logger = logging.getLogger(__name__)

type View = Callable[..., ResponseReturnValue]


def create_app(agent_url: str, post: Post = requests.post) -> Flask:
    """Create the blog API.

    Args:
        agent_url: Base URL of the Cedar agent, such as ``http://opal_client:8180``.
        post: The function that sends HTTP POSTs to the agent; tests pass a fake.

    Returns:
        The Flask app.
    """
    app = Flask(__name__)

    # Authorization decorator: the enforcement point. It asks the Cedar agent (the decision point)
    # and runs the view only on Allow.
    def authorization(view: View) -> View:
        @wraps(view)
        def decorated(*args: object, **kwargs: object) -> ResponseReturnValue:
            user = request.headers.get("user", "")
            if user == "":
                return Response("Missing user header", status=401)
            body = request.get_json(silent=True)
            auth_request = build_authorization_request(user, request.method, request.path, body)
            try:
                decision = is_authorized(agent_url, auth_request, post)
            except AgentError:
                logger.exception("Authorization failed for %s %s", request.method, request.path)
                return Response("Authorization service unavailable", status=503)
            if decision != "Allow":
                return Response("Access Denied", status=403)
            return view(*args, **kwargs)

        return decorated

    # Mock endpoints
    @app.get("/article")
    @authorization
    def get_articles() -> dict[str, list[str]]:
        return {"articles": ["article1", "article2", "article3"]}

    @app.post("/article/<article_id>")
    @authorization
    def create_article(article_id: str) -> str:
        return "Article created"

    @app.put("/article/<article_id>")
    @authorization
    def update_article(article_id: str) -> str:
        return "Article updated"

    @app.delete("/article/<article_id>")
    @authorization
    def delete_article(article_id: str) -> str:
        return "Article deleted"

    return app


def create_app_from_env() -> Flask:
    """Create the app from ``CEDAR_AGENT_URL``; gunicorn calls this in the container."""
    logging.basicConfig(level=logging.INFO)
    return create_app(os.environ.get("CEDAR_AGENT_URL", "http://localhost:8180"))


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "3001"))
    create_app_from_env().run(host="127.0.0.1", port=port)
