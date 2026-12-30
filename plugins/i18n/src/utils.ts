export function isObject(obj: any): boolean {
  return Object.prototype.toString.call(obj) === '[object Object]';
}

export function formatLocale(locale: string): string {
  // support zh_CN, en_US, zh_Hans_CN, zh_Hant_CN => zh-CN, en-US, zh-hans-cn, zh-hant-cn
  return locale.replaceAll('_', '-').toLowerCase();
}

/**
 * Parse a `.properties` locale file: one `key = value` per line, `;` or `#` starts a comment.
 * Keys below a `[section]` line get the section name as a prefix, such as `section.key`.
 */
export function parseProperties(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  let prefix = '';
  for (const line of content.split(/[\r\n]+/)) {
    if (/^\s*([;#]|$)/.test(line)) continue;

    const section = /^\[([^\]]*)\]\s*$/.exec(line);
    if (section) {
      prefix = `${parseToken(section[1])}.`;
      continue;
    }

    const index = line.indexOf('=');
    if (index > 0) {
      result[prefix + parseToken(line.slice(0, index))] = parseToken(line.slice(index + 1));
    }
  }
  return result;
}

function parseToken(raw: string): string {
  const token = raw.trim();
  const quoted = /^(["'])(.*)\1$/.exec(token);
  if (quoted) {
    const text = quoted[1] === '"' ? token : quoted[2];
    try {
      // JSON handles escapes such as `\n`
      return String(JSON.parse(text));
    } catch {
      return text;
    }
  }
  // cut the comment at the first unescaped `;` or `#`, then unescape `\;`, `\#` and `\\`
  return token
    .replace(/^((?:\\.|[^\\;#])*)[;#].*$/, '$1')
    .replace(/\\([\\;#])/g, '$1')
    .trim();
}
