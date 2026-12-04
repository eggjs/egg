import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import yaml from 'js-yaml';

const root = path.resolve(import.meta.dirname, '../../packages/skills');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const domains = (text) => new Set(Array.from(text.matchAll(/\b(egg-[a-z0-9-]+)\b`?\s+skill\b/g), (match) => match[1]));
const skills = fs.globSync('*/SKILL.md', { cwd: root }).map((file) => path.dirname(file));

test('the published skills and entry point cover the same domains', () => {
  const { files } = JSON.parse(read('package.json'));
  assert.ok(skills.includes('egg'));
  assert.deepEqual(new Set(files), new Set(skills.map((name) => name + '/**/*.md')));
  const targets = new Set(skills.filter((name) => name !== 'egg'));
  assert.deepEqual(domains(read('egg/SKILL.md')), targets);
  const { evals } = JSON.parse(read('eval/evals-routing.json'));
  assert.deepEqual(domains(evals.map((item) => item.expected_output).join('\n')), targets);
});

for (const name of skills) {
  test(name + ' has read-only metadata and links all its references', () => {
    const body = read(name + '/SKILL.md');
    const header = body.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
    assert.ok(header, 'Missing frontmatter');
    const metadata = yaml.load(header[1]);
    assert.match(name, /^egg(-[a-z0-9]+)*$/);
    assert.equal(metadata.name, name);
    assert.equal(metadata['allowed-tools'], 'Read');
    assert.match(metadata.description, /^(Use when\b|本技能用于).+/);

    const linked = body.match(/references\/[\w.-]+\.md/g) ?? [];
    const refs = fs.globSync('references/*.md', { cwd: path.join(root, name) });
    for (const ref of refs) assert.match(path.basename(ref), /^[a-z0-9]+(-[a-z0-9]+)*\.md$/);
    assert.deepEqual(new Set(linked), new Set(refs.map((ref) => ref.split(path.sep).join('/'))));
  });
}

test('each skill has evaluation cases with distinct IDs, prompts and expected outputs', () => {
  const suites = fs.globSync('eval/evals-*.json', { cwd: root }).map((file) => JSON.parse(read(file)));
  assert.deepEqual(suites.map((suite) => suite.skill_name).sort(), [...skills].sort());
  for (const { skill_name, evals } of suites) {
    assert.ok(evals.length > 0, skill_name);
    const ids = new Set();
    for (const { id, prompt, expected_output } of evals) {
      assert.ok(Number.isInteger(id) && !ids.has(id), skill_name + ' case ' + id);
      ids.add(id);
      assert.match(prompt, /\S/);
      assert.match(expected_output, /\S/);
    }
  }
});
