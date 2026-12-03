# AI providers

The PR review, bug fix and review fix agents use two model providers, in this order:

1. **Cribl StreamAI gateway**, when `CRIBL_AI_GATEWAY_URL` and
   `CRIBL_AI_GATEWAY_API_KEY` are both set.
2. **Google Gemini**, when `GOOGLE_API_KEY` is set.

At least one must be configured. In CI both are set from secrets in the
`jira-mcp` environment.

## Cribl StreamAI gateway

The router calls the gateway's Anthropic Messages endpoint with model
`cribl/auto`, the only model StreamAI accepts, and the gateway picks the
upstream model. The agents log which model answered each run, for example
`Generated with cribl-streamai (claude-haiku-5-5)`.

- `CRIBL_AI_GATEWAY_URL`: the gateway root, for example
  `https://stream-ai.<workspace>.<org>.cribl-staging.cloud`. A trailing `/v1`
  is accepted and normalized.
- `CRIBL_AI_GATEWAY_API_KEY`: a client key from **StreamAI → Keys → Add Key**
  in that workspace. Keys expire after at most a year, so rotate before then.

## Google Gemini

Uses `gemini-flash-latest`, an alias that follows Google's current Flash
model, so a model retirement doesn't break the fallback. Set `GEMINI_MODEL`
to pin a specific model.

## Fallback

If a provider fails before the run has called any tool, the agent restarts
the run on the next provider, whatever the error: a rate limit, an outage, a
retired model or a bad key. Once a tool has run, the agent does not restart,
because the restart would repeat what that tool did (writing files, opening a
PR, posting a review). The run fails instead.

## Issue classifier: decision model first

The issue classifier (`.github/workflows/issue-classifier.yml`) asks Cribl's
decision model before the chat providers. A decision model answers typed
questions with calibrated probabilities instead of text, which suits a
yes/no judgment like "is this a small, clear bug?".

- `DECISIONS_API_URL`: the cribl-ai host that serves
  `POST /api/proxy/decisions`. Today that is a temporary preview deployment,
  so the URL changes when the host moves. Unset skips the decision model.

If the decision model fails, refuses the request or answers in an unexpected
shape, the classifier asks the chat providers above the same questions, and
its comment says which model answered. Once StreamAI serves decision models,
the classifier can call it there instead.

## Local runs

Put the variables in `scripts/agents/.env.local` or the repository root's
`.env.local`; both are gitignored. `GITHUB_TOKEN` is also required.
