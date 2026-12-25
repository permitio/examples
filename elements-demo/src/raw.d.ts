/** A file as text. `next.config.ts` has the rule for it. */
declare module '*?raw' {
  const source: string;
  export default source;
}
