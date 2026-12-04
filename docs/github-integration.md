# GitHub activity

Workbench shows open pull requests and highlights requested reviews, changes requested, failed head checks, and approvals. It automatically skips archived repositories. A pull request appears once even if it matches several activity filters. Review requests also appear in **Needs Attention** and can be acknowledged locally.

## Connect GitHub

1. Install GitHub CLI and sign in with `gh auth login --hostname github.com`. Choose the account that can access your repositories.
2. In **Workbench → Settings → GitHub activity**, enter up to 10 repositories as `owner/name`, or leave the field blank to search across the signed-in account’s accessible repositories.
3. Select **Enable GitHub activity**. Use the filter in Mission Control to focus on one category, and open a pull request to review it on GitHub.

Workbench reads the GitHub CLI credential only after you enable the feed. The credential stays in the main process for the API requests. GitHub CLI owns authentication storage. If a packaged app cannot find the CLI, launch it from an environment where `gh` is on the path or set `WORKBENCH_GH_BIN` to the CLI’s absolute path. [GitHub CLI authentication](https://docs.github.com/en/github-cli/github-cli/authenticating-with-github-cli)

The GitHub API was verified with the local CLI account and a public pull request sample. Check organisation repository access and a real review request during your work-account smoke test.

## Scope

- The feed supports GitHub.com and the active GitHub CLI account. Each search shows up to 20 results and indicates when GitHub returns partial or capped results. Organisation-owned repositories are subject to the account’s permissions and access policies.
- Work Item pull request URLs and Project web links show matching activity when their pull request is in the feed. Local checkout and branch associations are independent.
- Workbench refreshes enabled activity about every two minutes and keeps the last successful result when the same account’s feed fails. Repository settings live in the Workbench profile. Disabling activity clears the displayed feed and keeps your repository selection.
- GitHub searches are read-only. Review requests and review decisions come from GitHub. Workbench currently deduplicates GitHub rows and direct review alerts by their provider identifiers. Codex conversation alerts remain independent.
