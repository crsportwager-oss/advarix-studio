/** Deploying to Base44 from GitHub: only after CI passes, the tested commit, a pinned CLI, no secrets in the file. */
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const wf = readFileSync('../../.github/workflows/deploy.yml', 'utf8');

describe('Base44 deploy workflow', () => {
  it('runs after a green CI run on main, or by hand', () => {
    expect(wf).toMatch(/workflow_run:\s*\n\s*workflows: \[CI\]\s*\n\s*types: \[completed\]\s*\n\s*branches: \[main\]/);
    expect(wf).toContain("github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.event == 'push'");
    expect(wf).toContain('workflow_dispatch:');
    // The CI workflow this waits for is really called CI.
    expect(readFileSync('../../.github/workflows/ci.yml', 'utf8')).toMatch(/^name: CI$/m);
  });
  it('deploys the commit CI tested, with a pinned CLI and the commit hash Base44 needs', () => {
    expect(wf).toContain('ref: ${{ github.event.workflow_run.head_sha || github.sha }}');
    expect(wf).toMatch(/npx --yes base44@\d+\.\d+\.\d+ deploy --yes --build --git-hash "\$\{\{ github\.event\.workflow_run\.head_sha \|\| github\.sha \}\}"/);
  });
  it('reads credentials only from GitHub settings, skips without them, and has read-only permissions', () => {
    expect(wf).toContain('BASE44_API_KEY: ${{ secrets.BASE44_API_KEY }}');
    expect(wf).toContain('BASE44_APP_ID: ${{ vars.BASE44_APP_ID || secrets.BASE44_APP_ID }}');
    expect(wf).not.toMatch(/b44k_[A-Za-z0-9]{8,}/);
    expect(wf).toContain('echo "ready=false"');
    expect(wf).toMatch(/permissions:\s*\n\s*contents: read/);
  });
  it('is the only workflow that deploys the app', () => {
    const others = readdirSync('../../.github/workflows').filter((f) => f !== 'deploy.yml').map((f) => readFileSync(`../../.github/workflows/${f}`, 'utf8'));
    for (const o of others) expect(o).not.toMatch(/base44@?[\d.]* deploy/);
  });
});
