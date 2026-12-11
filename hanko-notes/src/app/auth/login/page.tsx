import Container from '@mui/material/Container';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import { connection } from 'next/server';
import { HankoAuth } from '@/components/HankoAuth';
import { hankoApiUrl } from '@/lib/config';

export default async function LoginPage() {
  await connection();
  const hankoApi = hankoApiUrl();
  return (
    <Container maxWidth="xs" sx={{ py: 6 }}>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2, textAlign: 'center' }}>
        Sign in or create an account with a passkey or an email code.
      </Typography>
      <Paper variant="outlined" sx={{ p: 2 }}>
        {hankoApi === undefined ? null : <HankoAuth hankoApi={hankoApi} />}
      </Paper>
    </Container>
  );
}
