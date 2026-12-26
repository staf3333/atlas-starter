"use client";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <main className="error"><h1>Atlas is unavailable</h1>
    <p>The finance publication could not be loaded. This is not a zero balance or a successful update.</p>
    <button onClick={reset}>Try again</button></main>;
}
