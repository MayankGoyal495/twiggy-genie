import { isDynamicToolUIPart, isTextUIPart, type UIMessage } from "ai";
import type { ToolOutput } from "@/agent/tools";
import type { Order, PlaceResult } from "@/mcp/server";
import { DishCard } from "./Dish";
import { Progress } from "./OrderStatus";
import { dishesToShow, textToShow } from "./results";
import { Trace } from "./Trace";

interface MessageProps { message: UIMessage; finished: boolean; order: Order | null; disabled: boolean; quantityOf: (dishId: string) => number; onAdd: (dishId: string, avoid: string[]) => void }

export function Message({ message, finished, order, disabled, quantityOf, onAdd }: MessageProps) {
  const cards = message.role === "assistant" && finished ? dishesToShow(message) : [];
  return (
    <article className={message.role === "user" ? "said" : "reply"} aria-label={message.role === "user" ? "You" : "Genie"}>
      {message.parts.map((part, i) => {
        if (isTextUIPart(part)) { const text = textToShow(message, i); return text && <p key={i}>{text}</p>; }
        if (!isDynamicToolUIPart(part)) return null;
        const output = part.toolName === "place_order" && part.state === "output-available" ? (part.output as ToolOutput) : undefined;
        const isLive = output?.ok && order !== null && (output.data as unknown as PlaceResult).order?.order_id === order.order_id;
        return <div key={part.toolCallId}><Trace part={part} />{isLive && <Progress order={order} />}</div>;
      })}
      {cards.length > 0 && (
        <ul className="cards">{cards.map((d) => <DishCard key={d.dish_id} dish={d} inCart={quantityOf(d.dish_id)} disabled={disabled} onAdd={() => onAdd(d.dish_id, d.avoid)} />)}</ul>
      )}
    </article>
  );
}
