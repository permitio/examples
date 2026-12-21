import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import EditIcon from '@mui/icons-material/Edit';
import MoreIcon from '@mui/icons-material/MoreHoriz';
import ShareIcon from '@mui/icons-material/Share';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  IconButton,
  List,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Paper,
  Snackbar,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { useCallback, useEffect, useState } from 'react';
import type { Api, Task, TaskList } from '@/api';
import { ConfirmDialog, ShareDialog, TitleDialog } from '@/dialogs';

const POLLING_MS = 5000;

type Filter = 'all' | 'open' | 'done';
type Dialog = 'add' | 'rename' | 'share' | 'delete' | null;

interface Notice {
  severity: 'success' | 'error';
  text: string;
}

export function TodoList({ api }: { api: Api }) {
  const [lists, setLists] = useState<TaskList[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<{ listId: string; tasks: Task[] } | null>(null);
  const [newTask, setNewTask] = useState('');
  const [editing, setEditing] = useState<{ id: string; title: string } | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const active = lists?.find((l) => l.id === activeId) ?? lists?.[0];
  const tasks = loaded !== null && loaded.listId === active?.id ? loaded.tasks : [];

  const fail = useCallback((action: string) => {
    return (err: unknown) => {
      const text = err instanceof Error ? err.message : String(err);
      setNotice({ severity: 'error', text: `Failed to ${action}: ${text}` });
    };
  }, []);

  const refreshLists = useCallback(
    async (select?: string) => {
      const loaded = await api.lists();
      setLists(loaded);
      if (select !== undefined) setActiveId(select);
    },
    [api],
  );

  const refreshTasks = useCallback(
    async (listId: string) => {
      const listTasks = await api.tasks(listId);
      setLoaded({ listId, tasks: listTasks });
    },
    [api],
  );

  useEffect(() => {
    api.lists().then(setLists, fail('load your lists'));
  }, [api, fail]);

  // Lists are shared, so the tasks are read again every few seconds while the page is visible.
  const activeListId = active?.id;
  useEffect(() => {
    if (activeListId === undefined) return undefined;
    const load = () =>
      api
        .tasks(activeListId)
        .then(
          (listTasks) => setLoaded({ listId: activeListId, tasks: listTasks }),
          fail('load the tasks'),
        );
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, POLLING_MS);
    return () => clearInterval(timer);
  }, [activeListId, api, fail]);

  const run = (action: string, work: () => Promise<unknown>) => {
    work().catch(fail(action));
  };

  const addTask = () => {
    if (active === undefined || newTask.trim() === '') return;
    run('add the task', async () => {
      await api.addTask(active.id, newTask.trim());
      setNewTask('');
      await refreshTasks(active.id);
    });
  };

  const updateTask = (task: Task, update: { title?: string; checked?: boolean }) => {
    if (active === undefined) return;
    run('update the task', async () => {
      await api.updateTask(active.id, task.id, update);
      await refreshTasks(active.id);
    });
  };

  const deleteTask = (task: Task) => {
    if (active === undefined) return;
    run('delete the task', async () => {
      await api.deleteTask(active.id, task.id);
      await refreshTasks(active.id);
    });
  };

  const saveEdit = (task: Task) => {
    const title = editing?.title.trim() ?? '';
    setEditing(null);
    if (title !== '' && title !== task.title) updateTask(task, { title });
  };

  if (lists === null) return null;

  const shown = tasks.filter((t) => filter === 'all' || (filter === 'done') === t.checked);
  const done = tasks.filter((t) => t.checked).length;

  return (
    <Box>
      <Paper sx={{ p: 2, mb: 2, display: 'flex', alignItems: 'center', gap: 2 }}>
        {active === undefined ? (
          <Typography sx={{ flexGrow: 1 }}>You have no lists yet.</Typography>
        ) : (
          <>
            <TextField
              select
              size="small"
              label="List"
              value={active.id}
              onChange={(e) => setActiveId(e.target.value)}
              sx={{ minWidth: 260 }}
            >
              {lists.map((list) => (
                <MenuItem key={list.id} value={list.id}>
                  {list.title}
                </MenuItem>
              ))}
            </TextField>
            <Box sx={{ flexGrow: 1 }}>
              {active.roles.map((role) => (
                <Chip key={role} size="small" label={role} sx={{ mr: 1 }} />
              ))}
            </Box>
          </>
        )}
        <IconButton aria-label="List actions" onClick={(e) => setMenuAnchor(e.currentTarget)}>
          <MoreIcon />
        </IconButton>
        <Menu anchorEl={menuAnchor} open={menuAnchor !== null} onClose={() => setMenuAnchor(null)}>
          {[
            { key: 'add', label: 'New list', icon: <AddIcon />, needsList: false },
            { key: 'rename', label: 'Rename list', icon: <EditIcon />, needsList: true },
            { key: 'share', label: 'Share list', icon: <ShareIcon />, needsList: true },
            { key: 'delete', label: 'Delete list', icon: <DeleteIcon />, needsList: true },
          ].map((item) => (
            <MenuItem
              key={item.key}
              disabled={item.needsList && active === undefined}
              onClick={() => {
                setMenuAnchor(null);
                setDialog(item.key as Dialog);
              }}
            >
              <ListItemIcon>{item.icon}</ListItemIcon>
              {item.label}
            </MenuItem>
          ))}
        </Menu>
      </Paper>

      {active === undefined ? (
        <Paper sx={{ p: 4, textAlign: 'center' }}>
          <Button variant="contained" onClick={() => setDialog('add')}>
            Create your first list
          </Button>
        </Paper>
      ) : (
        <>
          <Paper sx={{ p: 2 }}>
            <TextField
              fullWidth
              label="New task"
              placeholder="Type a task and press Enter"
              value={newTask}
              onChange={(e) => setNewTask(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') addTask();
              }}
            />
          </Paper>
          <List aria-label="Tasks">
            {shown.map((task) => (
              <Paper key={task.id} sx={{ mb: 1 }}>
                <ListItem
                  disablePadding
                  secondaryAction={
                    <IconButton
                      edge="end"
                      aria-label={`Delete ${task.title}`}
                      onClick={() => deleteTask(task)}
                    >
                      <DeleteIcon />
                    </IconButton>
                  }
                >
                  <ListItemIcon sx={{ pl: 1 }}>
                    <Checkbox
                      checked={task.checked}
                      slotProps={{ input: { 'aria-label': `Done: ${task.title}` } }}
                      onChange={() => updateTask(task, { checked: !task.checked })}
                    />
                  </ListItemIcon>
                  {editing?.id === task.id ? (
                    <TextField
                      autoFocus
                      size="small"
                      label="Task"
                      value={editing.title}
                      onChange={(e) => setEditing({ id: task.id, title: e.target.value })}
                      onBlur={() => saveEdit(task)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') saveEdit(task);
                        if (e.key === 'Escape') setEditing(null);
                      }}
                      sx={{ my: 1, mr: 8, flexGrow: 1 }}
                    />
                  ) : (
                    <ListItemButton onClick={() => setEditing({ id: task.id, title: task.title })}>
                      <ListItemText
                        primary={task.title}
                        sx={task.checked ? { textDecoration: 'line-through', opacity: 0.6 } : {}}
                      />
                    </ListItemButton>
                  )}
                </ListItem>
              </Paper>
            ))}
          </List>
          <Paper sx={{ p: 1, display: 'flex', alignItems: 'center', gap: 2 }}>
            <ToggleButtonGroup
              size="small"
              exclusive
              value={filter}
              onChange={(_e, value: Filter | null) => {
                if (value !== null) setFilter(value);
              }}
            >
              <ToggleButton value="all">All</ToggleButton>
              <ToggleButton value="open">Open</ToggleButton>
              <ToggleButton value="done">Done</ToggleButton>
            </ToggleButtonGroup>
            <Typography variant="body2">
              Done: {done}/{tasks.length}
            </Typography>
          </Paper>
        </>
      )}

      <TitleDialog
        open={dialog === 'add'}
        heading="New list"
        initialTitle=""
        onClose={() => setDialog(null)}
        onSave={(title) =>
          run('create the list', async () => {
            const list = await api.addList(title);
            await refreshLists(list.id);
          })
        }
      />
      <TitleDialog
        open={dialog === 'rename'}
        heading="Rename list"
        initialTitle={active?.title ?? ''}
        onClose={() => setDialog(null)}
        onSave={(title) =>
          run('rename the list', async () => {
            if (active === undefined) return;
            await api.renameList(active.id, title);
            await refreshLists();
          })
        }
      />
      <ShareDialog
        open={dialog === 'share'}
        listTitle={active?.title ?? ''}
        onClose={() => setDialog(null)}
        onShare={(email, role) =>
          run('share the list', async () => {
            if (active === undefined) return;
            await api.shareList(active.id, email, role);
            setNotice({ severity: 'success', text: `Shared with ${email} as ${role}` });
          })
        }
      />
      <ConfirmDialog
        open={dialog === 'delete'}
        title={`Delete the list “${active?.title ?? ''}”?`}
        question="This deletes its tasks and its Permit tenant, with everyone's roles in it."
        confirmLabel="Delete list"
        onClose={() => setDialog(null)}
        onConfirm={() =>
          run('delete the list', async () => {
            if (active === undefined) return;
            await api.deleteList(active.id);
            await refreshLists();
          })
        }
      />

      <Snackbar
        open={notice !== null}
        autoHideDuration={8000}
        onClose={() => setNotice(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert
          severity={notice?.severity ?? 'error'}
          variant="filled"
          onClose={() => setNotice(null)}
        >
          {notice?.text}
        </Alert>
      </Snackbar>
    </Box>
  );
}
