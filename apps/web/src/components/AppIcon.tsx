import type { CSSProperties } from "react";

export type IconName = "spark" | "resume" | "practice" | "arrow" | "check" | "home" | "company" | "user" | "shield";
const paths: Record<IconName, string[]> = {
  spark: ["m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3Z"],
  resume: ["M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z", "M14 2v6h6", "M8 13h8M8 17h5"],
  practice: ["M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8Z", "M8 10h8M8 14h5"],
  arrow: ["M5 12h14m-6-6 6 6-6 6"],
  check: ["m5 12 4 4L19 6"],
  home: ["m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z"],
  company: ["M4 21V7h10v14M14 11h6v10M2 21h20M8 11h2M8 15h2M8 19h2M17 15h1M17 18h1"],
  user: ["M20 21v-2a7 7 0 0 0-14 0v2", "M17 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z"],
  shield: ["m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6Z", "m8 12 3 3 5-6"]
};
export function AppIcon({ name, className = "h-5 w-5", style }: { name: IconName; className?: string; style?: CSSProperties }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className={className} style={style}>{paths[name].map((d, i) => <path key={i} d={d} />)}</svg>;
}
