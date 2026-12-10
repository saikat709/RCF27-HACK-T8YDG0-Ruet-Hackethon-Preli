/** Quoted literals in a rule text: condition values, in straight or curly quotes. */
export const QUOTED_RE = /"([^"]*)"|“([^”]*)”/g;

/** The desk's own words in lower case, with quoted values removed. */
export function proseOf(text) {
  return text.replace(QUOTED_RE, ' ').toLowerCase();
}
