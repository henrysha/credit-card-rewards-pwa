Feature: GitHub Pages deployment workflow contract
  As a maintainer of the Credit Card Rewards PWA
  I want the GitHub Pages workflow to separate artifact upload from deployment with least-privilege permissions and isolated concurrency
  So that failed deployments can be retried without uploading duplicate artifacts or disrupting production deploys

  Scenario: Combined single-job build and deploy workflow fails the Pages deployment contract
    Given a GitHub Pages workflow where a single "build-and-deploy" job uploads the artifact and deploys
    When I validate the Pages deployment workflow contract and simulate retrying a failed deployment
    Then the Pages deployment workflow contract should fail because upload and deploy share a single job
    And retrying the failed deployment should upload 2 "github-pages" artifacts into the same workflow run

  Scenario: Repository deploy workflow separates build artifact upload from deployment
    Given the repository Pages deployment workflow ".github/workflows/deploy.yml"
    When I validate the Pages deployment workflow contract and simulate retrying a failed deployment
    Then the Pages deployment workflow contract should pass
    And the workflow should upload the Pages artifact once in the "build" job from "./dist"
    And the "deploy" job should depend on "build" and not upload a Pages artifact
    And retrying the failed deployment should rerun only "deploy" and keep 1 "github-pages" artifact in the workflow run

  Scenario: Repository deploy workflow scopes job permissions and isolates non-main concurrency
    Given the repository Pages deployment workflow ".github/workflows/deploy.yml"
    When I validate the Pages deployment workflow contract and simulate retrying a failed deployment
    Then the top-level workflow permissions should only grant "contents: read"
    And the "build" job permissions should only grant "contents: read" and "pages: read"
    And the "deploy" job permissions should only grant "pages: write" and "id-token: write"
    And concurrency should not cancel in-progress runs, use group "pages" on "refs/heads/main", and isolate "refs/heads/feature-test"
