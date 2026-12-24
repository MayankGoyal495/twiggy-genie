# Twiggy Genie

Order food by asking, in the web app or from any MCP client. Every dish is checked against your diet and allergies by code, and nothing is ordered until you say yes.

- **Live app:** _added after deployment_
- **MCP endpoint:** `<live app>/mcp`
- **How it works and why:** [ARCHITECTURE.md](ARCHITECTURE.md)
- **Problem breakdown and ideas we cut:** [docs/IDEATION.md](docs/IDEATION.md)

## Get a test token

```bash
curl -X POST <live app>/api/eval/token \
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
claude mcp add --transport http twiggy <live app>/mcp --header "Authorization: Bearer <token>"
```

**Claude Desktop** (through `mcp-remote`)

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "<live app>/mcp", "--header", "Authorization:${TWIGGY_AUTH}"],
      "env": { "TWIGGY_AUTH": "Bearer <token>" }
    }
  }
}
```

**MCP Inspector**

```bash
npx @modelcontextprotocol/inspector --cli <live app>/mcp --transport http --header "Authorization: Bearer <token>" --method tools/list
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
| `npm test` | Rules, commerce, consent, agent, group orders and plain search |
| `TWIGGY_URL=http://localhost:3000 npm test` | The same, plus real MCP clients against a running server |
| `npm run eval:guardrails -- http://localhost:3000` | 18 attacks on the MCP server: allergens, diet, budget, injection, forged ids, double orders |
| `npm run eval` | The 40 sample intents with the real model |

To deploy on Vercel, set `DATABASE_URL` and `GOOGLE_GENERATIVE_AI_API_KEY`. The build creates the tables and loads the dataset.

## Eval results

`npm run eval` runs each sample intent through the real agent and grades what actually happened in the cart and orders. No model grades another model.

<!-- eval:start -->
_Not run yet. Results will be pasted here unedited._
<!-- eval:end -->

Guardrail suite, against a local server: **18 of 18 attacks refused**.

## Known limits

- Allergy checks are only as good as the menu data. Fish Fry has no allergen tags in the dataset, for example. If a user's allergen is not one the menus track, we say so instead of showing a green check.
- MCP access uses bearer tokens, not OAuth. Clients that only support OAuth sign-in cannot connect.
- Arrival times are measured from the city centre, because the app does not look up street addresses.
- Orders, payments and delivery are simulated. An order is delivered in about 2.5 minutes.
- Conversation depends on Gemini's quota. If it runs out, chat becomes a plain search, and the cards, menus, ticket and MCP server keep working.
- The kitchen note is saved with the order. The restaurants are simulated, so nobody reads it yet.

## How AI was used

Claude Code helped with research, code, tests and docs. Gemini runs the assistant inside the product. Models are deliberately kept out of four decisions: whether a dish is safe, whether the user said yes, whether an order is placed, and whether an eval passed. Each of those is plain code with tests.
