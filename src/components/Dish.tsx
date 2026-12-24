import type { SearchResult } from "@/mcp/server";
import { rupees, words } from "./api";

export type DishInfo = Omit<SearchResult["restaurants"][number]["matching_dishes"][number], "times_ordered_before">;

const MARKS = { veg: "Vegetarian", egg: "Contains egg", nonveg: "Non-vegetarian" };

/** The mark printed on food packs in India: a green dot for veg, a brown triangle for non-veg. */
export function VegMark({ type }: { type: DishInfo["veg_type"] }) {
  return (
    <svg className={`mark mark-${type}`} viewBox="0 0 16 16" role="img" aria-label={MARKS[type]}>
      <rect x="1" y="1" width="14" height="14" rx="2" fill="none" stroke="currentColor" strokeWidth="1.6" />
      {type === "nonveg" ? <path d="M8 4.2 12.2 11.6H3.8Z" fill="currentColor" /> : <circle cx="8" cy="8" r="3.6" fill="currentColor" />}
    </svg>
  );
}

export function Spice({ level }: { level: number }) {
  return (
    <span className="spice" role="img" aria-label={`Spice ${level} of 5`} title={`Spice ${level} of 5`}>
      {[1, 2, 3, 4, 5].map((n) => <i key={n} className={n <= level ? "hot" : ""} />)}
    </span>
  );
}

export const allergenLine = (allergens: readonly string[]) => (allergens.length > 0 ? `Has ${allergens.map(words).join(", ")}` : "No allergens listed");

export function Stepper({ name, quantity, disabled, onChange }: { name: string; quantity: number; disabled: boolean; onChange: (quantity: number) => void }) {
  return (
    <div className="stepper">
      <button type="button" aria-label={`One less ${name}`} disabled={disabled} onClick={() => onChange(quantity - 1)}>−</button>
      <span aria-live="polite">{quantity}</span>
      <button type="button" aria-label={`One more ${name}`} disabled={disabled} onClick={() => onChange(quantity + 1)}>+</button>
    </div>
  );
}

interface CardProps { dish: DishInfo & { restaurant: string }; inCart: number; disabled: boolean; onAdd: () => void }

/** One dish, everything needed to decide, one button. */
export function DishCard({ dish, inCart, disabled, onAdd }: CardProps) {
  return (
    <li className="card">
      <p className="card-name"><VegMark type={dish.veg_type} />{dish.name}</p>
      <p className="card-place">{dish.restaurant}</p>
      <p className="card-facts"><span>{dish.eta_minutes} min</span><span>★ {dish.rating}</span><Spice level={dish.spice_level} /></p>
      <p className="card-allergens">{allergenLine(dish.allergens)}</p>
      <div className="card-end">
        <b>{rupees(dish.price)}</b>
        <button type="button" className={inCart ? "added" : ""} disabled={disabled} aria-label={`Add ${dish.name} from ${dish.restaurant}`} onClick={onAdd}>{inCart ? `Added ${inCart}` : "Add"}</button>
      </div>
    </li>
  );
}
