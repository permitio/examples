// Every test file gets fixed, fake settings. None of them is a real credential.
process.env['PERMIT_API_KEY'] = 'test-only-permit-key';
process.env['PERMIT_API_URL'] = 'http://permit.test';
process.env['TRINO_SERVER'] = 'http://trino.test:8080';
delete process.env['TRINO_CATALOG'];
delete process.env['TRINO_SCHEMA'];
