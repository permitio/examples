'use client';

import { AlertDialog as Primitive } from 'radix-ui';
import { buttonVariants } from '@/components/ui/button';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/** A modal that asks before a destructive action. */
export function ConfirmDialog(props: ConfirmDialogProps) {
  const { open, title, description, confirmLabel, onConfirm, onCancel } = props;
  return (
    <Primitive.Root open={open} onOpenChange={(isOpen) => !isOpen && onCancel()}>
      <Primitive.Portal>
        <Primitive.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Primitive.Content className="fixed top-1/2 left-1/2 z-50 grid w-full max-w-md -translate-1/2 gap-4 rounded-lg border bg-background p-6 shadow-lg">
          <Primitive.Title className="text-lg font-semibold">{title}</Primitive.Title>
          <Primitive.Description className="text-sm text-muted-foreground">
            {description}
          </Primitive.Description>
          <div className="flex justify-end gap-2">
            <Primitive.Cancel className={buttonVariants({ variant: 'outline' })}>
              Cancel
            </Primitive.Cancel>
            <Primitive.Action
              className={buttonVariants({ variant: 'destructive' })}
              onClick={onConfirm}
            >
              {confirmLabel}
            </Primitive.Action>
          </div>
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  );
}
