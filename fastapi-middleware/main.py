"""The to-do API from the blog post "How to Implement Authorization into a FastAPI Application".

The endpoints that need a permission share one generic dependency, `authorize`. It takes the
resource type from the path, the action from the HTTP method and the resource's attributes from the
request body (or, for a delete, from the stored task), and asks Permit's PDP. The policy lives in
Permit, so changing who may do what needs no change here.

The bearer token is a mock, as in the post: it is the user's email. A real app verifies a token from
its identity provider in `authenticate`.

    uv run uvicorn main:app --reload
"""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import Annotated, Any, Protocol

from fastapi import Depends, FastAPI, HTTPException, Request, status
from fastapi.responses import RedirectResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from permit import Permit, PermitConnectionError
from pydantic import BaseModel

from settings import get_settings

# How long a check may take. The SDK's default is 300 seconds, a long wait on a hung PDP.
PDP_TIMEOUT_SECONDS = 5

token_auth_scheme = HTTPBearer()
Token = Annotated[HTTPAuthorizationCredentials, Depends(token_auth_scheme)]


class PermissionChecker(Protocol):
    """What `authorize` needs from the Permit SDK: `Permit.check`."""

    async def check(self, user: str, action: str, resource: dict[str, Any]) -> bool:
        """Whether `user` may do `action` on `resource`."""
        ...


class Task(BaseModel):
    """A to-do item as the client sends it."""

    title: str
    checked: bool = False
    owner: str | None = None


class StoredTask(Task):
    """A to-do item with the id the API gave it."""

    id: int


class Message(BaseModel):
    """An error's message."""

    detail: str


Responses = dict[int | str, dict[str, Any]]
NOT_FOUND: Responses = {404: {"model": Message, "description": "There is no task with this id"}}
SIGNED_IN: Responses = {401: {"model": Message, "description": "There is no bearer token"}}
CHECKED: Responses = {
    403: {"model": Message, "description": "Permit denied the action"},
    503: {"model": Message, "description": "Permit's PDP did not answer"},
}


class TaskStore:
    """The tasks, in memory. Ids are never reused, so deleting a task leaves the others' ids."""

    def __init__(self, tasks: list[Task]) -> None:
        self._tasks: dict[int, StoredTask] = {}
        self._next_id = 1
        for task in tasks:
            self.add(task)

    def all(self) -> list[StoredTask]:
        """Every task, oldest first."""
        return list(self._tasks.values())

    def get(self, task_id: int) -> StoredTask:
        """The task with `task_id`.

        Raises:
            HTTPException: 404 when there is no such task.
        """
        task = self._tasks.get(task_id)
        if task is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, f"Task {task_id} not found")
        return task

    def add(self, task: Task) -> StoredTask:
        """Stores `task` under the next id."""
        stored = StoredTask(id=self._next_id, **task.model_dump())
        self._tasks[stored.id] = stored
        self._next_id += 1
        return stored

    def replace(self, task_id: int, task: Task) -> StoredTask:
        """Replaces the task with `task_id` by `task`, keeping its owner."""
        current = self.get(task_id)
        stored = StoredTask(id=task_id, **task.model_dump(exclude={"owner"}), owner=current.owner)
        self._tasks[task_id] = stored
        return stored

    def remove(self, task_id: int) -> StoredTask:
        """Removes the task with `task_id` and returns it."""
        task = self.get(task_id)
        del self._tasks[task_id]
        return task


def seed_tasks() -> list[Task]:
    """The tasks the app starts with."""
    return [
        Task(title="Task 1", checked=False, owner="admin@permit-todo.app"),
        Task(title="Task 2", checked=True, owner="user@permit-todo.app"),
        Task(title="Task 3", checked=False, owner="admin@permit-todo.app"),
    ]


def get_permit(request: Request) -> PermissionChecker:
    """The Permit client the app started with."""
    return request.app.state.permit


def get_tasks_store(request: Request) -> TaskStore:
    """The app's tasks."""
    return request.app.state.tasks


PermitClient = Annotated[PermissionChecker, Depends(get_permit)]
Tasks = Annotated[TaskStore, Depends(get_tasks_store)]


async def authenticate(token: Token) -> str:
    """The signed-in user's key. Here the token is the user's email, unchecked (a mock)."""
    return token.credentials


async def check_permission(
    permit: PermissionChecker, user: str, request: Request, attributes: dict[str, Any]
) -> None:
    """Ask the PDP whether `user` may do the request's method on the resource in its path.

    Raises:
        HTTPException: 403 when Permit denies it, 503 when the PDP cannot be reached.
    """
    resource_name = request.url.path.strip("/").split("/")[0]
    action = request.method.lower()
    try:
        allowed = await permit.check(
            user, action, {"type": resource_name, "attributes": attributes}
        )
    except PermitConnectionError as e:
        detail = "The authorization service (Permit's PDP) did not answer. Is the PDP running?"
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, detail) from e
    if not allowed:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Not authorized")


async def authorize(request: Request, token: Token, permit: PermitClient) -> None:
    """Dependency: authorize the request, with the JSON body's fields as the attributes.

    Raises:
        HTTPException: 403 when Permit denies it, 503 when the PDP cannot be reached.
    """
    try:
        body = await request.json()
    except ValueError:
        body = None
    attributes = body if isinstance(body, dict) else {}
    await check_permission(permit, token.credentials, request, attributes)


def create_app(permit: PermissionChecker | None = None) -> FastAPI:
    """The API. Without `permit`, it connects to the PDP in the settings when it starts."""

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
        if permit is None:
            settings = get_settings()
            app.state.permit = Permit(
                pdp=settings.permit_pdp_url,
                token=settings.permit_api_key,
                pdp_timeout=PDP_TIMEOUT_SECONDS,
            )
        else:
            app.state.permit = permit
        app.state.tasks = TaskStore(seed_tasks())
        yield

    app = FastAPI(
        title="Permit FastAPI authorization: tasks",
        description=(
            "Creating and deleting a task asks Permit. The bearer token is the user's email: "
            "`admin@permit-todo.app` or `user@permit-todo.app`."
        ),
        lifespan=lifespan,
    )

    @app.get("/", include_in_schema=False)
    async def root() -> RedirectResponse:
        return RedirectResponse("/docs")

    @app.get("/tasks")
    async def get_tasks(tasks: Tasks) -> list[StoredTask]:
        return tasks.all()

    @app.get("/tasks/{task_id}", responses=NOT_FOUND)
    async def get_task(task_id: int, tasks: Tasks) -> StoredTask:
        return tasks.get(task_id)

    @app.post("/tasks", dependencies=[Depends(authorize)], responses=SIGNED_IN | CHECKED)
    async def create_task(
        task: Task, user: Annotated[str, Depends(authenticate)], tasks: Tasks
    ) -> StoredTask:
        task.owner = user
        return tasks.add(task)

    @app.put(
        "/tasks/{task_id}", dependencies=[Depends(authenticate)], responses=SIGNED_IN | NOT_FOUND
    )
    async def update_task(task_id: int, task: Task, tasks: Tasks) -> StoredTask:
        return tasks.replace(task_id, task)

    @app.delete("/tasks/{task_id}", responses=SIGNED_IN | NOT_FOUND | CHECKED)
    async def delete_task(
        request: Request,
        task_id: int,
        user: Annotated[str, Depends(authenticate)],
        permit: PermitClient,
        tasks: Tasks,
    ) -> StoredTask:
        task = tasks.get(task_id)
        await check_permission(permit, user, request, task.model_dump(exclude={"id"}))
        return tasks.remove(task_id)

    return app


app = create_app()
