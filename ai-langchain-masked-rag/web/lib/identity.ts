/**
 * The demo identity and the Appearance setting, both from cookies. The persona cookie is not
 * authentication: a real app takes the user key from a verified session.
 */

export const PERSONA_COOKIE = 'persona';
export const APPEARANCE_COOKIE = 'appearance';
export const PERSONA_KEYS = ['callum', 'ines', 'noor', 'odalys', 'sefa'] as const;
export const DEFAULT_PERSONA = 'callum';

export type PersonaKey = (typeof PERSONA_KEYS)[number];
export type Appearance = 'light' | 'dark';

function isPersonaKey(value: string): value is PersonaKey {
  return (PERSONA_KEYS as readonly string[]).includes(value);
}

/** The persona a cookie names, or the default one when it is missing or unknown. */
export function personaFrom(cookie: string | undefined): PersonaKey {
  return cookie !== undefined && isPersonaKey(cookie) ? cookie : DEFAULT_PERSONA;
}

/** `dark` only when the cookie says so. */
export function appearanceFrom(cookie: string | undefined): Appearance {
  return cookie === 'dark' ? 'dark' : 'light';
}
