import { NextResponse } from 'next/server';
import {
  demoUser,
  errorResponse,
  notFound,
  parseId,
  parseTaskInput,
  parseTaskUpdate,
  readJson,
} from '@/lib/http';
import { createTask, deleteTask, listTasks, updateTask } from '@/lib/tasks';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    return NextResponse.json(await listTasks(demoUser(request)));
  } catch (error) {
    return errorResponse(error, 'view tasks');
  }
}

export async function POST(request: Request) {
  try {
    const user = demoUser(request);
    const input = parseTaskInput(await readJson(request));
    const id = await createTask(user, input);
    return NextResponse.json({ id }, { status: 201 });
  } catch (error) {
    return errorResponse(error, 'create tasks');
  }
}

export async function PUT(request: Request) {
  try {
    const user = demoUser(request);
    const body = await readJson(request);
    const id = parseId(body['id']);
    if (!(await updateTask(user, id, parseTaskUpdate(body)))) return notFound('Task');
    return NextResponse.json({ id });
  } catch (error) {
    return errorResponse(error, 'update tasks');
  }
}

export async function DELETE(request: Request) {
  try {
    const user = demoUser(request);
    const id = parseId(new URL(request.url).searchParams.get('id'));
    if (!(await deleteTask(user, id))) return notFound('Task');
    return NextResponse.json({ id });
  } catch (error) {
    return errorResponse(error, 'delete tasks');
  }
}
