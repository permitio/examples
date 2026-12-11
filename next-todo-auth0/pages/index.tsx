import { useUser } from '@auth0/nextjs-auth0';
import Add from '@mui/icons-material/Add';
import Cancel from '@mui/icons-material/Cancel';
import Delete from '@mui/icons-material/Delete';
import Save from '@mui/icons-material/Save';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import CircularProgress from '@mui/material/CircularProgress';
import Container from '@mui/material/Container';
import IconButton from '@mui/material/IconButton';
import Input from '@mui/material/Input';
import InputAdornment from '@mui/material/InputAdornment';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemText from '@mui/material/ListItemText';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { type FormEvent, useEffect, useState } from 'react';
import { tasksApi } from '@/lib/api';
import type { Task } from '@/lib/tasks';

const paper = { p: 2.5 } as const;

function SignedOut() {
  return (
    <Paper sx={paper}>
      <Stack spacing={2}>
        <Typography variant="h5" component="h1">
          To-do list
        </Typography>
        <Typography>
          Sign in with Auth0. Permit.io then decides which task actions your role allows.
        </Typography>
        {/* A plain link: the Auth0 routes are not Next.js pages, so client navigation can't work. */}
        <Button href="/auth/login" variant="contained" fullWidth>
          Log in
        </Button>
      </Stack>
    </Paper>
  );
}

function TaskList({ userName }: { userName: string }) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [error, setError] = useState('');
  const [newTask, setNewTask] = useState('');
  const [processing, setProcessing] = useState(false);
  const [editing, setEditing] = useState<Task | null>(null);

  useEffect(() => {
    tasksApi
      .list()
      .then(setTasks)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  async function run(action: () => Promise<void>) {
    setProcessing(true);
    setError('');
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setProcessing(false);
    }
  }

  const replace = (task: Task) => setTasks((all) => all.map((t) => (t.id === task.id ? task : t)));

  function add(event?: FormEvent) {
    event?.preventDefault();
    if (newTask.trim() === '') return;
    void run(async () => {
      const task = await tasksApi.add(newTask);
      setTasks((all) => [...all, task]);
      setNewTask('');
    });
  }

  function save() {
    if (editing === null) return;
    void run(async () => {
      replace(await tasksApi.save(editing));
      setEditing(null);
    });
  }

  function remove(id: number) {
    setEditing(null);
    void run(async () => {
      await tasksApi.remove(id);
      setTasks((all) => all.filter((t) => t.id !== id));
    });
  }

  function toggle(task: Task) {
    void run(async () => replace(await tasksApi.setCompleted(task.id, !task.isCompleted)));
  }

  return (
    <Stack spacing={2}>
      {error === '' ? null : (
        <Alert severity="error" onClose={() => setError('')}>
          {error}
        </Alert>
      )}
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
                      <ListItemText primary={task.text} />
                    )}
                  </ListItemButton>
                </ListItem>
              );
            })}
          </List>
        </Paper>
      )}
      <Paper sx={paper}>
        <Stack
          direction="row"
          spacing={2}
          sx={{ alignItems: 'center', justifyContent: 'space-between' }}
        >
          <Typography>Signed in as {userName}</Typography>
          <Button href="/auth/logout" variant="outlined">
            Log out
          </Button>
        </Stack>
      </Paper>
    </Stack>
  );
}

export default function Home() {
  const { user, isLoading } = useUser();
  return (
    <Container maxWidth="sm" sx={{ py: 4 }}>
      {isLoading ? (
        <CircularProgress aria-label="Loading" />
      ) : user ? (
        <TaskList userName={user.name ?? user.email ?? user.sub} />
      ) : (
        <SignedOut />
      )}
    </Container>
  );
}
