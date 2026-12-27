/** What the result of `logout()` means. */
export function LogoutResult({ isConfirmed }: { isConfirmed: boolean }) {
  return (
    <p role="status" className="mt-4 text-sm">
      {isConfirmed
        ? 'true: Permit confirmed the end of the session.'
        : 'false: there was no session to end, or Permit did not confirm the end of it. After a ' +
          'private browser login it is always false: the token stays valid until it expires.'}
    </p>
  );
}
