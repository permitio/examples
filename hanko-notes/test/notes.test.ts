import { describe, expect, it } from 'vitest';
import { createNote, findNote, listNotes, parseNoteInput } from '@/lib/notes';

describe('parseNoteInput', () => {
  it('keeps the title (trimmed) and the content', () => {
    expect(parseNoteInput({ title: ' Plan ', content: 'Line 1\nLine 2' })).toEqual({
      title: 'Plan',
      content: 'Line 1\nLine 2',
    });
  });

  it.each([
    [undefined, 'Send a JSON object.'],
    ['text', 'Send a JSON object.'],
    [{ content: 'x' }, 'A title is required.'],
    [{ title: '  ', content: 'x' }, 'A title is required.'],
    [{ title: 'x' }, 'A text is required.'],
    [{ title: 'x', content: 5 }, 'A text is required.'],
    [{ title: 'x'.repeat(201), content: 'x' }, 'The title is longer than 200 characters.'],
    [{ title: 'x', content: 'x'.repeat(10_001) }, 'The text is longer than 10000 characters.'],
  ])('rejects %j', (input, message) => {
    expect(parseNoteInput(input)).toBe(message);
  });
});

describe('the notes store', () => {
  it('lists the newest note first and finds notes by ID', () => {
    const first = createNote(
      { title: 'First', content: 'a' },
      { id: 'u', email: undefined },
      new Date('2026-01-01'),
    );
    const second = createNote(
      { title: 'Second', content: 'b' },
      { id: 'u', email: 'u@example.com' },
      new Date('2026-01-02'),
    );
    expect(listNotes().map((note) => note.id)).toEqual([second.id, first.id]);
    expect(findNote(first.id)).toEqual({ ...first, ownerEmail: null });
    expect(findNote('missing')).toBeUndefined();
  });
});
