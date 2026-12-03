import * as fs from 'node:fs';
import * as path from 'node:path';

export interface WorkflowStep {
  name?: string;
  id?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
}

export interface WorkflowJob {
  'runs-on'?: string;
  needs?: string | string[];
  permissions?: Record<string, string>;
  environment?: string | { name?: string; url?: string };
  steps?: WorkflowStep[];
}

export interface WorkflowDefinition {
  name?: string;
  on?: Record<string, unknown>;
  concurrency?: {
    group?: string;
    'cancel-in-progress'?: boolean;
  };
  permissions?: Record<string, string>;
  jobs?: Record<string, WorkflowJob>;
}

export interface RetrySimulationResult {
  attempt1FailedJobs: string[];
  rerunJobs: string[];
  artifactsUploadedTotal: number;
  retrySucceeded: boolean;
}

export interface DeployWorkflowAnalysis {
  workflow: WorkflowDefinition;
  valid: boolean;
  violations: string[];
  uploadSteps: Array<{ jobId: string; uses: string; artifactPath?: string }>;
  deploySteps: Array<{ jobId: string; uses: string; id?: string }>;
  deployNeeds: string[];
  retrySimulation: RetrySimulationResult;
}

interface IndexedLine {
  indent: number;
  trimmed: string;
}

function stripInlineComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" && !inDouble) {
      if (inSingle && line[i + 1] === "'") {
        i++;
        continue;
      }
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      if (inDouble && line[i - 1] === '\\') {
        continue;
      }
      inDouble = !inDouble;
    } else if (ch === '#' && !inSingle && !inDouble) {
      if (i === 0 || /\s/.test(line[i - 1])) {
        return line.slice(0, i).trimEnd();
      }
    }
  }
  return line.trimEnd();
}

function findTopLevelColon(text: string): number {
  let inSingle = false;
  let inDouble = false;
  let braceDepth = 0;
  let bracketDepth = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'" && !inDouble) {
      if (inSingle && text[i + 1] === "'") {
        i++;
        continue;
      }
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      if (inDouble && text[i - 1] === '\\') {
        continue;
      }
      inDouble = !inDouble;
    } else if (!inSingle && !inDouble) {
      if (ch === '{') braceDepth++;
      else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
      else if (ch === '[') bracketDepth++;
      else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
      else if (
        ch === ':' &&
        braceDepth === 0 &&
        bracketDepth === 0 &&
        (i === text.length - 1 || text[i + 1] === ' ' || text[i + 1] === '\t')
      ) {
        return i;
      }
    }
  }
  return -1;
}

function splitFlowItems(inner: string): string[] {
  const items: string[] = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;
  let braceDepth = 0;
  let bracketDepth = 0;

  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === "'" && !inDouble) {
      if (inSingle && inner[i + 1] === "'") {
        current += "''";
        i++;
        continue;
      }
      inSingle = !inSingle;
      current += ch;
    } else if (ch === '"' && !inSingle) {
      if (inDouble && inner[i - 1] !== '\\') {
        inDouble = false;
      } else if (!inDouble) {
        inDouble = true;
      }
      current += ch;
    } else if (!inSingle && !inDouble) {
      if (ch === '{') {
        braceDepth++;
        current += ch;
      } else if (ch === '}') {
        braceDepth = Math.max(0, braceDepth - 1);
        current += ch;
      } else if (ch === '[') {
        bracketDepth++;
        current += ch;
      } else if (ch === ']') {
        bracketDepth = Math.max(0, bracketDepth - 1);
        current += ch;
      } else if (ch === ',' && braceDepth === 0 && bracketDepth === 0) {
        if (current.trim().length > 0) {
          items.push(current.trim());
        }
        current = '';
      } else {
        current += ch;
      }
    } else {
      current += ch;
    }
  }

  if (current.trim().length > 0) {
    items.push(current.trim());
  }
  return items;
}

function unquoteScalar(raw: string): string {
  if (raw.length >= 2 && raw.startsWith("'") && raw.endsWith("'")) {
    return raw.slice(1, -1).replace(/''/g, "'");
  }
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    return raw.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  return raw;
}

