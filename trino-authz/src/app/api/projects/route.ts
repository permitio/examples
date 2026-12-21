import { NextResponse } from 'next/server';
import {
  demoUser,
  errorResponse,
  notFound,
  parseId,
  parseProjectInput,
  readJson,
} from '@/lib/http';
import { createProject, deleteProject, listProjects, updateProject } from '@/lib/projects';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    return NextResponse.json(await listProjects(demoUser(request)));
  } catch (error) {
    return errorResponse(error, 'view projects');
  }
}

export async function POST(request: Request) {
  try {
    const user = demoUser(request);
    const input = parseProjectInput(await readJson(request));
    const id = await createProject(user, input);
    return NextResponse.json({ id }, { status: 201 });
  } catch (error) {
    return errorResponse(error, 'create projects');
  }
}

export async function PUT(request: Request) {
  try {
    const user = demoUser(request);
    const body = await readJson(request);
    const id = parseId(body['id']);
    if (!(await updateProject(user, id, parseProjectInput(body)))) return notFound('Project');
    return NextResponse.json({ id });
  } catch (error) {
    return errorResponse(error, 'update projects');
  }
}

export async function DELETE(request: Request) {
  try {
    const user = demoUser(request);
    const id = parseId(new URL(request.url).searchParams.get('id'));
    if (!(await deleteProject(user, id))) return notFound('Project');
    return NextResponse.json({ id });
  } catch (error) {
    return errorResponse(error, 'delete projects');
  }
}
