import { describe, expect, it } from 'vitest';
import { affectedRows, toProject, toTask } from '@/lib/records';

describe('toProject', () => {
  it('maps the snake_case columns', () => {
    expect(
      toProject({
        id: 1,
        name: 'Website Redesign',
        description: 'Modernize ...',
        status: 'active',
        created_by: 'admin',
        created_at: '2026-12-11 09:00:00.000000',
        updated_at: '2026-12-11 09:00:00.000000',
      }),
    ).toEqual({
      id: 1,
      name: 'Website Redesign',
      description: 'Modernize ...',
      status: 'active',
      createdBy: 'admin',
      createdAt: '2026-12-11 09:00:00.000000',
    });
  });

  it('rejects a row of the wrong shape', () => {
    expect(() => toProject({ id: '1' })).toThrow('Column id is "1", expected an integer');
  });
});

describe('toTask', () => {
  it('maps project_id and assigned_to, and keeps NULLs', () => {
    expect(
      toTask({
        id: 3,
        project_id: 1,
        title: 'Add contact form',
        description: null,
        status: 'todo',
        priority: 'medium',
        assigned_to: null,
        created_by: 'admin',
      }),
    ).toEqual({
      id: 3,
      projectId: 1,
      title: 'Add contact form',
      description: null,
      status: 'todo',
      priority: 'medium',
      assignedTo: null,
      createdBy: 'admin',
    });
  });
});

describe('affectedRows', () => {
  it('reads the row count of a write', () => {
    expect(affectedRows([{ rows: 2 }])).toBe(2);
    expect(() => affectedRows([])).toThrow('Expected a row count');
  });
});
