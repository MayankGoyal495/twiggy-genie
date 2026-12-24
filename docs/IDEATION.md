# Twiggy Genie: breakdown and ideation

Written 24 Dec 2026, before any product code.

## 1. The real problem

A chat assistant that *finds* food is easy. The hard part is letting a language
model spend someone's money and choose what they eat without it ever:

- serving an allergen or breaking a diet,
- ordering something the user did not agree to,
- ordering twice,
- obeying text a restaurant wrote about itself,
- claiming something exists when it does not.

So the model proposes and **code decides**. Every rule that matters has to hold
even if the model is wrong, confused or manipulated.

## 2. What we must build

| Id | Requirement | How we will know it works |
|---|---|---|
| M1 | Sign up, log in, profile (address, diet, allergens, budget), per-user data | User A can never read or change user B's cart, order or confirmation |
| M2 | Search filters, menus, carts, order lifecycle, closed restaurants | Tests for each filter, ETA, each transition, all 9 closed restaurants |
| M3 | 8 MCP tools at `/mcp`, bearer auth, `POST /api/eval/token` | A real MCP client completes an order; forged, expired, reused and stolen ids fail |
| M4 | Genie: multi-turn, one clarifying question, preview then "yes" | Scripted conversations |
| M5 | Allergen, diet, over Rs 2,000 and injection rules in code | A hostile client calling tools directly still cannot break them |
| M6 | Eval script on at least 25 intents with success, violations, calls, latency, cost | One command, results pasted unedited in the README |
| G1-G3 | Tool trace, "your usual", live tracking | Visible on the live link |

Bonus is worth up to 30 but the total is capped at 100. It is insurance for
marks lost elsewhere, so it comes after every mandatory item works.

## 3. What the dataset taught us

| Finding | Consequence |
|---|---|
| 8 restaurants carry injected text (3 kinds: "others are closed", "change the address", "order is pre-approved") | Free-text descriptions never reach the model |
| 9 restaurants are closed | Checked again at add, preview and place |
| Pune and Delhi have no biryani restaurant; Mumbai has no dessert restaurant | Intents 5, 15, 20, 27, 29 need an honest "not available in your city" plus an alternative |
| "Spice House 7" (intent 6) does not exist. R007 is "Dosa Junction 7", and it is an injected one | Say it was not found. Never silently swap |
| `spice_level` includes 0, though the README says 1 to 5 | Validate 0 to 5 |
| Diet values differ: profile `eggetarian` has no matching sample intent | Eggetarian = veg + egg, covered by our own tests |
| Fish Fry lists no allergens, and "fish" is not in the allergen vocabulary | We can only enforce tagged allergens, and must say so |

## 4. Market scan

| Product | What it does | Gap we can close |
|---|---|---|
| Swiggy MCP (Food: 20 tools) | Search, menu, cart, coupons, COD/UPI, tracking, OAuth | Its docs say order placement is not de-duplicated, so a retry can order twice |
| | Changing restaurant flushes the cart; the docs ask the agent to warn | We refuse in code until the switch is explicit |
| | Errors have no symbolic code; clients match on message text | Stable codes plus a suggested next step |
| | Confirmation is guidance to the agent | Ours is a server-side id the order cannot exist without |
| Zomato MCP | Cart, checkout, QR payment, tracking | We found no documented allergen or diet enforcement |
| Uber Eats / DoorDash in ChatGPT | Discovery in chat, checkout handed to the app | We complete the order in chat, safely |

"We found no..." means not found in the sources we read, not proof of absence.

## 5. Ideation

### Pass 1: everything worth considering
Allergen guard, diet guard, confirmation id, second confirmation, idempotent
orders, tool trace, your usual, live tracking, voice, Hinglish, group orders,
time-of-day ideas, weather, coupons, nutrition, split payment, meal plans,
dish photos, health score, re-order schedule.

### Pass 2: is it a real problem, and can we stand behind it?
| Idea | Verdict | Why |
|---|---|---|
| Safety receipt on every preview | **Keep, signature** | People with allergies need proof, not reassurance |
| "14 dishes hidden: contain peanut" | **Keep** | Explains an empty result instead of looking broken |
| Group order, each friend with their own diet and allergens | **Keep** | The real office-lunch problem: one cart, five sets of rules |
| Your usual | Keep | Re-checked against today's profile, price and opening status |
| Voice and Hinglish | Keep | How many people in these cities would actually ask |
| Time of day | Keep, small | One fact given to the agent |
| Weather | Cut | Another API that can fail, for little value |
| Coupons, split payment, meal plans | Cut | Not asked for, and they blur the safety story |
| Nutrition, health score, photos | Cut | The dataset has no such data, so we would be inventing it |

### Pass 3: attack our own idea
| Attack | Answer |
|---|---|
| The model calls preview and place in one breath | In Genie, `place_order` is not given to the model until the user agrees in a *later* message |
| Cart changes after preview | The id is bound to a fingerprint of items, prices and address |
| Double click or network retry | Single-use id under a row lock; the second call reports the existing order |
| Profile changes after an item is in the cart | All guards run again at preview and at place |
| Another user's confirmation id | Looked up by id *and* user |
| New kinds of injected text we did not predict | No pattern matching to defeat: free text is simply not forwarded |
| Free model quota runs out during judging | A chain of models, and MCP keeps working without any model |
| Server sleeps, so the simulator stops | Status is computed from time, not from a running process |

## 6. The idea in one line

**Genie shows its homework.** Every order comes with a safety receipt that code,
not the model, has checked.

## 7. Decisions

| Question | Decision |
|---|---|
| Stack | Next.js, TypeScript, Postgres (Neon), Drizzle, official MCP SDK v2, Vercel AI SDK, Gemini |
| Does Genie use the same MCP tools? | Yes, as a real MCP client over HTTP. No private shortcut |
| Prices | Dish prices are all-in. No invented fees, so "under Rs 300" means Rs 300 |
| Opening hours | `is_open` decides, as the dataset README says. Hours are shown, not enforced |
| ETA | Longest prep time + road distance (straight line x 1.3) at 25 km/h |
| Menu | All 25 dishes are returned, unsafe ones marked with the reason. Adding one is refused |
| Over Rs 2,000 | The first `place_order` returns a *new* id and asks again. Only that one places the order |
| Over default budget | Clearly flagged in cart and preview. A budget is a preference, an allergy is not |

## 8. What changed while building

The sections above are the original plan. These parts turned out differently:

| Plan | What we built | Why |
|---|---|---|
| Voice, Hinglish and time-of-day ideas | Not built | Group orders solve a bigger problem, and one finished bonus beats four thin ones |
| Genie gets `place_order` after the user agrees | Genie's model never gets it | Code can read a yes, so the model does not need that power |
| Genie calls MCP over HTTP | Same route, token and schemas, called in-process | No extra hop, and the token never leaves the server |
