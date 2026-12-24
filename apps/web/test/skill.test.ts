/**
 * SKILL.md (repo root) is the source; apps/web/public holds the copy served at /SKILL.md. After an
 * edit, copy it from the repo root:
 *   cp SKILL.md apps/web/public/ && cp references/*.md apps/web/public/references/
 * Also keeps the documented block ids, composer links and signing script in step with the code.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { hashTypedData } from 'viem';
import { BLOCK_CATEGORIES, blockCreatorParams, blockRegistry, cardPublishTypedData } from '@jebi/core';
import { PRESETS } from '@jebi/ui';
import { readComposePrefill } from '../src/app/compose/prefill';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const pub = fileURLToPath(new URL('../public/', import.meta.url));
const read = (p: string) => readFileSync(p, 'utf8');
const skill = read(`${root}SKILL.md`);
const signed = read(`${root}references/publish-signed.md`);

describe('SKILL.md', () => {
  it('the served copies equal the repo root ones', () => {
    expect(read(`${pub}SKILL.md`)).toBe(skill);
    expect(readdirSync(`${pub}references`).sort()).toEqual(readdirSync(`${root}references`).sort());
    for (const f of readdirSync(`${root}references`)) expect(read(`${pub}references/${f}`), f).toBe(read(`${root}references/${f}`));
  });

  it('names only blocks, categories and pictures that exist', () => {
    const projects = new Set(blockRegistry.blocks.map((b) => b.project.id));
    const ids = [...`${skill}${signed}`.matchAll(/\b[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*\b/g)]
      .map((m) => m[0]).filter((id) => projects.has(id.split('.')[0]));
    expect(ids.length).toBeGreaterThan(3);
    for (const id of ids) expect(blockRegistry.get(id), id).toBeDefined();
    for (const c of BLOCK_CATEGORIES) expect(skill).toContain(`\`${c}\``);
    for (const p of PRESETS) expect(skill).toContain(`\`${p}\``);
  });

  it('every composer link fills the page it opens', () => {
    const to = '0x664bB672e306DC304ADAE5F0d0663844fEB74984';
    const links = [...skill.matchAll(/https:\/\/jebi\.app\/compose\?blocks=[a-z][^"\s`]*/g)]
      .map((m) => m[0].replace(/\\\(\$to\|@uri\)/g, to).replace(/\\\(\$[td]\|@uri\)/g, 'text'));
    expect(links).toHaveLength(3);
    for (const link of links) {
      const sp = new URL(link).searchParams;
      const fields = sp.get('blocks')!.split(',').map((id) => blockCreatorParams(blockRegistry.get(id)!).map((f) => f.name));
      const p = readComposePrefill(sp, fields);
      expect(p.title && p.description && p.picture, link).toBeTruthy();
      fields.forEach((names, i) => expect(Object.keys(p.stageParams[i] ?? {}), link).toEqual(names));
    }
  });

  it('the signing script builds the PublishCard message the server checks', () => {
    const code = /```js\n([\s\S]*?)```/.exec(signed)![1];
    const dir = mkdtempSync(join(tmpdir(), 'jebi-skill-'));
    try {
      // Run from apps/web so `viem` resolves; the files it writes go to the temporary directory.
      execFileSync(process.execPath, ['--input-type=module', '-e', code.replace(/writeFileSync\('/g, `writeFileSync(${JSON.stringify(`${dir}/`)} + '`)], {
        cwd: fileURLToPath(new URL('..', import.meta.url)),
      });
      const card = JSON.parse(read(join(dir, 'card.json')));
      const typed = JSON.parse(read(join(dir, 'typed-data.json')));
      expect(hashTypedData(typed)).toBe(hashTypedData(cardPublishTypedData(card)));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
