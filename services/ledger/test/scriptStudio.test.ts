/** Script studio (Section 21): structured scenes and lines, locked lines, duration, pricing, comparison. */
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as S from '../../../src/lib/script-rules.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { CREATE_KINDS, getModel } from '../../../src/lib/models.js';

type Line = { id: string; kind: string; speaker: string; text: string };
type Scene = { id: string; heading: string; description: string; lines: Line[] };
let n = 0;
const ids = (prefix: string) => `${prefix}${++n}`;

const v1: Scene[] = [
  { id: 's1', heading: 'Kitchen, morning', description: 'A sunlit kitchen.', lines: [
    { id: 'l1', kind: 'action', speaker: '', text: 'A copper bottle sits on the counter.' },
    { id: 'l2', kind: 'narration', speaker: '', text: 'Every sip keeps the Black dollar home.' },
  ] },
  { id: 's2', heading: 'Street', description: '', lines: [
    { id: 'l3', kind: 'dialogue', speaker: 'Ama', text: 'Where did you get that?' },
    { id: 'l4', kind: 'on_screen', speaker: '', text: 'Shop at afroconnect.ca' },
  ] },
];
const lockL2 = S.lockFor(v1, 'l2');
const lockL4 = S.lockFor(v1, 'l4');

describe('locked lines (acceptance: an agent changing a locked line is refused)', () => {
  it('refuses the AI changing one locked line and dropping another, and keeps its other edits', () => {
    const reply = '```json\n' + JSON.stringify({ title: 'x', scenes: [
      { id: 's1', heading: 'Kitchen, morning', description: 'A sunlit kitchen.', lines: [
        { id: 'l1', kind: 'action', text: 'A copper bottle gleams on the counter.' },
        { id: 'l2', kind: 'narration', text: 'Buy now, cheapest bottle ever!' },
      ] },
      { id: 's2', heading: 'Street', lines: [{ id: 'l3', kind: 'dialogue', speaker: 'Ama', text: 'That bottle is gorgeous.' }, { kind: 'narration', text: 'Made to last.' }] },
    ] }) + '\n```';
    const proposed = S.normalizeScenes(S.extractJson(reply).scenes, v1, ids);
    const { scenes, refused } = S.enforceLocks(proposed, v1, [lockL2, lockL4]);
    expect(refused).toEqual([{ lineId: 'l2', reason: 'changed' }, { lineId: 'l4', reason: 'removed' }]);
    const at = new Map<string, Line>(S.allLines(scenes).map((l: Line) => [l.id, l]));
    expect(at.get('l2')!.text).toBe('Every sip keeps the Black dollar home.');
    expect(at.get('l4')!.text).toBe('Shop at afroconnect.ca');
    // The removed locked line goes back to its own scene, at its old place.
    expect(scenes[1].lines.map((l: Line) => l.id).slice(0, 2)).toEqual(['l3', expect.any(String)]);
    expect(scenes[1].lines.findIndex((l: Line) => l.id === 'l4')).toBe(1);
    // The AI's changes to unlocked lines stay.
    expect(at.get('l1')!.text).toBe('A copper bottle gleams on the counter.');
    expect(at.get('l3')!.text).toBe('That bottle is gorgeous.');
    expect(S.lockedChanges(scenes, [lockL2, lockL4])).toEqual([]);
  });
  it('puts a locked line back even when the AI drops its whole scene', () => {
    const proposed = S.normalizeScenes([{ id: 's1', heading: 'Kitchen', lines: [{ id: 'l1', kind: 'action', text: 'A bottle.' }] }], v1, ids);
    const { scenes, refused } = S.enforceLocks(proposed, v1, [lockL4]);
    expect(refused).toEqual([{ lineId: 'l4', reason: 'removed' }]);
    expect(scenes.map((s: Scene) => s.id)).toEqual(['s1', 's2']);
    expect(scenes[1].lines).toEqual([{ id: 'l4', kind: 'on_screen', speaker: '', text: 'Shop at afroconnect.ca' }]);
  });
  it('refuses a member\'s edit that changes a locked line\'s wording, kind or speaker', () => {
    const edited = structuredClone(v1);
    edited[0]!.lines[1]!.text = 'Every sip keeps the dollar home.';
    expect(S.lockedChanges(edited, [lockL2])).toEqual([{ lineId: 'l2', reason: 'changed' }]);
    const kind = structuredClone(v1);
    kind[0]!.lines[1]!.kind = 'on_screen';
    expect(S.lockedChanges(kind, [lockL2])).toHaveLength(1);
    expect(S.lockedChanges(v1, [lockL2, lockL4])).toEqual([]);
  });
  it('lock records keep the wording but not who locked it', () => {
    expect(lockL2).toMatchObject({ line_id: 'l2', scene_id: 's1', kind: 'narration', text: 'Every sip keeps the Black dollar home.' });
    expect(Object.keys(lockL2)).not.toContain('locked_by');
    expect(S.lockFor(v1, 'nope')).toBeNull();
  });
  it('the server refuses edits that touch locked lines, and revisions enforce locks before saving', () => {
    const src = readFileSync(new URL('../../../src/lib/script-fns.js', import.meta.url), 'utf8');
    const save = src.slice(src.indexOf('export const saveScriptEdit'), src.indexOf('export const restoreScriptVersion'));
    expect(save).toMatch(/lockedChanges\(scenes, script\.locked_lines/);
    expect(save).toMatch(/LINE_LOCKED/);
    const approve = src.slice(src.indexOf('export const approveScript'), src.indexOf('export const saveScriptEdit'));
    expect(approve.indexOf('enforceLocks(')).toBeGreaterThan(0);
    expect(approve.indexOf('enforceLocks(')).toBeLessThan(approve.indexOf('addVersion('));
  });
});

describe('scenes and lines (acceptance: each scene links back to its lines)', () => {
  it('keeps the ids of existing scenes and lines across a revision, and gives new ones fresh ids', () => {
    const out = S.normalizeScenes([{ id: 's2', lines: [{ id: 'l3', kind: 'dialogue', speaker: 'Ama', text: 'Hi' }, { id: 'made-up', kind: 'narration', text: 'New' }] }], v1, ids);
    expect(out[0].id).toBe('s2');
    expect(out[0].lines[0].id).toBe('l3');
    expect(out[0].lines[1].id).not.toBe('made-up');
  });
  it('never lets two lines share an id, drops empty lines, and fixes unknown kinds and stray speakers', () => {
    const out = S.normalizeScenes([{ id: 's1', lines: [
      { id: 'l1', kind: 'action', text: 'One' }, { id: 'l1', kind: 'action', text: 'Two' }, { kind: 'song', text: 'Three' },
      { kind: 'narration', speaker: 'Nobody', text: 'Four' }, { kind: 'dialogue', text: '   ' },
    ] }], v1, ids);
    const lines = out[0].lines;
    expect(new Set(lines.map((l: Line) => l.id)).size).toBe(lines.length);
    expect(lines.map((l: Line) => l.kind)).toEqual(['action', 'action', 'action', 'narration']);
    expect(lines[3].speaker).toBe('');
  });
  it('returns nothing usable for replies that aren\'t scripts', () => {
    expect(S.normalizeScenes(null)).toBeNull();
    expect(S.normalizeScenes([{ lines: [{ kind: 'action', text: ' ' }] }])).toBeNull();
    expect(S.extractJson('Sorry, I can\'t help with that.')).toBeNull();
    expect(S.extractJson('Here you go: {"scenes": []} Enjoy!')).toEqual({ scenes: [] });
  });
  it('caps the number of scenes and the length of a line', () => {
    const many = Array.from({ length: 60 }, () => ({ lines: [{ kind: 'action', text: 'x'.repeat(5000) }] }));
    const out = S.normalizeScenes(many, [], ids);
    expect(out).toHaveLength(S.SCRIPT_LIMITS.scenes);
    expect(out[0].lines[0].text).toHaveLength(S.SCRIPT_LIMITS.line);
  });
});

describe('duration and price', () => {
  it('estimates spoken time from spoken lines only, at the language\'s rate', () => {
    const scenes = [{ id: 's', heading: '', description: '', lines: [
      { id: 'a', kind: 'narration', speaker: '', text: Array(150).fill('word').join(' ') },
      { id: 'b', kind: 'action', speaker: '', text: Array(500).fill('unspoken').join(' ') },
    ] }];
    expect(S.spokenCount(scenes, 'en')).toBe(150);
    expect(S.estimateSeconds(scenes, 'en')).toBe(60);
    expect(S.estimateSeconds(scenes, 'de')).toBe(Math.round((150 / 130) * 60));
  });
  it('counts characters for Chinese and Japanese', () => {
    const scenes = [{ id: 's', heading: '', description: '', lines: [{ id: 'a', kind: 'narration', speaker: '', text: '我们的铜瓶' }] }];
    expect(S.spokenCount(scenes, 'zh')).toBe(5);
    expect(S.estimateSeconds([{ ...scenes[0]!, lines: [{ ...scenes[0]!.lines[0]!, text: '好'.repeat(240) }] }], 'zh')).toBe(60);
  });
  it('prices one unit per started minute, within the model\'s limit', () => {
    expect(S.scriptUnits(15)).toBe(1);
    expect(S.scriptUnits(60)).toBe(1);
    expect(S.scriptUnits(90)).toBe(2);
    expect(S.scriptUnits(0)).toBe(1);
    expect(S.scriptUnits(Math.max(...S.TARGET_SECONDS))).toBeLessThanOrEqual(getModel('base44.script').maxCount);
  });
  it('copies only the spoken lines for a voice-over', () => {
    expect(S.spokenText(v1)).toBe('Every sip keeps the Black dollar home.\n\nWhere did you get that?');
  });
});

describe('requests', () => {
  const request = { title: '', format: 'video_ad', audience: '', tone: 'warm', language: 'en', target_seconds: 30, notes: 'A copper bottle for the AfroConnect marketplace.', use_brief: false };
  it('accept a complete request and refuse incomplete ones', () => {
    expect(S.checkScriptRequest({ request })).toEqual([]);
    expect(S.checkScriptRequest({ request: { ...request, notes: 'short' } })[0].message).toMatch(/what the script is about/);
    expect(S.checkScriptRequest({ request: { ...request, notes: '', use_brief: true } })).toEqual([]);
    expect(S.checkScriptRequest({ request: { ...request, target_seconds: 45 } })[0].message).toMatch(/length/);
    expect(S.checkScriptRequest({ request, mode: 'revise', instructions: '' })[0].message).toMatch(/what to change/);
  });
  it('block the brand kit\'s banned words in the request, and flag them in written lines', () => {
    const brand = { name: 'AfroConnect', banned_terms: ['cheap'] };
    expect(S.checkScriptRequest({ request, brand, mode: 'revise', instructions: 'make it sound cheap' })[0].code).toBe('POLICY_BLOCKED');
    const scenes = [{ id: 's', heading: '', description: '', lines: [{ id: 'x', kind: 'narration', speaker: '', text: 'Not cheap, just fair.' }] }];
    expect(S.bannedLineFlags(scenes, brand)).toEqual([{ lineId: 'x', terms: ['cheap'] }]);
  });
  it('tell the AI the language, length, brand rules and which lines are locked', () => {
    const brand = { name: 'AfroConnect', voice_rules: 'Proud and warm.', banned_terms: ['cheap'], required_disclaimers: ['Prices in CAD.'] };
    const draft = S.buildScriptPrompt({ mode: 'draft', request: { ...request, language: 'fr' }, brand });
    expect(draft.system).toMatch(/Write in French/);
    expect(draft.system).toMatch(/about 75 spoken words/);
    expect(draft.system).toMatch(/Never use these words: cheap/);
    expect(draft.system).toMatch(/Prices in CAD/);
    const revise = S.buildScriptPrompt({ mode: 'revise', request, previous: v1, locks: [lockL2], instructions: 'Shorter' });
    expect(revise.user).toMatch(/"id":"l2","kind":"narration","speaker":"","text":"Every sip keeps the Black dollar home.","locked":true/);
    expect(revise.user).not.toMatch(/"id":"l1"[^}]*"locked":true/);
  });
});

