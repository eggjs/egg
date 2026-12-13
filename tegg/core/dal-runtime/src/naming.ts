import deburr from 'es-toolkit/compat/deburr';
import split from 'es-toolkit/compat/split';
import words from 'es-toolkit/compat/words';

export function upperFirst(name: string): string {
  const [first = ''] = split(name, '', 1);
  return first.toUpperCase() + name.slice(first.length);
}

export function camelCase(name: string): string {
  // Keep the word boundaries and casing of existing DAO methods and SQL map keys.
  // Lowercase the whole word first so contextual letters such as Greek final sigma survive.
  return words(deburr(name).replace(/['’]/g, ''))
    .map((word, index) => {
      const lower = word.toLowerCase();
      return index === 0 ? lower : upperFirst(lower);
    })
    .join('');
}

export function pascalCase(name: string): string {
  return upperFirst(camelCase(name));
}
