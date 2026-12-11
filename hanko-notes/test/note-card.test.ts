import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NoteCard } from '@/components/NoteCard';
import type { Note } from '@/lib/notes';

const note: Note = {
  id: 'n1',
  title: 'Groceries',
  content: 'Milk',
  owner: 'user-1',
  ownerEmail: 'alice@example.com',
  createdAt: '2026-12-11T14:37:00.000Z',
};

describe('NoteCard', () => {
  it('leaves the date to the browser, so it is never shown in the server time zone', () => {
    const html = renderToString(
      createElement(NoteCard, { note, mine: false, onEdit: () => {}, onDelete: () => {} }),
    );
    expect(html).toMatch(/<time [^>]*datetime="2026-12-11T14:37:00.000Z"[^>]*><\/time>/i);
    expect(html).not.toMatch(/Dec 11, 2026/);
    expect(html).toContain('alice@example.com');
  });

  it('labels the reader’s own note "You"', () => {
    const html = renderToString(
      createElement(NoteCard, { note, mine: true, onEdit: () => {}, onDelete: () => {} }),
    );
    expect(html).toContain('>You<');
    expect(html).not.toContain('alice@example.com');
  });
});