function parseScalar(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === 'null' || trimmed === '~') {
    return null;
  }
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (/^-?\d+$/.test(trimmed)) return Number(trimmed);

  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    const inner = trimmed.slice(1, -1).trim();
    if (inner === '') return [];
    return splitFlowItems(inner).map(item => parseScalar(item));
  }

  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    const inner = trimmed.slice(1, -1).trim();
    const obj: Record<string, unknown> = {};
    if (inner === '') return obj;
    for (const entry of splitFlowItems(inner)) {
      const colonIdx = findTopLevelColon(entry);
      if (colonIdx !== -1) {
        const key = unquoteScalar(entry.slice(0, colonIdx).trim());
        const val = parseScalar(entry.slice(colonIdx + 1));
        obj[key] = val;
      }
    }
    return obj;
  }

  return unquoteScalar(trimmed);
}

function parseMappingEntries(
  lines: IndexedLine[],
  startIndex: number,
  mapIndent: number,
  target: Record<string, unknown>,
): number {
  let idx = startIndex;
  while (idx < lines.length) {
    const line = lines[idx];
    if (line.indent < mapIndent) break;
    if (line.indent > mapIndent) {
      throw new Error(`Unexpected indentation at "${line.trimmed}"`);
    }
    if (line.trimmed === '-' || line.trimmed.startsWith('- ')) break;

    const colonIdx = findTopLevelColon(line.trimmed);
    if (colonIdx === -1) {
      throw new Error(`Expected mapping entry at "${line.trimmed}"`);
    }
    const key = unquoteScalar(line.trimmed.slice(0, colonIdx).trim());
    const valPart = line.trimmed.slice(colonIdx + 1).trim();
    idx++;

    if (valPart === '') {
      if (idx < lines.length && lines[idx].indent > mapIndent) {
        const [child, nextIdx] = parseBlock(lines, idx, mapIndent + 1);
        target[key] = child;
        idx = nextIdx;
      } else {
        target[key] = null;
      }
    } else {
      target[key] = parseScalar(valPart);
    }
  }
  return idx;
}

function parseBlock(
  lines: IndexedLine[],
  startIndex: number,
  minIndent: number,
): [unknown, number] {
  if (startIndex >= lines.length || lines[startIndex].indent < minIndent) {
    return [null, startIndex];
  }

  const baseIndent = lines[startIndex].indent;
  const firstTrimmed = lines[startIndex].trimmed;

  if (firstTrimmed === '-' || firstTrimmed.startsWith('- ')) {
    const seq: unknown[] = [];
    let idx = startIndex;

    while (idx < lines.length) {
      const line = lines[idx];
      if (line.indent < baseIndent) break;
      if (line.indent > baseIndent) {
        throw new Error(`Unexpected sequence indentation at "${line.trimmed}"`);
      }
      if (line.trimmed !== '-' && !line.trimmed.startsWith('- ')) break;

      if (line.trimmed === '-') {
        idx++;
        const [item, nextIdx] = parseBlock(lines, idx, baseIndent + 1);
        seq.push(item);
        idx = nextIdx;
        continue;
      }

      const rest = line.trimmed.slice(2).trim();
      const colonIdx = findTopLevelColon(rest);
      idx++;

      if (colonIdx !== -1) {
        const itemObj: Record<string, unknown> = {};
        const itemMapIndent = baseIndent + 2;
        const key = unquoteScalar(rest.slice(0, colonIdx).trim());
        const valPart = rest.slice(colonIdx + 1).trim();

        if (valPart === '') {
          if (idx < lines.length && lines[idx].indent > itemMapIndent) {
            const [child, nextIdx] = parseBlock(lines, idx, itemMapIndent + 1);
            itemObj[key] = child;
            idx = nextIdx;
          } else {
            itemObj[key] = null;
          }
        } else {
          itemObj[key] = parseScalar(valPart);
        }

        if (idx < lines.length && lines[idx].indent >= itemMapIndent) {
          idx = parseMappingEntries(lines, idx, lines[idx].indent, itemObj);
        }
        seq.push(itemObj);
      } else {
        seq.push(parseScalar(rest));
      }
    }

    return [seq, idx];
  }

  const map: Record<string, unknown> = {};
  const nextIdx = parseMappingEntries(lines, startIndex, baseIndent, map);
  return [map, nextIdx];
}

