"""The command-line chat: sign in, then talk to the agent. Run: `uv run python client.py`.

APP_URL (default http://localhost:8000) is where the backend runs.
"""

import asyncio
import getpass
import json
import os
import sys

import httpx
import websockets

APP_URL = os.environ.get("APP_URL", "http://localhost:8000").rstrip("/")


async def sign_in(username: str, password: str) -> str | None:
    """The chat token for the user, or None when sign-in fails."""
    async with httpx.AsyncClient(base_url=APP_URL) as client:
        response = await client.post("/token", data={"username": username, "password": password})
    if response.status_code != httpx.codes.OK:
        print(f"Sign-in failed: {response.json().get('detail')}")
        return None
    return response.json()["access_token"]


def show(event: dict[str, object]) -> None:
    """Prints one event from the backend."""
    kind = event.get("type")
    if kind == "text":
        print(f"Assistant: {event['content']}")
    elif kind == "tool":
        verdict = "refused" if event["is_error"] else "done"
        print(f"  [{verdict}] {event['name']} {json.dumps(event['args'])}")
    elif kind == "error":
        print(f"Error: {event['content']}")


async def chat(token: str) -> None:
    """Reads messages until `exit`, and prints what the agent does for each."""
    url = APP_URL.replace("http", "ws", 1) + "/ws/chat"
    async with websockets.connect(url) as socket:
        await socket.send(json.dumps({"token": token}))
        ready = json.loads(await socket.recv())
        print(f"Signed in as {ready['username']} ({ready['role']}), model: {ready['model']}")
        print("Type 'exit' to quit.\n")
        while True:
            message = (await asyncio.to_thread(input, "You: ")).strip()
            if message.lower() == "exit":
                return
            if not message:
                continue
            await socket.send(json.dumps({"message": message}))
            while True:
                event = json.loads(await socket.recv())
                if event["type"] == "done":
                    break
                show(event)


async def run(username: str, password: str) -> None:
    """Signs in, then starts the chat."""
    token = await sign_in(username, password)
    if token is None:
        sys.exit(1)
    await chat(token)


def main() -> None:
    """Asks for the username and password, then runs the chat."""
    print("Family food ordering. Demo users: joe, jane (parents), henry, rose (children).")
    username = input("Username: ").strip()
    password = getpass.getpass("Password: ")
    try:
        asyncio.run(run(username, password))
    except KeyboardInterrupt:
        print()


if __name__ == "__main__":
    main()
