import { Given, When, Then, type World } from '@cucumber/cucumber';
import { expect } from '@playwright/test';
import {
  COMBINED_SINGLE_JOB_WORKFLOW_YAML,
  analyzePagesDeployWorkflow,
  evaluateConcurrencyGroup,
  getEffectiveJobPermissions,
  loadWorkflowFile,
  parseWorkflowYaml,
  type DeployWorkflowAnalysis,
  type WorkflowDefinition,
} from '../support/deploy-workflow';

declare module '@cucumber/cucumber' {
  interface World {
    candidateDeployWorkflow?: WorkflowDefinition;
    deployWorkflowAnalysis?: DeployWorkflowAnalysis;
  }
}

Given(
  'a GitHub Pages workflow where a single {string} job uploads the artifact and deploys',
  function (this: World, jobId: string) {
    const workflow = parseWorkflowYaml(COMBINED_SINGLE_JOB_WORKFLOW_YAML);
    expect(Object.keys(workflow.jobs ?? {})).toEqual([jobId]);
    this.candidateDeployWorkflow = workflow;
  },
);

Given(
  'the repository Pages deployment workflow {string}',
  function (this: World, workflowPath: string) {
    this.candidateDeployWorkflow = loadWorkflowFile(workflowPath);
  },
);

When(
  'I validate the Pages deployment workflow contract and simulate retrying a failed deployment',
  function (this: World) {
    expect(this.candidateDeployWorkflow).toBeDefined();
    this.deployWorkflowAnalysis = analyzePagesDeployWorkflow(this.candidateDeployWorkflow!);
  },
);

Then(
  'the Pages deployment workflow contract should fail because upload and deploy share a single job',
  function (this: World) {
    const analysis = this.deployWorkflowAnalysis!;
    expect(analysis.valid).toBe(false);
    expect(
      analysis.violations.some(v =>
        v.includes('combines upload-pages-artifact and deploy-pages in a single job'),
      ),
    ).toBe(true);
    expect(analysis.retrySimulation.retrySucceeded).toBe(false);
  },
);

Then(
  'retrying the failed deployment should upload {int} "github-pages" artifacts into the same workflow run',
  function (this: World, expectedCount: number) {
    const analysis = this.deployWorkflowAnalysis!;
    expect(analysis.retrySimulation.artifactsUploadedTotal).toBe(expectedCount);
  },
);

Then('the Pages deployment workflow contract should pass', function (this: World) {
  const analysis = this.deployWorkflowAnalysis!;
  expect(analysis.violations).toEqual([]);
  expect(analysis.valid).toBe(true);
});

Then(
  'the workflow should upload the Pages artifact once in the {string} job from {string}',
  function (this: World, expectedJob: string, expectedPath: string) {
    const analysis = this.deployWorkflowAnalysis!;
    expect(analysis.uploadSteps).toHaveLength(1);
    expect(analysis.uploadSteps[0]?.jobId).toBe(expectedJob);
    expect(analysis.uploadSteps[0]?.artifactPath).toBe(expectedPath);
  },
);

Then(
  'the {string} job should depend on {string} and not upload a Pages artifact',
  function (this: World, deployJob: string, buildJob: string) {
    const analysis = this.deployWorkflowAnalysis!;
    expect(analysis.deploySteps).toHaveLength(1);
    expect(analysis.deploySteps[0]?.jobId).toBe(deployJob);
    expect(analysis.deployNeeds).toContain(buildJob);
    expect(analysis.uploadSteps.some(step => step.jobId === deployJob)).toBe(false);
  },
);

Then(
  'retrying the failed deployment should rerun only {string} and keep {int} "github-pages" artifact in the workflow run',
  function (this: World, expectedRerunJob: string, expectedArtifacts: number) {
    const analysis = this.deployWorkflowAnalysis!;
    expect(analysis.retrySimulation.rerunJobs).toEqual([expectedRerunJob]);
    expect(analysis.retrySimulation.artifactsUploadedTotal).toBe(expectedArtifacts);
    expect(analysis.retrySimulation.retrySucceeded).toBe(true);
  },
);

Then(
  'the top-level workflow permissions should only grant {string}',
  function (this: World, perm: string) {
    const [scope, level] = perm.split(':').map(part => part.trim());
    expect(this.deployWorkflowAnalysis!.workflow.permissions).toEqual({
      [scope]: level,
    });
  },
);

Then(
  'the {string} job permissions should only grant {string} and {string}',
  function (this: World, jobId: string, permA: string, permB: string) {
    const workflow = this.deployWorkflowAnalysis!.workflow;
    const parsePerm = (entry: string): [string, string] => {
      const [scope, level] = entry.split(':').map(part => part.trim());
      return [scope, level];
    };
    const expected = Object.fromEntries([parsePerm(permA), parsePerm(permB)]);
    expect(getEffectiveJobPermissions(workflow, jobId)).toEqual(expected);
  },
);

Then(
  'concurrency should not cancel in-progress runs, use group {string} on {string}, and isolate {string}',
  function (this: World, mainGroup: string, mainRef: string, branchRef: string) {
    const concurrency = this.deployWorkflowAnalysis!.workflow.concurrency;
    expect(concurrency?.['cancel-in-progress']).toBe(false);

    const resolvedMain = evaluateConcurrencyGroup(concurrency?.group, mainRef);
    const resolvedBranch = evaluateConcurrencyGroup(concurrency?.group, branchRef);

    expect(resolvedMain).toBe(mainGroup);
    expect(resolvedBranch).not.toBe(mainGroup);
    expect(resolvedBranch).toContain(branchRef);
  },
);
