/**
 * The app's address as SuperTokens needs it. The API and the website are the same Next.js app, so
 * both domains are the address the browser opens: `APP_URL` on the server, the page's own origin in
 * the browser.
 */
export function appInfo(appUrl: string) {
  return {
    appName: 'SuperTokens + Permit Demo',
    apiDomain: appUrl,
    websiteDomain: appUrl,
    apiBasePath: '/api/auth',
    websiteBasePath: '/auth',
  };
}
