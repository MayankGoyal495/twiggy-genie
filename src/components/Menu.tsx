"use client";

import { useEffect, useState } from "react";
import { api, messageOf, plural, rupees } from "./api";
import { Dialog } from "./Dialogs";
import { allergenLine, Spice, Stepper, VegMark, type DishInfo } from "./Dish";

type MenuDish = DishInfo & { safe_for_you: boolean; blocked_because: string[] };
interface MenuListProps { dishes: MenuDish[]; quantityOf: (dishId: string) => number; disabled: boolean; onChange: (dishId: string, quantity: number) => void }

/** A menu for one person: what they can eat, then what was left out and why. */
export function MenuList({ dishes, quantityOf, disabled, onChange }: MenuListProps) {
  const safe = dishes.filter((d) => d.safe_for_you);
  const blocked = dishes.filter((d) => !d.safe_for_you);
  return (
    <ul className="menu">
      {safe.map((d) => {
        const quantity = quantityOf(d.dish_id);
        return (
          <li key={d.dish_id}>
            <div>
              <b><VegMark type={d.veg_type} />{d.name}</b>
              <small>{rupees(d.price)} <Spice level={d.spice_level} /> {allergenLine(d.allergens)}</small>
            </div>
            {quantity > 0
              ? <Stepper name={d.name} quantity={quantity} disabled={disabled} onChange={(n) => onChange(d.dish_id, n)} />
              : <button type="button" disabled={disabled} aria-label={`Add ${d.name}`} onClick={() => onChange(d.dish_id, 1)}>Add</button>}
          </li>
        );
      })}
      {safe.length === 0 && <li>Nothing here fits your diet and allergies.</li>}
      {blocked.length > 0 && (
        <li className="blocked">
          <details>
            <summary>{plural(blocked.length, "dish", "dishes")} left out for you</summary>
            <ul>{blocked.map((d) => <li key={d.dish_id}>{d.name}: {d.blocked_because.join(", ")}</li>)}</ul>
          </details>
        </li>
      )}
    </ul>
  );
}

export function MenuDialog({ restaurant, onClose, ...list }: { restaurant: { restaurant_id: string; name: string }; onClose: () => void } & Omit<MenuListProps, "dishes">) {
  const [dishes, setDishes] = useState<MenuDish[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    api<{ dishes: MenuDish[] }>(`/api/restaurants/${restaurant.restaurant_id}/menu`).then((menu) => setDishes(menu.dishes), (e) => setError(messageOf(e)));
  }, [restaurant.restaurant_id]);
  return (
    <Dialog title={restaurant.name} onClose={onClose}>
      {error && <p className="error" role="alert">{error}</p>}
      {dishes ? <MenuList dishes={dishes} {...list} /> : !error && <p className="note" role="status">Loading the menu…</p>}
    </Dialog>
  );
}
