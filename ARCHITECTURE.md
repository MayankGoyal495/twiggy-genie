# Architecture

One rule shapes everything: **the model proposes, code decides.** A model may choose a dish. It cannot make that dish safe, agree on the user's behalf, or place an order.

```mermaid
flowchart LR
  Web["Web app"] -->|text| Genie["Genie agent<br/>src/agent"]
  Web -->|"buttons, live status"| REST["REST API<br/>src/app/api"]
  Genie <-->|prompt, tool calls| Gemini
  Genie -->|"MCP client, bearer token"| MCP["MCP server<br/>/mcp"]
  Claude["Claude, Cursor, other clients"] -->|"HTTP, bearer token"| MCP
  MCP --> Shop["Commerce rules<br/>src/server, src/domain"]
  REST --> Shop
  Shop --> DB[("Postgres")]
```

| Folder | Job |
|---|---|
| `src/domain` | Pure rules: diet, allergens, distance, order timeline. No database |
| `src/server` | Commerce operations in transactions: search, cart, preview, place, group |
| `src/mcp` | The 8 tools and their typed schemas. A thin layer over `src/server` |
| `src/agent` | Genie: prompt, MCP connection, reading a yes, model fallback, search without a model |
| `src/app` | Pages, REST routes and `/mcp` |
| `src/components` | Home, chat, dish cards, ticket and friend menu |
| `evals`, `tests` | Intent evals, guardrail attacks, automated tests |

## Data model

```mermaid
erDiagram
  users ||--o{ credentials : "sessions and MCP tokens"
  users ||--o| carts : has
  users ||--o{ confirmations : "was shown"
  users ||--o{ orders : places
  users ||--o| chats : has
  users ||--o| groups : hosts
  restaurants ||--o{ dishes : sells
  carts ||--o{ cart_items : holds
  dishes ||--o{ cart_items : "added as"
  confirmations ||--o| orders : "allows one"
  orders ||--o{ order_events : "status history"
  groups ||--o{ group_members : "friends who joined"
```

- **One cart per user.** The user id is the cart's primary key. Each item records who will eat it: the owner or a friend.
- **An order keeps a copy** of its dish names, prices and kitchen notes, so later menu changes do not rewrite it.
- **Tokens are stored only as hashes,** and passwords as salted scrypt hashes.

## Why the confirmation id lives in code

A prompt that says "always ask first" is a request, and a confused or manipulated model can skip it. So an order cannot exist without a row in `confirmations`, and only `preview_order` creates one. `place_order` runs in one transaction and checks that the id:

1. belongs to this user,
2. is not used and is under 10 minutes old,
3. matches a fingerprint of the exact items, eaters, quantities, prices, arrival time and address the user saw.

It also runs every safety rule again, because a profile or restaurant can change after the preview. The cart row is locked first, so five simultaneous calls make one order. A repeated id returns `CONFIRMATION_USED` with the existing order's id, so a retry is harmless. A unique index on `orders.confirmation_id` backs this up in the database.

Above ₹2,000, the first valid call orders nothing. It returns a second id, and only that one places the order.

**What this does not prove:** an outside MCP client could preview and place without asking its user. The server cannot see that conversation. It can guarantee that the order is safe, unchanged and never duplicated, and it tells the client to ask.

## How Genie decides to ask or act

- **Act** when the request gives anything to search on: a dish, cuisine, taste, price, time or "my usual".
- **Ask one short question** when nothing narrows it down ("something nice"), or when it refers to something that does not exist ("make it two" with an empty cart).
- **Never ask twice in a row.** Code checks whether the last message was a question and, if so, tells the model to use the answer and act.

That is judgement, so it lives in the prompt and is measured by the evals. Consent is not judgement, so it lives in code:

- The model is never given `place_order`.
- After a preview, code writes the closing question. A yes counts only when it answers that question. If the model last asked "want a drink too?", a yes does not buy lunch.
- `isClearYes` accepts a message only if every word is on a short list. "Yes but make it two" goes back to the model.

## Guardrails

| Risk | Enforced by |
|---|---|
| Allergen or diet conflict | Checked on add, preview and place, for the person eating the dish |
| Over the limit the user stated | `max_total` is saved on the cart and enforced. The usual budget is only flagged, because it is a preference |
| Closed or out-of-city restaurant | Refused on add, preview and place |
| Injected text in descriptions | Descriptions never leave the database, so there is no pattern to outsmart |
| Injected text in friends' names or allergies | Letters only, 20 characters at most |
| Allergy mentioned in chat, then forgotten | Saved on the cart. It applies to every later search, menu and add until the order is placed |
| Menu data that is wrong or incomplete | Each dish on the order carries an allergy note for the kitchen, written by code |
| Another user's data | Every query filters by the user behind the token. Only token hashes are stored |

## Decisions and trade-offs

- **Genie uses the public MCP tools.** The app and outside clients share the same schemas and checks. The request goes to the route in-process, which saves a network hop and never sends a token to a host name taken from a request.
- **The order simulator has no background worker.** Status is calculated from the time since the order was placed, so it stays correct when a serverless host sleeps. The browser receives changes through server-sent events, and the server checks every 2 seconds while the page is open.
- **Past chat turns go to the model as text, and the cart is re-read every turn.** An old tool result can never pass for the current cart.
- **Models are tried in order.** When one is rate limited, down or silent for 8 seconds, it rests for a minute and the next one answers. If none answers, `plain-search.ts` turns simple requests into the same search filters. Cards, the menu and the ticket need no model at all, so an order can always be finished.
- **Local development uses embedded Postgres,** so tests run the real SQL with no setup. It runs one query at a time, so the double-order test was also run against the hosted Postgres, where it passes.

## What broke while building it

| Problem | Fix |
|---|---|
| A yes to any question after a preview would have placed the order | Code now writes the closing question, and only that question can be answered with a yes |
| Starting over while a friend added a dish could leave a dish with no owner | Both now take the same cart lock |
| The page crashed on load when a group order was open | It read `window` during server rendering |
| "Under ₹300" carried over to the next order after emptying the cart | The limit is cleared with the cart. Allergies mentioned in chat are kept on purpose |
| A failed reply vanished on reload | Failures are saved as normal messages, and evals still count them as errors |
| "No soy" was forgotten when a dish was added from a card | Cards carry the allergy, and the cart applies it to later searches and menus |
| "peanut, milk" typed as one allergy blocked neither | Entries are split before they are matched |
| An empty `GENIE_MODELS` setting broke chat | Empty now means the default models |
| Two processes opening the local database file damaged it | Local data now lives in memory |
| A Gemini model accepted requests but never answered, so some replies took over 70 seconds | The fallback only reacted to errors. It now also moves on when a model has not started within 8 seconds |
| Genie refused a dish correctly, then suggested one it had never looked up | It must search before it replies, even when an allergy already rules the dish out |
| Genie said Pune had no Chinese food. It does, but every dish contains soy | An empty search now returns the reason in words, written by code |
| Genie offered North Indian food in Hyderabad, which has none | The city's real cuisines, read from the database, are in every prompt |
| After a typed "yes", the ticket said "No order yet" | The order was placed before the page saw it streaming. The finished message now updates the ticket too |
| Evals priced every backup reply as the main model | Google does not say which model answered, so the fallback now labels each reply |
| Genie turned the usual budget into a hard limit | The prompt says it is not one, and the evals now fail any made-up limit |
| The production build opened the database to prerender the home page | The page is now marked as dynamic |