export function parseWorkflowYaml(yamlSource: string): WorkflowDefinition {
  const indexed: IndexedLine[] = [];
  for (const rawLine of yamlSource.split(/\r?\n/)) {
    const cleaned = stripInlineComment(rawLine);
    if (cleaned.trim().length === 0) continue;
    const indentMatch = cleaned.match(/^(\s*)/);
    const indent = indentMatch ? indentMatch[1].length : 0;
    indexed.push({ indent, trimmed: cleaned.trim() });
  }

  const [parsed] = parseBlock(indexed, 0, 0);
  return (parsed ?? {}) as WorkflowDefinition;
}

export function loadWorkflowFile(relativeFilePath: string): WorkflowDefinition {
  const fullPath = path.resolve(process.cwd(), relativeFilePath);
  const content = fs.readFileSync(fullPath, 'utf-8');
  return parseWorkflowYaml(content);
}

export function normalizeNeeds(needs: string | string[] | undefined): string[] {
  if (!needs) return [];
  return Array.isArray(needs) ? needs.map(String) : [String(needs)];
}

export function getEffectiveJobPermissions(
  workflow: WorkflowDefinition,
  jobId: string,
): Record<string, string> {
  const job = workflow.jobs?.[jobId];
  return { ...(job?.permissions ?? workflow.permissions ?? {}) };
}

export function evaluateConcurrencyGroup(
  groupExpr: string | undefined,
  githubRef: string,
): string {
  if (!groupExpr) return '';
  const trimmed = groupExpr.trim();
  const exprMatch = trimmed.match(/^\$\{\{\s*(.+?)\s*\}\}$/);
  if (!exprMatch) {
    return trimmed.replaceAll('${{ github.ref }}', githubRef);
  }

  const conditionalMatch = exprMatch[1].match(
    /^github\.ref\s*==\s*'([^']+)'\s*&&\s*'([^']+)'\s*\|\|\s*format\('([^']+)',\s*github\.ref\)$/,
  );
  if (conditionalMatch) {
    const [, targetRef, matchGroup, fallbackFormat] = conditionalMatch;
    return githubRef === targetRef
      ? matchGroup
      : fallbackFormat.replace('{0}', githubRef);
  }

  return trimmed;
}

function sortJobsTopologically(jobs: Record<string, WorkflowJob>): string[] {
  const ordered: string[] = [];
  const visited = new Set<string>();
  const visiting = new Set<string>();

  const visit = (jobId: string) => {
    if (visited.has(jobId) || visiting.has(jobId) || !(jobId in jobs)) return;
    visiting.add(jobId);
    for (const dep of normalizeNeeds(jobs[jobId]?.needs)) {
      visit(dep);
    }
    visiting.delete(jobId);
    visited.add(jobId);
    ordered.push(jobId);
  };

  for (const jobId of Object.keys(jobs)) {
    visit(jobId);
  }
  return ordered;
}

export function simulateFailedDeployRetry(
  workflow: WorkflowDefinition,
): RetrySimulationResult {
  const jobs = workflow.jobs ?? {};
  const jobIds = sortJobsTopologically(jobs);
  let artifactsUploadedTotal = 0;

  const attempt1Status = new Map<string, 'succeeded' | 'failed'>();

  for (const jobId of jobIds) {
    const steps = jobs[jobId]?.steps ?? [];
    let failed = false;
    for (const step of steps) {
      if (step.uses?.startsWith('actions/upload-pages-artifact@')) {
        artifactsUploadedTotal++;
      }
      if (step.uses?.startsWith('actions/deploy-pages@')) {
        // Simulate Attempt 1 transient artifact-visibility failure in deploy-pages
        failed = true;
        break;
      }
    }
    attempt1Status.set(jobId, failed ? 'failed' : 'succeeded');
  }

  const attempt1FailedJobs = jobIds.filter(id => attempt1Status.get(id) === 'failed');

  // GitHub Actions "Re-run failed jobs" only re-executes failed jobs (and downstream dependents)
  const rerunSet = new Set<string>(attempt1FailedJobs);
  let changed = true;
  while (changed) {
    changed = false;
    for (const jobId of jobIds) {
      if (rerunSet.has(jobId)) continue;
      const deps = normalizeNeeds(jobs[jobId]?.needs);
      if (deps.some(dep => rerunSet.has(dep))) {
        rerunSet.add(jobId);
        changed = true;
      }
    }
  }

  const rerunJobs = jobIds.filter(id => rerunSet.has(id));
  let retrySucceeded = rerunJobs.length > 0;

  for (const jobId of rerunJobs) {
    const steps = jobs[jobId]?.steps ?? [];
    for (const step of steps) {
      if (step.uses?.startsWith('actions/upload-pages-artifact@')) {
        artifactsUploadedTotal++;
      }
      if (step.uses?.startsWith('actions/deploy-pages@')) {
        if (artifactsUploadedTotal !== 1) {
          retrySucceeded = false;
        }
      }
    }
  }

  return {
    attempt1FailedJobs,
    rerunJobs,
    artifactsUploadedTotal,
    retrySucceeded,
  };
}

