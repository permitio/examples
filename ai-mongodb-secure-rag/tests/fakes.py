"""In-memory stand-ins for the Permit SDK and MongoDB, at the boundary the code calls them."""

from dataclasses import dataclass, field
from types import SimpleNamespace
from typing import Any, cast

from langchain_core.documents import Document as LangChainDocument
from permit import Permit
from permit.exceptions import PermitAlreadyExistsError, PermitNotFoundError

from app.documents import Document
from app.store import DocumentStore


def make_document(document_id: str, department: str, content: str) -> Document:
    return Document(
        document_id=document_id,
        filename=f"{document_id}.md",
        department=department,
        author="emma",
        confidential=True,
        title=document_id,
        content=content,
    )


BUDGET = make_document("budget_2024_986f89f7", "finance", "Revenue grows 22% in 2024.")
PLAN = make_document("marketing_plan_f5230544", "marketing", "Weekly blog posts.")


class AlreadyExists(PermitAlreadyExistsError):
    """The 409 the Permit API answers for an object that exists, without an HTTP response."""

    def __init__(self) -> None:
        Exception.__init__(self, "already exists")

    def __str__(self) -> str:
        return "already exists"


class NotFound(PermitNotFoundError):
    """The 404 the Permit API answers, without an HTTP response."""

    def __init__(self) -> None:
        Exception.__init__(self, "not found")

    def __str__(self) -> str:
        return "not found"


@dataclass
class FakePermitApi:
    """Keeps what setup writes, answers 409 for duplicates as the API does, and logs each call."""

    resources: dict[str, dict[str, Any]] = field(default_factory=dict)
    relations: set[tuple[str, str]] = field(default_factory=set)
    roles: dict[tuple[str, str], dict[str, Any]] = field(default_factory=dict)
    instances: dict[str, dict[str, Any]] = field(default_factory=dict)
    tuples: set[tuple[str, str, str]] = field(default_factory=set)
    users: dict[str, dict[str, Any]] = field(default_factory=dict)
    assignments: set[tuple[str, str, str]] = field(default_factory=set)
    calls: list[str] = field(default_factory=list)

    def namespace(self) -> SimpleNamespace:
        """The `permit.api` attribute tree the code uses."""
        return SimpleNamespace(
            resources=SimpleNamespace(create=self.create_resource, update=self.update_resource),
            resource_relations=SimpleNamespace(create=self.create_relation),
            resource_roles=SimpleNamespace(create=self.create_role, update=self.update_role),
            resource_instances=SimpleNamespace(
                create=self.create_instance,
                update=self.update_instance,
                delete=self.delete_instance,
                list=self.list_instances,
            ),
            relationship_tuples=SimpleNamespace(
                create=self.create_tuple, delete=self.delete_tuple, list=self.list_tuples
            ),
            users=SimpleNamespace(sync=self.sync_user),
            role_assignments=SimpleNamespace(assign=self.assign),
        )

    async def create_resource(self, data: dict[str, Any]) -> None:
        self.calls.append(f"create resource {data['key']}")
        if data["key"] in self.resources:
            raise AlreadyExists
        self.resources[data["key"]] = data

    async def update_resource(self, key: str, data: dict[str, Any]) -> None:
        self.calls.append(f"update resource {key}")
        self.resources[key] = {"key": key, **data}

    async def create_relation(self, resource: str, data: dict[str, Any]) -> None:
        self.calls.append(f"create relation {resource}#{data['key']}")
        if (resource, data["key"]) in self.relations:
            raise AlreadyExists
        self.relations.add((resource, data["key"]))

    async def create_role(self, resource: str, data: dict[str, Any]) -> None:
        self.calls.append(f"create role {resource}#{data['key']}")
        if (resource, data["key"]) in self.roles:
            raise AlreadyExists
        self.roles[resource, data["key"]] = data

    async def update_role(self, resource: str, role: str, data: dict[str, Any]) -> None:
        self.calls.append(f"update role {resource}#{role}")
        self.roles[resource, role] = {"key": role, **data}

    async def create_instance(self, data: dict[str, Any]) -> None:
        key = f"{data['resource']}:{data['key']}"
        self.calls.append(f"create instance {key}")
        if key in self.instances:
            raise AlreadyExists
        self.instances[key] = data

    async def update_instance(self, key: str, data: dict[str, Any]) -> None:
        self.calls.append(f"update instance {key}")
        self.instances[key] = {**self.instances[key], **data}

    async def delete_instance(self, key: str) -> None:
        self.calls.append(f"delete instance {key}")
        if key not in self.instances:
            raise NotFound
        del self.instances[key]
        self.tuples = {t for t in self.tuples if key not in (t[0], t[2])}

    async def list_instances(
        self, page: int, per_page: int, tenant_key: str, resource_key: str
    ) -> list[SimpleNamespace]:
        keys = sorted(k for k, v in self.instances.items() if v["resource"] == resource_key)
        start = (page - 1) * per_page
        return [SimpleNamespace(key=k.partition(":")[2]) for k in keys[start : start + per_page]]

    async def create_tuple(self, data: dict[str, Any]) -> None:
        self.calls.append(f"create tuple {data['subject']} {data['relation']} {data['object']}")
        self.tuples.add((data["subject"], data["relation"], data["object"]))

    async def delete_tuple(self, data: dict[str, Any]) -> None:
        self.calls.append(f"delete tuple {data['subject']} {data['relation']} {data['object']}")
        self.tuples.discard((data["subject"], data["relation"], data["object"]))

    async def list_tuples(
        self, object_key: str, relation_key: str, tenant_key: str, per_page: int
    ) -> list[SimpleNamespace]:
        return [
            SimpleNamespace(subject=s, relation=r, object=o)
            for s, r, o in sorted(self.tuples)
            if o == object_key and r == relation_key
        ]

    async def sync_user(self, data: dict[str, Any]) -> None:
        self.calls.append(f"sync user {data['key']}")
        self.users[data["key"]] = data

    async def assign(self, data: dict[str, Any]) -> None:
        assignment = (data["user"], data["role"], data["resource_instance"])
        self.calls.append(f"assign {' '.join(assignment)}")
        if assignment in self.assignments:
            raise AlreadyExists
        self.assignments.add(assignment)


