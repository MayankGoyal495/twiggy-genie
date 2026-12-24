"use client";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="friend">
      <h1>Something went wrong on our side</h1>
      <p>Your ticket and orders are saved.</p>
      <p><button onClick={reset}>Try again</button></p>
    </main>
  );
}
