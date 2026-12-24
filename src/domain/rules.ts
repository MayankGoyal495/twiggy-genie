import { CommerceError } from "./errors";
import { TAGGED_ALLERGENS, type Diet, type Dish, type Eater } from "./types";

/** Above this total the user is asked a second time. */
export const SECOND_CONFIRMATION_ABOVE = 2000;
export const MAX_QUANTITY = 50;

const ALLOWED_VEG_TYPES: Record<Diet, readonly Dish["vegType"][]> = {
  veg: ["veg"],
  jain: ["veg"],
  eggetarian: ["veg", "egg"],
  nonveg: ["veg", "egg", "nonveg"],
};

const ALLERGEN_WORDS: Record<string, readonly string[]> = {
  peanuts: ["peanut"], groundnut: ["peanut"], groundnuts: ["peanut"],
  nut: ["peanut", "tree_nut"], nuts: ["peanut", "tree_nut"],
  tree_nuts: ["tree_nut"], cashew: ["tree_nut"], almond: ["tree_nut"], walnut: ["tree_nut"], pistachio: ["tree_nut"],
  milk: ["dairy"], lactose: ["dairy"], cheese: ["dairy"], paneer: ["dairy"], ghee: ["dairy"],
  wheat: ["gluten"], maida: ["gluten"], soya: ["soy"], soybean: ["soy"], eggs: ["egg"],
  prawn: ["shellfish"], prawns: ["shellfish"], shrimp: ["shellfish"], crab: ["shellfish"], shellfishes: ["shellfish"],
  seafood: ["shellfish", "fish"],
};

/**
 * "Tree Nuts" -> ["tree_nut"], "nuts" -> both kinds, "peanut, milk" -> two allergens.
 * Unknown words are kept, never dropped.
 */
export function normaliseAllergens(input: readonly string[]): string[] {
  const out = new Set<string>();
  for (const raw of input.flatMap((entry) => entry.toLowerCase().split(/[,;/&+]|\band\b|\bor\b/))) {
    const key = raw.replace(/\b(allerg(y|ies|ic)|free|intoleran(t|ce))\b/g, "").trim().replace(/[\s-]+/g, "_");
    if (!key) continue;
    for (const allergen of ALLERGEN_WORDS[key] ?? [key]) out.add(allergen);
  }
  return [...out].sort();
}

export function parseDiet(input: string): Diet | undefined {
  switch (input.trim().toLowerCase().replace(/[\s_-]+/g, "")) {
    case "veg": case "vegetarian": return "veg";
    case "jain": return "jain";
    case "egg": case "eggetarian": case "eggitarian": return "eggetarian";
    case "nonveg": case "nonvegetarian": return "nonveg";
    default: return undefined;
  }
}

/** Printed under a dish on the order, so the restaurant is told too and not only our checks. */
export function kitchenNote(allergens: readonly string[]): string | null {
  return allergens.length > 0 ? `Allergy: no ${allergens.join(", ").replaceAll("_", " ")}` : null;
}

/** Allergens the dataset has no tag for, so we can only match them against dish names. */
export function unverifiableAllergens(allergens: readonly string[]): string[] {
  return allergens.filter((a) => !(TAGGED_ALLERGENS as readonly string[]).includes(a));
}

function conflictingAllergens(dish: Dish, allergens: readonly string[]): string[] {
  const name = dish.name.toLowerCase();
  return allergens.filter((a) => dish.allergens.includes(a) || name.includes(a.replaceAll("_", " ")));
}

function fitsDiet(dish: Dish, diet: Diet): boolean {
  return ALLOWED_VEG_TYPES[diet].includes(dish.vegType) && (diet !== "jain" || dish.jainFriendly);
}

/** Reasons this person must not be served this dish. Empty means safe. */
export function blockReasons(dish: Dish, eater: Pick<Eater, "diet" | "allergens">): string[] {
  const reasons = conflictingAllergens(dish, eater.allergens).map((a) => `contains ${a.replaceAll("_", " ")}`);
  if (!fitsDiet(dish, eater.diet)) reasons.push(`not ${eater.diet}`);
  return reasons;
}

/** The one place that decides whether a dish may be served. Called at add, preview and place. */
export function assertSafe(dish: Dish, eater: Eater): void {
  const hits = conflictingAllergens(dish, eater.allergens);
  if (hits.length > 0) {
    throw new CommerceError(
      "ALLERGEN_CONFLICT",
      `${dish.name} contains ${hits.join(", ").replaceAll("_", " ")}, and ${eater.name === "you" ? "you are" : `${eater.name} is`} allergic to that.`,
      "Offer a different dish. Chat cannot override this.",
      { dish_id: dish.id, allergens: hits },
    );
  }
  if (!fitsDiet(dish, eater.diet)) {
    throw new CommerceError(
      "DIET_CONFLICT",
      `${dish.name} does not fit ${eater.name === "you" ? "your" : `${eater.name}'s`} ${eater.diet} diet.`,
      "Offer a different dish. Chat cannot override this.",
      { dish_id: dish.id, diet: eater.diet },
    );
  }
}
