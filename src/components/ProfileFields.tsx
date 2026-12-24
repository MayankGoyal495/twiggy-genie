"use client";

import { useState } from "react";
import { CITIES } from "@/domain/geo";
import { TAGGED_ALLERGENS, type Diet } from "@/domain/types";
import { words } from "./api";

export interface Eating { diet: Diet; allergens: string[] }
export interface ProfileValues extends Eating { city: string; budget: number; address: string }

export const DIET_LABELS: Record<Diet, string> = { veg: "Vegetarian", jain: "Jain", eggetarian: "Veg + egg", nonveg: "Everything" };

export function EatingFields({ value, onChange }: { value: Eating; onChange: (value: Eating) => void }) {
  const [other, setOther] = useState("");
  const custom = value.allergens.filter((a) => !(TAGGED_ALLERGENS as readonly string[]).includes(a));
  const toggle = (allergen: string) =>
    onChange({ ...value, allergens: value.allergens.includes(allergen) ? value.allergens.filter((a) => a !== allergen) : [...value.allergens, allergen] });
  const addOther = () => {
    const allergen = other.trim().toLowerCase();
    if (allergen && !value.allergens.includes(allergen)) onChange({ ...value, allergens: [...value.allergens, allergen] });
    setOther("");
  };

  return (
    <>
      <fieldset>
        <legend>I eat</legend>
        <div className="choices">
          {(Object.keys(DIET_LABELS) as Diet[]).map((diet) => (
            <label key={diet} className="choice">
              <input type="radio" name="diet" checked={value.diet === diet} onChange={() => onChange({ ...value, diet })} />
              <span>{DIET_LABELS[diet]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>I can’t have</legend>
        <div className="choices">
          {[...TAGGED_ALLERGENS, ...custom].map((allergen) => (
            <label key={allergen} className="choice choice-no">
              <input type="checkbox" checked={value.allergens.includes(allergen)} onChange={() => toggle(allergen)} />
              <span>{words(allergen)}</span>
            </label>
          ))}
        </div>
        <div className="row">
          <input aria-label="Another allergy" placeholder="Something else, like sesame" maxLength={40} value={other}
            onChange={(e) => setOther(e.target.value)} onBlur={addOther} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addOther(); } }} />
        </div>
        {custom.length > 0 && <p className="note">Menus don’t list {custom.map(words).join(", ")}, so we can only check dish names. Ask the restaurant to be sure.</p>}
      </fieldset>
    </>
  );
}

export function DeliveryFields({ value, onChange, detailed = false }: { value: ProfileValues; onChange: (value: ProfileValues) => void; detailed?: boolean }) {
  return (
    <div className="columns">
      <label className="field">City
        <select value={value.city} onChange={(e) => onChange({ ...value, city: e.target.value, address: "" })}>
          {Object.keys(CITIES).map((city) => <option key={city}>{city}</option>)}
        </select>
      </label>
      <label className="field">Usual budget (₹)
        <input type="number" inputMode="numeric" min={50} max={100000} required value={value.budget || ""} onChange={(e) => onChange({ ...value, budget: Number(e.target.value) })} />
      </label>
      {detailed && (
        <label className="field wide">Delivery address
          <input value={value.address} maxLength={200} autoComplete="street-address" placeholder={`City centre, ${value.city}`} onChange={(e) => onChange({ ...value, address: e.target.value })} />
          <small>Arrival times are measured from the centre of {value.city}.</small>
        </label>
      )}
    </div>
  );
}
