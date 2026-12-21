import { XIcon } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface NoticeMessage {
  kind: 'success' | 'denied' | 'error';
  text: string;
  details?: string | undefined;
}

const STYLES: Record<NoticeMessage['kind'], string> = {
  success: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  denied: 'border-amber-300 bg-amber-50 text-amber-900',
  error: 'border-rose-300 bg-rose-50 text-rose-900',
};

export function Notice({ message, onClose }: { message: NoticeMessage; onClose?: () => void }) {
  return (
    <div
      role={message.kind === 'success' ? 'status' : 'alert'}
      className={cn('flex items-start gap-3 rounded-lg border px-4 py-3', STYLES[message.kind])}
    >
      <div className="min-w-0 flex-1">
        <p className="font-medium">{message.text}</p>
        {message.details && (
          <p className="mt-1 font-mono text-xs break-words opacity-80">{message.details}</p>
        )}
      </div>
      {onClose && (
        <button type="button" onClick={onClose} aria-label="Dismiss" className="rounded p-1">
          <XIcon className="size-4" />
        </button>
      )}
    </div>
  );
}