export function analyzePagesDeployWorkflow(
  workflow: WorkflowDefinition,
): DeployWorkflowAnalysis {
  const jobs = workflow.jobs ?? {};
  const uploadSteps: Array<{ jobId: string; uses: string; artifactPath?: string }> = [];
  const deploySteps: Array<{ jobId: string; uses: string; id?: string }> = [];
  const violations: string[] = [];

  for (const [jobId, job] of Object.entries(jobs)) {
    const steps = job?.steps ?? [];
    let jobUploads = false;
    let jobDeploys = false;

    for (const step of steps) {
      if (step.uses?.startsWith('actions/upload-pages-artifact@')) {
        jobUploads = true;
        uploadSteps.push({
          jobId,
          uses: step.uses,
          artifactPath: typeof step.with?.path === 'string' ? step.with.path : undefined,
        });
      }
      if (step.uses?.startsWith('actions/deploy-pages@')) {
        jobDeploys = true;
        deploySteps.push({
          jobId,
          uses: step.uses,
          id: step.id,
        });
      }
    }

    if (jobUploads && jobDeploys) {
      violations.push(
        `Job "${jobId}" combines upload-pages-artifact and deploy-pages in a single job`,
      );
    }
  }

  if (uploadSteps.length !== 1 || uploadSteps[0]?.jobId !== 'build') {
    violations.push('Workflow must have exactly one upload-pages-artifact step in the "build" job');
  }

  if (deploySteps.length !== 1 || deploySteps[0]?.jobId !== 'deploy') {
    violations.push('Workflow must have exactly one deploy-pages step in the "deploy" job');
  }

  if (uploadSteps.some(step => step.jobId === 'deploy')) {
    violations.push('The "deploy" job must not run upload-pages-artifact');
  }

  const deployNeeds = normalizeNeeds(jobs.deploy?.needs);
  if (!deployNeeds.includes('build')) {
    violations.push('The "deploy" job must depend on "build" via needs: build');
  }

  const env = jobs.deploy?.environment;
  const envName = typeof env === 'string' ? env : env?.name;
  if (envName !== 'github-pages') {
    violations.push('The "deploy" job must target the "github-pages" environment');
  }

  const retrySimulation = simulateFailedDeployRetry(workflow);
  if (!retrySimulation.retrySucceeded || retrySimulation.artifactsUploadedTotal !== 1) {
    violations.push(
      `Retrying a failed deployment resulted in ${retrySimulation.artifactsUploadedTotal} uploaded artifacts instead of 1`,
    );
  }

  return {
    workflow,
    valid: violations.length === 0,
    violations,
    uploadSteps,
    deploySteps,
    deployNeeds,
    retrySimulation,
  };
}

export const COMBINED_SINGLE_JOB_WORKFLOW_YAML = `
name: Deploy to GitHub Pages

on:
  push:
    branches: [ main ]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

jobs:
  build-and-deploy:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout
        uses: actions/checkout@v5
      - name: Build
        run: npm run build
      - name: Setup Pages
        uses: actions/configure-pages@v6
      - name: Upload artifact
        uses: actions/upload-pages-artifact@v5
        with:
          path: './dist'
      - name: Deploy to GitHub Pages
        id: deployment
        uses: actions/deploy-pages@v5
`;
