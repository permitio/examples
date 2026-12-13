import Add from '@mui/icons-material/Add';
import Cancel from '@mui/icons-material/Cancel';
import Delete from '@mui/icons-material/Delete';
import Save from '@mui/icons-material/Save';
import Alert from '@mui/material/Alert';
import Checkbox from '@mui/material/Checkbox';
import Container from '@mui/material/Container';
import FormControl from '@mui/material/FormControl';
import IconButton from '@mui/material/IconButton';
import Input from '@mui/material/Input';
import InputAdornment from '@mui/material/InputAdornment';
import InputLabel from '@mui/material/InputLabel';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemText from '@mui/material/ListItemText';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import Select from '@mui/material/Select';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { type FormEvent, useEffect, useState } from 'react';
import { listUsers, tasksApi } from '@/lib/api';
import type { Task } from '@/lib/tasks';
import type { AppUser } from '@/lib/users';

const paper = { p: 2.5 } as const;

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

interface TaskListProps {
  user: string;
  users: AppUser[];
  onError: (error: string) => void;
}

/** The tasks as `user` sees them. Every button calls /api/tasks, where Permit decides. */
function TaskList({ user, users, onError }: TaskListProps) {
  const ownerName = (owner: string) =>
    users.find((candidate) => candidate.key === owner)?.name ?? owner;
  const [tasks, setTasks] = useState<Task[]>([]);
  const [newTask, setNewTask] = useState('');
  const [processing, setProcessing] = useState(false);
  const [editing, setEditing] = useState<Task | null>(null);

  useEffect(() => {
    tasksApi
      .list(user)
      .then(setTasks)
      .catch((err: unknown) => onError(message(err)));
  }, [user, onError]);

  async function run(action: () => Promise<void>) {
    setProcessing(true);
    onError('');
    try {
      await action();
    } catch (err) {
      onError(message(err));
    } finally {
      setProcessing(false);
    }
  }

  const replace = (task: Task) => setTasks((all) => all.map((t) => (t.id === task.id ? task : t)));

  function add(event?: FormEvent) {
    event?.preventDefault();
    if (newTask.trim() === '') return;
    void run(async () => {
      const task = await tasksApi.add(user, newTask);
      setTasks((all) => [...all, task]);
      setNewTask('');
    });
  }

  function save() {
    if (editing === null) return;
    void run(async () => {
      replace(await tasksApi.save(user, editing));
      setEditing(null);
    });
  }

  function remove(id: number) {
    setEditing(null);
    void run(async () => {
      await tasksApi.remove(user, id);
      setTasks((all) => all.filter((t) => t.id !== id));
    });
  }

  function toggle(task: Task) {
    void run(async () => replace(await tasksApi.setCompleted(user, task.id, !task.isCompleted)));
  }

  return (
    <>
      <Paper sx={paper}>
        <form onSubmit={add}>
          <Input
            fullWidth
            placeholder="Task"
            value={newTask}
            onChange={({ target: { value } }) => setNewTask(value)}
            inputProps={{ 'aria-label': 'New task' }}
            endAdornment={
              <InputAdornment position="end">
                <IconButton
                  type="submit"
                  aria-label="Add task"
                  disabled={newTask.trim() === '' || processing}
                >
                  <Add />
                </IconButton>
              </InputAdornment>
            }
          />
        </form>
      </Paper>
      {tasks.length === 0 ? null : (
        <Paper sx={paper}>
          <List>
            {tasks.map((task) => {
              const isEditing = editing?.id === task.id;
              return (
                <ListItem
                  key={task.id}
                  disablePadding
                  secondaryAction={
                    isEditing ? (
                      <>
                        <IconButton
                          aria-label="Cancel"
                          disabled={processing}
                          onClick={() => setEditing(null)}
                        >
                          <Cancel />
                        </IconButton>
                        <IconButton aria-label="Save" disabled={processing} onClick={save}>
                          <Save />
                        </IconButton>
                      </>
                    ) : (
                      <IconButton
                        aria-label={`Delete ${task.text}`}
                        disabled={processing}
                        onClick={() => remove(task.id)}
                      >
                        <Delete />
                      </IconButton>
                    )
                  }
                >
                  <Checkbox
                    checked={task.isCompleted}
                    disabled={processing}
                    onChange={() => toggle(task)}
                    slotProps={{ input: { 'aria-label': `Completed: ${task.text}` } }}
                  />
                  <ListItemButton dense onClick={() => isEditing || setEditing({ ...task })}>
                    {isEditing ? (
                      <Input
                        fullWidth
                        value={editing.text}
                        inputProps={{ 'aria-label': 'Task text' }}
                        onChange={({ target: { value } }) =>
                          setEditing({ ...editing, text: value })
                        }
                      />
                    ) : (
                      <ListItemText
                        primary={task.text}
                        secondary={`Added by ${ownerName(task.owner)}`}
                      />
                    )}
                  </ListItemButton>
                </ListItem>
              );
            })}
          </List>
        </Paper>
      )}
    </>
  );
}

export default function Home() {
  const [users, setUsers] = useState<AppUser[]>([]);
  const [user, setUser] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    listUsers()
      .then(setUsers)
      .catch((err: unknown) => setError(message(err)));
  }, []);

  return (
    <Container maxWidth="sm" sx={{ py: 4 }}>
      <Stack spacing={2}>
        {error === '' ? null : (
          <Alert severity="error" onClose={() => setError('')}>
            {error}
          </Alert>
        )}
        <Paper sx={paper}>
          <Stack spacing={2}>
            <Typography variant="h5" component="h1">
              To-do list
            </Typography>
            <Typography>
              Choose a user. Permit.io decides which task actions the user&apos;s role allows, and
              lets paid users change the tasks they added.
            </Typography>
            <FormControl fullWidth disabled={users.length === 0}>
              <InputLabel id="user-select-label">Choose User</InputLabel>
              <Select
                labelId="user-select-label"
                id="user-select"
                value={user}
                label="Choose User"
                onChange={({ target: { value } }) => {
                  setError('');
                  setUser(value);
                }}
              >
                {users.map((candidate) => (
                  <MenuItem key={candidate.key} value={candidate.key}>
                    {candidate.name}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          </Stack>
        </Paper>
        {user === '' ? null : <TaskList key={user} user={user} users={users} onError={setError} />}
      </Stack>
    </Container>
  );
}