describe('comparing versions', () => {
  it('marks lines as same, changed (with the old wording), added or removed, matched by id', () => {
    const v2 = structuredClone(v1);
    v2[0]!.lines[0]!.text = 'A copper bottle gleams.';
    v2[1]!.lines.splice(1, 1);
    v2[1]!.lines.push({ id: 'l9', kind: 'narration', speaker: '', text: 'Made to last.' });
    const { rows, counts } = S.diffVersions(v1, v2);
    expect(counts).toEqual({ same: 2, changed: 1, added: 1, removed: 1 });
    expect(rows[0].lines[0]).toMatchObject({ status: 'changed', before: { text: 'A copper bottle sits on the counter.' } });
    expect(rows[1].lines.map((l: { status: string }) => l.status)).toEqual(['same', 'added', 'removed']);
  });
  it('lists a scene that was removed entirely', () => {
    const { rows, counts } = S.diffVersions(v1, [v1[0]]);
    expect(counts.removed).toBe(2);
    expect(rows.at(-1)).toMatchObject({ removedScene: true });
  });
});

describe('billing and isolation', () => {
  it('the script model is priced per minute and kept out of the Create tab', () => {
    const m = getModel('base44.script');
    expect(m).toMatchObject({ kind: 'script', unit: 'script_minute', launched: false });
    expect(CREATE_KINDS.has('script')).toBe(false);
    const jobs = readFileSync(new URL('../../../src/lib/job-fns.js', import.meta.url), 'utf8');
    expect(jobs).toMatch(/if \(!CREATE_KINDS\.has\(model\?\.kind\)\) throw new AccessError\("Approve this job in the project's Scripts tab\."/);
  });
  it('every Scripts server function requires sign-in and validates its input', () => {
    const src = readFileSync(new URL('../../../src/lib/script-fns.js', import.meta.url), 'utf8');
    const fns = src.split('createServerFn(').slice(1);
    expect(fns.length).toBe(9);
    for (const f of fns) {
      expect(f).toMatch(/\.middleware\(\[requireUser\]\)/);
      expect(f).toMatch(/\.validator\(z\.object/);
      expect(f).toMatch(/requireWorkspaceRole\(context, data\.tenantId/);
    }
  });
  it('the writing adapter is the only script code that calls the AI', () => {
    const fns = readFileSync(new URL('../../../src/lib/script-fns.js', import.meta.url), 'utf8');
    expect(fns).not.toMatch(/@tanstack\/ai|ai\.server/);
    expect(fns).toMatch(/from "@\/lib\/providers\/base44-script\.server"/);
  });
});

// These call the real TanStack AI library against a local stand-in for the Base44 AI gateway (the same
// OpenAI-compatible protocol), so no key or paid call is needed. They need the app's packages installed
// (npm ci at the repository root); CI's ledger job installs only the ledger's, so there they're skipped.
const appPackages = existsSync(new URL('../../../node_modules/@tanstack/ai/package.json', import.meta.url));
describe.skipIf(!appPackages)('writing through the AI gateway (stand-in)', () => {
  async function standIn(respond: (body: { messages: { role: string; content: string }[] }) => { status?: number; text?: string; error?: string }) {
    const seen: { messages: { role: string; content: string }[] }[] = [];
    const server = http.createServer(async (req, res) => {
      let raw = '';
      for await (const c of req) raw += c;
      const body = JSON.parse(raw || '{}');
      seen.push(body);
      const r = respond(body);
      if (r.status && r.status >= 400) {
        res.writeHead(r.status, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: r.error ?? 'failed', type: 'invalid_request_error' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const chunk = (delta: object, finish: string | null) => res.write(`data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      chunk({ role: 'assistant', content: r.text ?? '' }, 'stop');
      res.end('data: [DONE]\n\n');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as { port: number };
    // @ts-ignore package from the Base44 app, present only where the app's packages are installed
    const { openaiCompatibleText } = await import('@tanstack/ai-openai/compatible');
    const adapter = openaiCompatibleText('automatic', { name: 'base44', baseURL: `http://127.0.0.1:${port}/v1`, apiKey: 'test' });
    return { adapter, seen, close: () => server.close() };
  }
  const running = { id: 'job-1', state: 'running' };
  const load = async () => {
    // @ts-expect-error plain JavaScript module from the Base44 app
    return (await import('../../../src/lib/providers/base44-script.server.js')).writeScript;
  };

  it('refuses to run for a job that isn\'t running', async () => {
    const writeScript = await load();
    await expect(writeScript({}, { state: 'reserved' }, { system: 'x', user: 'y' })).rejects.toMatchObject({ kind: 'technical' });
  });
  it('acceptance: the AI changes a locked line in a revision, and the change is refused', async () => {
    const writeScript = await load();
    const changed = { scenes: [{ id: 's1', heading: 'Kitchen', lines: [{ id: 'l1', kind: 'action', text: 'A bottle.' }, { id: 'l2', kind: 'narration', text: 'Cheapest bottle ever!' }] }, v1[1]] };
    const gw = await standIn(() => ({ text: 'Here is the revision:\n```json\n' + JSON.stringify(changed) + '\n```' }));
    try {
      const prompt = S.buildScriptPrompt({ mode: 'revise', request: { format: 'video_ad', language: 'en', target_seconds: 30, notes: 'x' }, previous: v1, locks: [lockL2], instructions: 'Punchier' });
      const reply = await writeScript({}, running, prompt, { adapter: gw.adapter });
      expect(gw.seen[0]!.messages.map((m) => m.role)).toEqual(['system', 'user']);
      expect(gw.seen[0]!.messages[1]!.content).toMatch(/"locked":true/);
      const proposed = S.normalizeScenes(S.extractJson(reply).scenes, v1);
      const { scenes, refused } = S.enforceLocks(proposed, v1, [lockL2]);
      expect(refused).toEqual([{ lineId: 'l2', reason: 'changed' }]);
      expect(S.allLines(scenes).find((l: Line) => l.id === 'l2').text).toBe('Every sip keeps the Black dollar home.');
      expect(S.allLines(scenes).find((l: Line) => l.id === 'l1').text).toBe('A bottle.');
    } finally {
      gw.close();
    }
  });
  it('reports a content refusal as a policy failure and an outage as a technical one', async () => {
    const writeScript = await load();
    const refusal = await standIn(() => ({ status: 400, error: 'Request blocked by content_filter' }));
    const outage = await standIn(() => ({ status: 500, error: 'upstream exploded' }));
    try {
      await expect(writeScript({}, running, { system: 's', user: 'u' }, { adapter: refusal.adapter })).rejects.toMatchObject({ kind: 'policy' });
      await expect(writeScript({}, running, { system: 's', user: 'u' }, { adapter: outage.adapter })).rejects.toMatchObject({ kind: 'technical' });
    } finally {
      refusal.close();
      outage.close();
    }
  });
  it('an empty reply is a technical failure', async () => {
    const writeScript = await load();
    const gw = await standIn(() => ({ text: '' }));
    try {
      await expect(writeScript({}, running, { system: 's', user: 'u' }, { adapter: gw.adapter })).rejects.toMatchObject({ kind: 'technical', failure: 'empty_output' });
    } finally {
      gw.close();
    }
  });
});
