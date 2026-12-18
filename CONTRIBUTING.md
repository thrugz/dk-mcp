# Contributing to dk-mcp

dk-mcp acts on people's behalf with real Danish shops, banks and public services, so every contributor is approved by hand before their code is reviewed.

## How to get approved

1. **Introduce yourself.** Open a [Request to contribute](../../issues/new?template=request-to-contribute.yml) issue with your name, your LinkedIn profile, what you want to build and why.
2. **Wait for approval.** The maintainer (@thrugz) checks your LinkedIn profile and replies on the issue. If it's a yes, your GitHub handle is added to [`.github/APPROVED_CONTRIBUTORS`](.github/APPROVED_CONTRIBUTORS).
3. **Open your pull request.** Pull requests from handles that aren't approved are closed automatically with a link back here. Once you're approved, open it again.

Until you're approved, please don't spend much time on code. The answer may be no, or the change may need a different shape.

## Once you're approved

- Keep each pull request to one behaviour change, with tests.
- `npm ci --ignore-scripts` then `npm run check` must pass.
- Only test against accounts you own. Never use someone else's login, basket or data.
- Don't add new dependencies or change workflows without asking first in an issue.
- CI for your first pull requests waits for a maintainer to approve the run.

## Security issues

Don't open a public issue or pull request for a vulnerability. Use [private vulnerability reporting](../../security/advisories/new) instead.
