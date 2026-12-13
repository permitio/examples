import { useAuth0 } from '@auth0/auth0-react';
import {
  AppBar,
  Avatar,
  Box,
  Button,
  CircularProgress,
  Container,
  IconButton,
  Menu,
  MenuItem,
  Paper,
  Toolbar,
  Typography,
} from '@mui/material';
import { useMemo, useState } from 'react';
import { Api } from '@/api';
import logo from '@/logo.png';
import { TodoList } from '@/TodoList';

function UserMenu() {
  const { user, logout } = useAuth0();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const email = user?.email ?? '';
  return (
    <>
      <IconButton aria-label="Account" onClick={(e) => setAnchor(e.currentTarget)}>
        <Avatar src={user?.picture ?? ''} alt={email}>
          {email.slice(0, 1).toUpperCase()}
        </Avatar>
      </IconButton>
      <Menu anchorEl={anchor} open={anchor !== null} onClose={() => setAnchor(null)}>
        <MenuItem disabled>{email}</MenuItem>
        <MenuItem
          onClick={() => void logout({ logoutParams: { returnTo: window.location.origin } })}
        >
          Log out
        </MenuItem>
      </Menu>
    </>
  );
}

function Welcome() {
  const { loginWithRedirect } = useAuth0();
  return (
    <Paper sx={{ p: 4, mt: 6, textAlign: 'center' }}>
      <Typography variant="h5" gutterBottom>
        Shared to-do lists, one tenant per list
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 3 }}>
        Sign in to get your first list. Each list is a Permit tenant: you are its admin, and you can
        share it with others as admins or viewers.
      </Typography>
      <Button variant="contained" onClick={() => void loginWithRedirect()}>
        Log in
      </Button>
    </Paper>
  );
}

export function App() {
  const { isAuthenticated, isLoading, error, getAccessTokenSilently, loginWithRedirect } =
    useAuth0();
  const api = useMemo(
    () =>
      new Api(async () => {
        const token = await getAccessTokenSilently();
        if (!token) throw new Error('Auth0 returned no access token');
        return token;
      }),
    [getAccessTokenSilently],
  );

  let content;
  if (isLoading) content = <CircularProgress sx={{ display: 'block', mx: 'auto', mt: 10 }} />;
  else if (error !== undefined)
    content = <Typography color="error">Sign-in failed: {error.message}</Typography>;
  else if (isAuthenticated) content = <TodoList api={api} />;
  else content = <Welcome />;

  return (
    <Box className="background">
      <AppBar
        position="static"
        color="inherit"
        elevation={1}
        sx={{ bgcolor: 'rgb(255 255 255 / 85%)' }}
      >
        <Toolbar>
          <Box sx={{ flexGrow: 1 }}>
            <img src={logo} alt="Shared todos" height={40} />
          </Box>
          {isAuthenticated ? (
            <UserMenu />
          ) : (
            <Button onClick={() => void loginWithRedirect()} disabled={isLoading}>
              Log in
            </Button>
          )}
        </Toolbar>
      </AppBar>
      <Container maxWidth="md" sx={{ py: 4 }}>
        {content}
      </Container>
    </Box>
  );
}
