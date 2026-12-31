/** Custom email wording (src/lib/email-templates.js, renderEmail, the preview). */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as T from '../../../src/lib/email-templates.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { renderEmail } from '../../../src/lib/notify.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { SAMPLE_DATA, buildTemplatePreview } from '../../../src/lib/email-template-preview.server.js';

const APP = 'https://studio.example.com';
const ws = { tenantId: 'ws1', projectId: 'p1', workspaceName: 'Golden Touch' };

describe('checking templates', () => {
  it('accepts the fill-ins each email has and refuses the rest', () => {
    expect(T.checkTemplates({ kinds: { mention: { subject: '{actor} needs you on {project}', lead: 'Hi! {actor} mentioned you.' } }, signoff: '— The {workspace} team' })).toEqual({});
    const p = T.checkTemplates({ kinds: { mention: { subject: '{actor} assigned {task}' } }, signoff: '' });
    expect(p.mention[0]).toContain('{task}, which this email doesn\'t have');
    expect(T.checkTemplates({ kinds: { reply: { lead: 'Stray { brace' } }, signoff: '' }).reply[0]).toContain('{ or }');
  });
  it('refuses links, email addresses, angle brackets and control characters', () => {
    for (const bad of ['Visit https://evil.test now', 'see www.example', 'go to golden-touch.com', 'mail help@golden.co', '<b>hi</b>', 'a\u0007b']) {
      expect(Object.keys(T.checkTemplates({ kinds: { mention: { lead: bad } }, signoff: '' }))).toEqual(['mention']);
    }
    expect(T.checkTemplates({ kinds: {}, signoff: 'Call https://x.io' }).signoff).toBeDefined();
    expect(T.checkTemplates({ kinds: { mention: { lead: 'x'.repeat(401) } }, signoff: '' }).mention[0]).toContain('too long');
  });
  it('cleans saved templates and drops empty ones', () => {
    expect(T.cleanTemplates({ kinds: { mention: { subject: '  Hi   {actor} ', lead: '' }, reply: { subject: '', lead: '' }, bogus: { subject: 'x' } }, signoff: ' Bye ' }))
      .toEqual({ kinds: { mention: { subject: 'Hi {actor}', lead: '' } }, signoff: 'Bye' });
    expect(T.cleanTemplates(null)).toEqual({ kinds: {}, signoff: '' });
  });
});

describe('emails with custom wording', () => {
  const templates = {
    kinds: {
      mention: { subject: '{actor} needs you on {project}', lead: 'Hey! {actor} mentioned you in {workspace}.' },
      assignment: { subject: 'New task: {task} (due {due})', lead: '' },
      invitation: { subject: 'Join {workspace}', lead: '{actor} would love you on the team as {role}.' },
      digest: { subject: 'Your {period} catch-up: {count} things', lead: '' },
    },
    signoff: '— The {workspace} team & friends',
  };
  it('uses the custom subject and opening line, and keeps the rest', () => {
    const e = renderEmail('mention', { ...ws, actorName: 'Kofi', projectName: 'Spring', body: 'Look at <this>' }, { appUrl: APP, unsubscribeUrl: `${APP}/u`, templates });
    expect(e.subject).toBe('Kofi needs you on Spring');
    expect(e.text.split('\n')[0]).toBe('Hey! Kofi mentioned you in Golden Touch.');
    expect(e.text).toContain('"Look at <this>"');
    expect(e.text).toContain('Open the comments: https://studio.example.com/w/ws1/projects/p1?tab=comments');
    expect(e.text).toContain('— The Golden Touch team & friends');
    expect(e.html).toContain('— The Golden Touch team &amp; friends');
    expect(e.html).toContain('Look at &lt;this&gt;');
    expect(e.text).toContain('Stop these emails');
  });
  it('fills each email\'s own details, and keeps the standard wording where none is set', () => {
    expect(renderEmail('assignment', { ...ws, actorName: 'Kofi', taskTitle: 'Captions', dueDate: 'Jan 15' }, { templates }).subject).toBe('New task: Captions (due Jan 15)');
    expect(renderEmail('assignment', { ...ws, actorName: 'Kofi', taskTitle: 'Captions' }, { templates }).subject).toBe('New task: Captions (due no due date)');
    expect(renderEmail('reply', { ...ws, actorName: 'Kofi', projectName: 'Spring', body: 'ok' }, { templates }).subject).toBe('Kofi replied in Spring');
    expect(renderEmail('digest', { ...ws, period: 'weekly', items: [{ title: 'a' }, { title: 'b' }], more: 1 }, { templates }).subject).toBe('Your weekly catch-up: 3 things');
  });
  it('keeps invitation instructions and leaves the quiet-hours email alone', () => {
    const inv = renderEmail('invitation', { ...ws, actorName: 'Kofi', roleLabel: 'Editor', expires: 'on Jan 26' }, { templates });
    expect(inv.subject).toBe('Join Golden Touch');
    expect(inv.text.split('\n')[0]).toBe('Kofi would love you on the team as Editor. Sign in with this email address to accept or decline. The invitation expires on Jan 26.');
    const quiet = renderEmail('digest', { ...ws, period: 'quiet', items: [{ title: 'a' }] }, { templates });
    expect(quiet.subject).toBe('While you were away: 1 update from Golden Touch');
  });
  it('ignores templates with problems when rendering, so a bad save can\'t break emails', () => {
    const e = renderEmail('mention', { ...ws, actorName: 'Kofi', projectName: 'Spring' }, { templates: { kinds: { mention: { subject: '', lead: '' } }, signoff: '' } });
    expect(e.subject).toBe('Kofi mentioned you in Spring');
  });
});

describe('preview', () => {
  it('shows sample details, the standard wording to compare, and leaves out parts that need a fix', () => {
    const workspace = { id: 'ws1', name: 'Golden Touch' };
    const p = buildTemplatePreview({ workspace, kind: 'mention', appUrl: APP, templates: { kinds: { mention: { subject: 'Ping from {actor}', lead: 'Go to https://evil.test' } }, signoff: '' } });
    expect(p.problems.mention).toBeDefined();
    expect(p.subject).toBe('A teammate mentioned you in Sample project'); // whole kind left out until fixed
    expect(p.standard.subject).toBe('A teammate mentioned you in Sample project');
    expect(p.html).toContain('pointer-events:none');
    const ok = buildTemplatePreview({ workspace, kind: 'invitation', appUrl: APP, templates: { kinds: { invitation: { subject: 'Join {workspace}', lead: '' } }, signoff: 'Thanks!' } });
    expect(ok.subject).toBe('Join Golden Touch');
    expect(ok.text).toContain('Thanks!');
    expect(JSON.stringify(SAMPLE_DATA)).not.toMatch(/@/);
    expect(Object.keys(SAMPLE_DATA).sort()).toEqual(Object.keys(T.TEMPLATE_KINDS).sort());
  });
});