class FakePermit:
    """A Permit client whose PDP answers from `readable` (user key to document keys)."""

    def __init__(self, readable: dict[str, list[str]] | None = None) -> None:
        self.readable = readable or {}
        self.state = FakePermitApi()
        self.api = self.state.namespace()
        self.pdp_error: Exception | None = None
        self.permission_calls: list[tuple[str, list[str] | None]] = []

    async def get_user_permissions(
        self, user: str, resource_types: list[str] | None = None
    ) -> dict[str, Any]:
        self.permission_calls.append((user, resource_types))
        if self.pdp_error is not None:
            raise self.pdp_error
        return {
            f"document:{key}": {"permissions": ["document:read"]}
            for key in self.readable.get(user, [])
        }

    async def check(self, user: str, action: str, resource: str) -> bool:
        if self.pdp_error is not None:
            raise self.pdp_error
        return False


def as_permit(fake: object) -> Permit:
    """Passes a fake where the code expects the SDK's client."""
    return cast("Permit", fake)


class FakeStore:
    """A DocumentStore that keeps documents in a dict and 'searches' by listing allowed ones."""

    def __init__(self) -> None:
        self.documents: dict[str, Document] = {}
        self.searches: list[tuple[str, list[str], int]] = []
        self.search_error: Exception | None = None

    def upsert(self, document: Document) -> bool:
        if self.documents.get(document.document_id) == document:
            return False
        self.documents[document.document_id] = document
        return True

    def delete(self, document_id: str) -> None:
        self.documents.pop(document_id, None)

    def document_ids(self) -> set[str]:
        return set(self.documents)

    async def search(self, query: str, allowed_ids: list[str], k: int) -> list[LangChainDocument]:
        self.searches.append((query, allowed_ids, k))
        if self.search_error is not None:
            raise self.search_error
        found = [self.documents[i] for i in allowed_ids if i in self.documents][:k]
        return [
            LangChainDocument(
                page_content=doc.content,
                metadata={
                    "document_id": doc.document_id,
                    "filename": doc.filename,
                    "department": doc.department,
                    "author": doc.author,
                    "confidential": doc.confidential,
                },
            )
            for doc in found
        ]


def as_store(fake: FakeStore) -> DocumentStore:
    """Passes a fake where the code expects the MongoDB store."""
    return cast("DocumentStore", fake)
