import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  MenuItem,
  TextField,
} from '@mui/material';
import { useState, type FormEvent } from 'react';

interface TitleDialogProps {
  open: boolean;
  heading: string;
  initialTitle: string;
  onClose: () => void;
  onSave: (title: string) => void;
}

/** Asks for a list's name, to create or rename it. */
export function TitleDialog({ open, heading, initialTitle, onClose, onSave }: TitleDialogProps) {
  const [title, setTitle] = useState(initialTitle);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onClose();
    onSave(title.trim());
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      fullWidth
      maxWidth="sm"
      slotProps={{ transition: { onEnter: () => setTitle(initialTitle) } }}
    >
      <form onSubmit={submit}>
        <DialogTitle>{heading}</DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            fullWidth
            margin="dense"
            label="List name"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={title.trim() === ''}>
            Save
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

interface ShareDialogProps {
  open: boolean;
  listTitle: string;
  onClose: () => void;
  onShare: (email: string, role: string) => void;
}

/** Asks whom to share the list with, and with which role in its tenant. */
export function ShareDialog({ open, listTitle, onClose, onShare }: ShareDialogProps) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('viewer');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onClose();
    onShare(email.trim(), role);
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      fullWidth
      maxWidth="sm"
      slotProps={{ transition: { onEnter: () => setEmail('') } }}
    >
      <form onSubmit={submit}>
        <DialogTitle>Share “{listTitle}”</DialogTitle>
        <DialogContent>
          <DialogContentText>
            They get the role in this list’s tenant only. They must have signed in once.
          </DialogContentText>
          <TextField
            autoFocus
            fullWidth
            margin="dense"
            type="email"
            label="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <TextField
            select
            fullWidth
            margin="dense"
            label="Role"
            value={role}
            onChange={(e) => setRole(e.target.value)}
          >
            <MenuItem value="viewer">Viewer: sees the tasks</MenuItem>
            <MenuItem value="admin">Admin: changes and shares the list</MenuItem>
          </TextField>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={email.trim() === ''}>
            Share
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  question: string;
  confirmLabel: string;
  onClose: () => void;
  onConfirm: () => void;
}

export function ConfirmDialog(props: ConfirmDialogProps) {
  const { open, title, question, confirmLabel, onClose, onConfirm } = props;
  return (
    <Dialog open={open} onClose={onClose}>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <DialogContentText>{question}</DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          color="error"
          onClick={() => {
            onClose();
            onConfirm();
          }}
        >
          {confirmLabel}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
