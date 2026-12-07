import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { RESEARCH_STACK_REPOS } from '../public/office-research-stack.js';

test('each office research card has an ordered, immutable and detailed source entry', async () => {
  const markdown = await readFile(new URL('../docs/market-desk-research-sources.md', import.meta.url), 'utf8');
  // Git on Windows may check Markdown out with CRLF. Exercise both byte forms.
  const lf = markdown.replaceAll('\r\n', '\n');
  for (const contents of [lf, lf.replaceAll('\n', '\r\n')]) {
    const rows = [...contents.replaceAll('\r\n', '\n').matchAll(/^## (\d+)\. ([\w.-]+\/[\w.-]+)\n\n- \[검토한 원문\]\(https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/blob\/([a-f0-9]{40})\/([^\s)]+)\)/gm)];
    assert.equal(rows.length, 20);
    assert.equal(new Set(rows.map(match => match[4])).size, 20);
    assert.deepEqual(rows.map(match => [+match[1], match[2]]), RESEARCH_STACK_REPOS.map(({ id, slug }) => [id, slug]));
    assert.ok(rows.every(match => match[2] === match[3]));
    assert.deepEqual(rows.map(match => 'https://github.com/' + match[3] + '/blob/' + match[4] + '/' + match[5]),
      RESEARCH_STACK_REPOS.map(({ url }) => url));
  }
  for (const match of markdown.matchAll(/\]\(\.\.\/([^ )]+)\)/g)) {
    await readFile(new URL('../' + match[1], import.meta.url), 'utf8');
  }
});
