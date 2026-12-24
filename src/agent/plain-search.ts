import type { Db } from "@/db/client";
import { dishes } from "@/db/schema";
import { normaliseAllergens, unverifiableAllergens } from "@/domain/rules";
import { CUISINES } from "@/domain/types";
import { searchWords, type SearchFilters } from "@/server/catalog";


/**
 * Where the things to avoid start: after "without" or "no", but anywhere if the
 * word is "allergy" or "free", since people say both "peanut allergy" and
 * "allergic to peanuts". May avoid too much, which is the safe way to be wrong.
 */
function avoidedPart(text: string): string {
  if (/\b(allerg(y|ies)|free)\b/.test(text)) return text;
  const start = text.search(/\b(allergic|intolerant|without|avoid|no(?! spice)|not(?! (too |so |very )?spicy)|don['’]?t|can['’]?t|cannot|never)\b/);
  return start === -1 ? "" : text.slice(start);
}

/**
 * Turns a simple request into search filters without a model. Used only when no
 * model can answer, so running out of quota never leaves someone with nothing.
 * Returns undefined when there is nothing to search on.
 */
export async function plainFilters(db: Db, request: string): Promise<SearchFilters | undefined> {
  const text = request.toLowerCase();
  const filters: SearchFilters = {};

  const price = /(?:under|below|less than|within|max|up ?to)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})(?!\d|\s*min)/.exec(text);
  if (price) filters.max_price = Number(price[1]);
  const minutes = /(\d{1,3})\s*min/.exec(text);
  if (minutes) filters.max_eta_minutes = Number(minutes[1]);
  if (/\b(mild|(not|less) (too )?spicy|no spice)\b/.test(text)) filters.max_spice = 1;
  else if (/\bspicy\b/.test(text)) filters.min_spice = 3;
  if (/\b(pure )?veg(etarian)?\b/.test(text) && !/\bnon[ -]?veg/.test(text)) filters.veg_only = true;
  const cuisine = CUISINES.find((c) => text.includes(c.toLowerCase().replace(/s$/, "")));
  if (cuisine) filters.cuisine = cuisine;

  const words = searchWords(text);
  const named = normaliseAllergens(searchWords(avoidedPart(text)));
  const ordinaryWords = new Set(unverifiableAllergens(named));
  const avoid = named.filter((a) => !ordinaryWords.has(a));
  if (avoid.length > 0) filters.avoid_allergens = avoid;

  const names = await db.selectDistinct({ name: dishes.name }).from(dishes);
  const known = new Set(names.flatMap(({ name }) => searchWords(name.replace(/\(.*/, ""))));
  const query = words.filter((w) => (known.has(w) || w === "jain") && w !== "veg" && !isAvoided(w, avoid) && !cuisine?.toLowerCase().includes(w));
  if (query.length > 0) filters.query = query.join(" ");

  return Object.keys(filters).length > 0 ? filters : undefined;
}

const isAvoided = (word: string, avoid: string[]) => normaliseAllergens([word]).some((a) => avoid.includes(a));
