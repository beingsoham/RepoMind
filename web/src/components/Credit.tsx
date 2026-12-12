// "Developed by" credit, in two sizes: a one-liner for the sidebar and a card for page footers.
import { Link } from "react-router";
import { GraduationCap } from "lucide-react";
import { SITE } from "../site";

const initials = SITE.fullName.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();

export function CreditLine() {
  return (
    <Link to="/about" className="block text-center text-[11px] text-faint hover:text-dim">
      Developed by <span className="signature font-bold">{SITE.fullName}</span>
    </Link>
  );
}

export function CreditCard() {
  return (
    <Link to="/about" className="group mx-auto flex w-fit items-center gap-3 rounded-2xl border border-line bg-panel py-2.5 pl-2.5 pr-5 shadow-[0_6px_24px_rgb(0_0_0/.12)] transition hover:-translate-y-0.5 hover:border-faint">
      <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-c-amber via-c-rose to-c-violet font-black tracking-tight text-[#141519] shadow-[inset_0_1px_0_rgb(255_255_255/.45)]">
        {initials}
      </span>
      <span className="text-left">
        <span className="block text-[10px] font-semibold uppercase tracking-[0.18em] text-faint">Developed by</span>
        <span className="signature block text-lg font-black leading-tight tracking-tight">{SITE.fullName}</span>
        <span className="mt-0.5 inline-flex items-center gap-1 text-xs text-dim"><GraduationCap size={13} /> {SITE.role}</span>
      </span>
    </Link>
  );
}
