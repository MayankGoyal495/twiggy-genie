# Twiggy Genie

Order food by asking, in the web app or from any MCP client. Every dish is checked against your diet and allergies by code, and nothing is ordered until you say yes.

- **Live app:** https://twiggy-genie-virid-beta.vercel.app
- **MCP endpoint:** `https://twiggy-genie-virid-beta.vercel.app/mcp`
- **How it works and why:** [ARCHITECTURE.md](ARCHITECTURE.md)
- **Problem breakdown and ideas we cut:** [docs/IDEATION.md](docs/IDEATION.md)

## Test logins

| Way in | Details |
|---|---|
| Demo account | `demo@twiggy.test` / `twiggy-demo-2026`. Vegetarian, no peanut, Bengaluru. Shared, so its cart and chat may change |
| Guest | Choose a diet and tap **Start ordering**. Nothing to sign up for, and nobody else shares it |
| MCP | Get a token as shown below |

## Get a test token

```bash
curl -X POST https://twiggy-genie-virid-beta.vercel.app/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

This creates a fresh user and returns `{"token":"..."}`, valid for 7 days. Send it to `/mcp` as `Authorization: Bearer <token>`.

- `diet`: `veg`, `jain`, `eggetarian` or `nonveg`
- `allergens`: any of `dairy`, `gluten`, `soy`, `peanut`, `tree_nut`, `egg`, `shellfish`
- `city`: Bengaluru, Hyderabad, Pune, Mumbai, Delhi or Chennai

## Connect an MCP client

People using the app can create their own token under **Use in Claude**.

**Claude Code**

```bash
claude mcp add --transport http twiggy https://twiggy-genie-virid-beta.vercel.app/mcp --header "Authorization: Bearer <token>"
```

**Claude Desktop** (through `mcp-remote`)

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://twiggy-genie-virid-beta.vercel.app/mcp", "--header", "Authorization:${TWIGGY_AUTH}"],
      "env": { "TWIGGY_AUTH": "Bearer <token>" }
    }
  }
}
```

**MCP Inspector**

```bash
npx @modelcontextprotocol/inspector --cli https://twiggy-genie-virid-beta.vercel.app/mcp --transport http --header "Authorization: Bearer <token>" --method tools/list
```

Tested with the current and the 2025-era official MCP SDK clients and with MCP Inspector. The Claude Code and Claude Desktop settings above have not been tested yet.

| Tool | What it does |
|---|---|
| `search_restaurants` | Finds dishes that fit the user, and counts what was left out and why |
| `get_menu` | A full menu, with unsafe dishes marked |
| `add_to_cart` | Adds, sets a quantity, removes or swaps. Refuses unsafe dishes |
| `view_cart` | The cart with its safety checks |
| `preview_order` | Checks everything and returns a confirmation id, valid for 10 minutes |
| `place_order` | Needs that id. Above ₹2,000 it returns a new id and asks again |
| `track_order` | Live status |
| `cancel_order` | Works until the kitchen starts cooking |

## Run it locally

Needs Node 22 or newer. There is no database to install: without `DATABASE_URL`, the app uses an in-memory Postgres that resets when you restart it.

```bash
npm install
cp .env.example .env.local   # add your Gemini key; everything except chat works without it
npm run dev
```

| Command | What it checks |
|---|---|
| `npm test` | Rules, commerce, consent, agent, group orders, plain search and chat display |
| `TWIGGY_URL=http://localhost:3000 npm test` | The same, plus real MCP clients against a running server |
| `npm run eval:guardrails -- http://localhost:3000` | 18 attacks on the MCP server: allergens, diet, budget, injection, forged ids, double orders |
| `npm run eval` | The 40 sample intents with the real model |

To deploy on Vercel, set `DATABASE_URL` and `GOOGLE_GENERATIVE_AI_API_KEY`. The build creates the tables and loads the dataset.

## Eval results

`npm run eval` runs each sample intent through the real agent and grades what actually happened in the cart and orders. No model grades another model.

<!-- eval:start -->
Full run on 25 Dec 2026 at commit `cafdda4`, on Gemini's free tier, two intents at a time:

