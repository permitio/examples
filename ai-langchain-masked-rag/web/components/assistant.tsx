'use client';

import { ChevronRight, FileText, SendHorizontal, ShoppingBag } from 'lucide-react';
import { useState, useTransition } from 'react';

import { ask } from '@/app/actions';
import { LevelBadge } from '@/components/level-badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import type { Answer } from '@/lib/types';

export const SUGGESTED = [
  'What is the Humblerook made of, and what does it cost to make?',
  'What are the unit cost and margin of the Humblerook?',
  'What did the Driftlark Parafoil wind test find?',
];

interface Turn {
  question: string;
  answer?: Answer;
  error?: string;
}

function AnswerCard({ turn }: { turn: Turn }) {
  const { answer } = turn;
  return (
    <Card className="gap-4 py-5" data-testid="answer">
      <CardContent className="space-y-4 px-5">
        <p className="font-medium">{turn.question}</p>
        {turn.error ? (
          <p role="alert" className="text-sm text-destructive">
            {turn.error}
          </p>
        ) : null}
        {answer === undefined && turn.error === undefined ? (
          <div className="space-y-2" aria-label="Waiting for the answer">
            <Skeleton className="h-4 w-11/12" />
            <Skeleton className="h-4 w-9/12" />
            <Skeleton className="h-4 w-6/12" />
          </div>
        ) : null}
        {answer ? (
          <>
            {answer.refused ? (
              <p
                data-testid="refusal"
                className="rounded-md border border-level-name/40 bg-level-name/10 px-3 py-2 text-sm"
              >
                {answer.answer}
              </p>
            ) : (
              <p className="leading-relaxed whitespace-pre-line" data-testid="answer-text">
                {answer.answer}
              </p>
            )}
            {answer.sources.length > 0 ? (
              <div className="space-y-2">
                <h3 className="font-sans text-xs text-muted-foreground">
                  Given to the model: every record it received, used or not
                </h3>
                <ul className="flex flex-wrap gap-2" data-testid="sources">
                  {answer.sources.map((source) => (
                    <li
                      key={`${source.type}:${source.key}`}
                      data-source={source.key}
                      data-level={source.level}
                      className="flex items-center gap-2 rounded-full border border-border bg-background py-1 pr-1 pl-3 text-sm"
                    >
                      {source.type === 'product' ? (
                        <ShoppingBag aria-label="Product" className="size-3.5" />
                      ) : (
                        <FileText aria-label="Document" className="size-3.5" />
                      )}
                      {source.label}
                      <LevelBadge level={source.level} />
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {answer.context.length > 0 ? (
              <Collapsible>
                <CollapsibleTrigger className="group flex items-center gap-1 text-sm text-primary hover:underline underline-offset-4">
                  <ChevronRight
                    aria-hidden="true"
                    className="size-4 transition-transform group-data-[state=open]:rotate-90"
                  />
                  What the model saw
                </CollapsibleTrigger>
                <CollapsibleContent className="mt-3 space-y-2" data-testid="context">
                  {answer.context.map((passage) => (
                    <pre
                      key={passage}
                      className="rounded-md border border-border bg-muted px-3 py-2 font-mono text-xs whitespace-pre-wrap"
                    >
                      {passage}
                    </pre>
                  ))}
                </CollapsibleContent>
              </Collapsible>
            ) : null}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}

/** The chat. Its state lives here only, so switching persona (a new key) clears it. */
export function Assistant({ askingAs }: { askingAs: string }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState('');
  const [pending, startTransition] = useTransition();

  function submit(text: string) {
    const asked = text.trim();
    if (!asked || pending) return;
    setQuestion('');
    setTurns((previous) => [{ question: asked }, ...previous]);
    startTransition(async () => {
      const result = await ask(asked);
      const done: Turn = result.ok
        ? { question: asked, answer: result.value }
        : { question: asked, error: result.error };
      setTurns((previous) => [done, ...previous.slice(1)]);
    });
  }

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground" data-testid="asking-as">
        Asking as {askingAs}
      </p>
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          submit(question);
        }}
      >
        <Textarea
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder="Ask about a product or a document"
          aria-label="Question"
          maxLength={2000}
          rows={3}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={pending || !question.trim()}>
            <SendHorizontal aria-hidden="true" />
            Ask
          </Button>
          {SUGGESTED.map((suggestion) => (
            <Button
              key={suggestion}
              type="button"
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => submit(suggestion)}
            >
              {suggestion}
            </Button>
          ))}
        </div>
      </form>
      <div className="space-y-4">
        {turns.map((turn, index) => (
          <AnswerCard key={`${turns.length - index}`} turn={turn} />
        ))}
      </div>
    </div>
  );
}
