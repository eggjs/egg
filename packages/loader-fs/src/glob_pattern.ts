/**
 * An escaped character, a character class, the start of a group, or any other character.
 *
 * A class without the `]` is one token as well. To search for the `]` again from every `[` would be slow.
 */
const TOKEN = /\\.|\[[!^]?\]?(?:\\.|[^\]/\\])*\]?|[@?!+*]\(|./gsu;

/** Marks for an empty alternative of `(a|)` and of `{a,}`, a path can't contain `\0` */
const EMPTY_GROUP = '\0(';
const EMPTY_BRACE = '\0{';

/**
 * Expand every group of a glob pattern, `*.{js,ts}` => `*.js` and `*.ts`.
 *
 * globstar reads `(a|b)`, `@(a|b)` and `?(a|b)` as plain text, so expand them as well.
 * Throw on other syntax that globstar would silently read in a different way than globby did.
 */
export function expandPattern(pattern: string): string[] {
  const tokens = pattern.match(TOKEN) ?? [];
  let index = 0;

  function readUntil(ends: string): string[] {
    let results = [''];
    while (index < tokens.length && !ends.includes(tokens[index])) {
      const values = readToken(tokens[index++]);
      results = results.flatMap((result) => values.map((value) => result + value));
    }
    return results;
  }

  function readToken(token: string): string[] {
    switch (token) {
      case '{':
        return readGroup(',', '}');
      case '(':
      case '@(':
        return readGroup('|', ')');
      case '?(':
        return [EMPTY_GROUP, ...readGroup('|', ')')];
      case '!(':
      case '+(':
      case '*(':
      case '|':
        throw unsupported(token);
    }
    if (token.startsWith('[') && token.includes('[:')) throw unsupported('[:');
    // globby matches a directory with the name `[id]` as well
    return /^\[\w+\]$/.test(token) ? [token, escapeGlob(token)] : [token];
  }

  function readGroup(separator: string, end: string): string[] {
    const branches: string[][] = [];
    do {
      branches.push(readUntil(separator + end));
    } while (tokens[index++] === separator);
    if (tokens[index - 1] !== end) throw unsupported(`a group without "${end}"`);

    if (end === '}' && branches.length === 1) {
      // `{1..3}` is a range, `{a}` is plain text
      if (branches[0].some((branch) => branch.includes('..'))) throw unsupported('..');
      return branches[0].map((branch) => `\\{${branch}\\}`);
    }
    // the quantifier of a regular expression, `(a|b)?`
    if (end === ')' && (tokens[index] === '?' || tokens[index] === '+')) throw unsupported(`)${tokens[index]}`);
    return branches.flat().map((branch) => branch || (end === ')' ? EMPTY_GROUP : EMPTY_BRACE));
  }

  function unsupported(syntax: string): TypeError {
    return new TypeError(
      `Unsupported glob pattern ${JSON.stringify(pattern)}: ${syntax}. ` +
        'Use "{a,b}" to match one of several names and a separate "!" pattern to leave files out',
    );
  }

  return readUntil('')
    .filter((result) => !hasEmptyName(result))
    .map(removeMarks);
}

/** `{a,}/b` => `/b` and `a/b`, no path has an empty name. But `a/{b,}/c` stands for `a/c` as well, `a/?(b)/c` does not. */
function hasEmptyName(pattern: string): boolean {
  return pattern.split('/').some((name, index, names) => {
    if (name === '' || removeMarks(name) !== '') return false;
    const isInside = index > 0 && index < names.length - 1;
    return !isInside || name.includes(EMPTY_GROUP);
  });
}

function removeMarks(pattern: string): string {
  return pattern.replaceAll(EMPTY_GROUP, '').replaceAll(EMPTY_BRACE, '');
}

/** Escape the special characters of a path, so that it can be part of a pattern */
export function escapeGlob(path: string): string {
  return path.replace(/[\\*?[\]{}()|]|^!|[!@+](?=\()/g, '\\$&');
}

/** If the pattern has wildcards, `{a,b}` and other groups have to be expanded before */
export function hasWildcard(pattern: string): boolean {
  return /(?<!\\)[*?[]/.test(pattern);
}
