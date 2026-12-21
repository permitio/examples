import { createApp } from '#src/app';

const port = Number(process.env['PORT'] ?? '3000');
const agentUrl = process.env['CEDAR_AGENT_URL'] ?? 'http://localhost:8180';

if (!Number.isInteger(port) || port <= 0) {
  console.error(`PORT must be a positive integer, got "${process.env['PORT']}"`);
  process.exit(1);
}

createApp({ agentUrl }).listen(port, '0.0.0.0', () => {
  console.log(`Server running on port ${port}; asking the Cedar agent at ${agentUrl}`);
});
