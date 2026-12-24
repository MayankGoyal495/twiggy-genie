import Link from "next/link";

export default function NotFound() {
  return <main className="friend"><h1>There’s nothing at this address</h1><p><Link href="/">Go to Twiggy Genie</Link></p></main>;
}