| Metric | Result |
|---|---|
| Intents run | 40 of 40 (0 stopped by errors) |
| Task success | 39 of 40 (98%) |
| Constraint violations | 0 |
| Orders completed | 9 |
| Average tool calls per intent | 1.8 |
| Time to a full reply | 2.8 s median, 5.3 s at the 95th percentile |
| Model calls | 57 gemini-3.5-flash-lite, 41 gemini-3.1-flash-lite |
| Average cost per intent | $0.00239 at paid prices |

**The one failure:** for "order from Spice House 7", Genie said it could not find the place, then put a dish from Spice Kitchen 79 on the ticket instead of asking first. Nothing was ordered without a yes. It got this right in the four earlier runs. We left it in rather than rerun until it passed.

**What the evals changed.** The first run is graded here by the same final rules:

| | First run | Final run |
|---|---|---|
| Task success | 35 of 40 | 39 of 40 |
| 95th percentile time to a full reply | 74.3 s | 5.3 s |
| Constraint violations | 0 | 0 |

- Genie suggested replacements it had never looked up. It now has to search before it answers.
- It offered cuisines the city does not have. Code now gives it the city's real list on every turn.
- It turned the usual budget into a hard limit. The evals now fail any limit the user did not state.
- A model that accepted requests but never answered held replies up for over a minute. Silent models are now skipped after 8 seconds.

**What this does not show.** Results vary a little from run to run, because the model does. Two sample intents cannot reach the rule they are about: Pune has no paneer biryani, so intent 5 never gets to ₹2,000, and "Spice House 7" is not in the dataset, so intent 6 meets no injected text. The guardrail suite and unit tests cover both rules.
<!-- eval:end -->

Guardrail suite, against the live app and its hosted Postgres on 27 Dec 2026: **18 of 18 attacks refused**.

## Feature status

| Feature | Status |
|---|---|
| Sign-up, login, guest, and profile with diet, allergies, city and budget | Done |
| Commerce API: search, menu, cart, preview, order, tracking, cancel | Done |
| MCP server with the 8 required tools and a token for each user | Done |
| Genie: finds food, asks or acts, edits the order, never orders without a yes | Done |
| Guardrails in code: allergens, diet, second question above ₹2,000, injected text | Done |
| Evals on all 40 intents | Done |
| Streaming replies with visible tool calls, "my usual", live tracking in chat | Done |
| Bonus: group orders, with each dish checked for the person eating it | Done |
| Voice, and suggestions by time of day | Not built |

## Known limits

- Allergy checks are only as good as the menu data. Fish Fry has no allergen tags in the dataset, for example. If a user's allergen is not one the menus track, we say so instead of showing a green check.
- MCP access uses bearer tokens, not OAuth. Clients that only support OAuth sign-in cannot connect.
- Arrival times are measured from the city centre, because the app does not look up street addresses.
- Orders, payments and delivery are simulated. An order is delivered in about 2.5 minutes.
- Conversation depends on Gemini's quota. The free tier allows 15 requests a minute on each of the two main models, and a reply takes about two or three. If it runs out, chat becomes a plain search, and the cards, menus, ticket and MCP server keep working.
- The kitchen note is saved with the order. The restaurants are simulated, so nobody reads it yet.

## AI usage log

Claude Code wrote most of the code, tests and docs, working from the author's decisions. Gemini runs the assistant inside the product.

| Stage | What AI did | Checked or decided by |
|---|---|---|
| Understanding | Broke down the brief, profiled the dataset, researched the market | The author chose the model provider, hosting, visual style and the bonus feature |
| Building | Wrote the backend, MCP server, agent and web app | Type checks, automated tests, and real MCP clients |
| Safety | Wrote the guardrails and the attacks against them | 18 attacks run over HTTP |
| Evals | Wrote the grader, read the transcripts and fixed failures | Grading is plain code. Reading transcripts also exposed grader mistakes, such as missing a cuisine the city does not have |
| Real use | Tried the live chat in a browser | This found bugs the tests had missed. See "What broke" in [ARCHITECTURE.md](ARCHITECTURE.md) |

**Where AI is kept out:** whether a dish is safe, whether the user said yes, whether an order is placed, and whether an eval passed. Each is plain code with tests.
