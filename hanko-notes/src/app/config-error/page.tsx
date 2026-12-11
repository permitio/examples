import Alert from '@mui/material/Alert';
import Container from '@mui/material/Container';

export default function ConfigErrorPage() {
  return (
    <Container maxWidth="sm" sx={{ py: 6 }}>
      <Alert severity="error">
        This application requires the following environment variable to be set:{' '}
        <code>HANKO_API_URL</code>. Add it to <code>.env</code> (see <code>.env.example</code>) and
        restart the app.
      </Alert>
    </Container>
  );
}
