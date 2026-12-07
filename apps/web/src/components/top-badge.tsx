import { IoFlame } from "react-icons/io5";

/** The small "ТОП" mark on list rows (search, city afisha) for an event lifted to the TOP. */
export function TopBadge({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1 self-start rounded-full bg-amber-400 px-2 py-0.5 text-[11px] font-extrabold text-amber-950">
      <IoFlame className="h-3 w-3" aria-hidden="true" />
      {label}
    </span>
  );
}

/** Row frame: gold for TOP events, the usual border otherwise. */
export function rowFrame(isTop: boolean | undefined): string {
  return isTop ? "border-amber-400 ring-1 ring-amber-400" : "border-border";
}
