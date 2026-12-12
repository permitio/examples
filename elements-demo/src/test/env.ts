// Every test file gets fixed, fake settings. None of them is a real credential.
process.env['PERMIT_API_KEY'] = 'test-only-permit-key';
process.env['PERMIT_API_URL'] = 'http://permit.test';
process.env['PERMIT_PDP_URL'] = 'http://pdp.test';
delete process.env['PERMIT_ELEMENTS_URL'];
delete process.env['PERMIT_ELEMENTS_API_URL'];
delete process.env['JWT_SIGNING_KEY_PATH'];
delete process.env['OIDC_ISSUER'];
delete process.env['OIDC_CLIENT_ID'];
delete process.env['OIDC_JWKS_URL'];
