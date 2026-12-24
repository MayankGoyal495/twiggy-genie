"use client";

import { useState } from "react";
import type { PastOrder } from "@/server/orders";
import type { Picks } from "@/server/catalog";
import type { PublicUser } from "@/server/http";
import { plural, rupees } from "./api";
import { DishCard } from "./Dish";
import { leftOut } from "./Trace";

interface HomeProps {
  user: PublicUser;
  picks: Picks;
  pastOrders: PastOrder[];
  disabled: boolean;
  quantityOf: (dishId: string) => number;
  onAdd: (dishId: string) => void;
  onOrderAgain: (order: PastOrder) => void;
  onAsk: (text: string) => void;
}

const SHOWN = 3;

/** Before the first message: real dishes, already checked, so ordering can start with one tap. */
export function Home({ user, picks, pastOrders, disabled, quantityOf, onAdd, onOrderAgain, onAsk }: HomeProps) {
  const [start, setStart] = useState(0);
  const count = picks.dishes.length;
  const shown = Array.from({ length: Math.min(SHOWN, count) }, (_, i) => picks.dishes[(start + i) % count]!);
  const vegetarian = user.diet === "veg" || user.diet === "jain";
  const ideas = [
    pastOrders.length > 0 && "My usual, please", "Something spicy under ₹300, within 40 minutes",
    vegetarian ? "A light dinner without dairy" : "Chicken for two", "A dessert under ₹200",
  ].filter((idea) => idea !== false);
  const reasons = leftOut(picks.hidden);

  return (
    <div className="home">
      <header>
        <h1>What are you hungry for{user.is_guest ? "" : `, ${user.name.split(" ")[0]}`}?</h1>
        <p><b>{plural(picks.total_dishes, "dish", "dishes")}</b> in {user.city} {picks.total_dishes === 1 ? "fits" : "fit"} you right now.{reasons && ` Left out: ${reasons}.`}</p>
      </header>

      <section aria-label="Ideas to ask for">
        <div className="ideas">{ideas.map((idea) => <button key={idea} disabled={disabled} onClick={() => onAsk(idea)}>{idea}</button>)}</div>
      </section>

      {count > 0 && (
        <section>
          <div className="section-head">
            <h2>Already checked for you</h2>
            {count > SHOWN && <button className="quiet" onClick={() => setStart((start + SHOWN) % count)}>Show others</button>}
          </div>
          <ul className="cards">
            {shown.map((dish) => <DishCard key={dish.dish_id} dish={dish} inCart={quantityOf(dish.dish_id)} disabled={disabled} onAdd={() => onAdd(dish.dish_id)} />)}
          </ul>
        </section>
      )}
      {count === 0 && <p>Nothing fits under {rupees(user.budget)}. Try a higher usual budget in your profile.</p>}

      {pastOrders.length > 0 && (
        <section>
          <h2>Order again</h2>
          <ul className="past">
            {pastOrders.map((order) => {
              const mine = order.items.filter((item) => item.for === "you");
              return mine.length > 0 && (
                <li key={order.order_id}>
                  <div><b>{mine.map((item) => `${item.quantity} × ${item.name}`).join(", ")}</b><small>{order.restaurant}</small></div>
                  <button disabled={disabled} onClick={() => onOrderAgain(order)}>Order again</button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
