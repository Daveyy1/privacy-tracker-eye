// Second Thought — a pause before you hand something over.
// -----------------------------------------------------------------------------
// The eye and the miners show that somebody is watching and that something is
// taken, but they leave the person with nothing to do. Second Thought steps in
// at the one moment a decision is still open: when a sensitive field on a
// tracked page receives focus, *before* anything is typed. A small card
// unfolds under the field and says, in plain words,
//
//   * what this field asks for, and who is tracking the page right now,
//   * why that kind of data is worth something to a tracker,
//   * what the person can do instead — and offers it as a button where the
//     extension can really do it: skip the field when the page does not mark
//     it as required, or open the ad settings of the company that tracks most.
//
// Typing into the field means "I have thought about it": the card folds away.
// Each field gets the card at most once per page, and the person can silence
// it for the rest of the page, so it stays a rare, deliberate interruption.
//
// HONESTY: the company names come from the extension's own detection; the
// card never claims that a company reads this particular field. "Required" is
// read from the page's own markup (required / aria-required).
//
// PRIVACY INVARIANT: this module never reads a field's value. It looks at the
// field's kind (fields.ts), its markup and its position on screen only.

import { describeField, isDisclosureField } from "../fields";
import { ADVICE, AD_SETTINGS, AD_SETTINGS_FALLBACK, type Advice } from "./advice";

const ROOT_ID = "tracker-eye-second-thought";
const CARD_W = 340;
const GAP = 10;

interface Open {
  el: HTMLElement;
  card: HTMLElement;
  raf: number;
}

export class SecondThought {
  private enabled = false;
  private organizations: string[] = [];
  private organizationCount = 0;
  private intensity = 0;
  private muted = false;
  /** Fields that already had their card on this page. */
  private seen = new WeakSet<HTMLElement>();
  private open: Open | null = null;
  private root: HTMLElement | null = null;
  private shadow: ShadowRoot | null = null;

  install(): void {
    document.addEventListener("focusin", this.onFocusIn, true);
    document.addEventListener("focusout", this.onFocusOut, true);
    document.addEventListener("input", this.onInput, true);
    document.addEventListener("keydown", this.onKeyDown, true);
  }

  /**
   * Called on every intensity update. `tracked` is false on quiet pages: no
   * card where nobody is watching, which keeps it honest and rare.
   */
  update(
    enabled: boolean,
    tracked: boolean,
    organizations: readonly string[],
    organizationCount: number,
    intensity: number,
  ): void {
    this.enabled = enabled && tracked;
    this.organizations = [...organizations];
    this.organizationCount = Math.max(organizationCount, organizations.length);
    this.intensity = intensity;
    if (!this.enabled) this.close();
  }

  destroy(): void {
    this.close();
    this.root?.remove();
    this.root = null;
    this.shadow = null;
  }

  // --- events ----------------------------------------------------------------
  private readonly onFocusIn = (event: Event): void => {
    if (!this.enabled || this.muted) return;
    const el = event.target;
    if (!isDisclosureField(el)) return;
    if (this.open?.el === el) return;
    this.close();
    if (this.seen.has(el)) return;
    const info = describeField(el);
    const advice = ADVICE[info.kind];
    if (!advice) return; // low-stakes field: no interruption
    this.seen.add(el);
    this.show(el, advice);
  };

  private readonly onFocusOut = (event: Event): void => {
    if (!this.open || event.target !== this.open.el) return;
    // Clicks on the card keep focus in the field (see mousedown below), so a
    // real focus change means the person moved on.
    this.close();
  };

  private readonly onInput = (event: Event): void => {
    // Typing is the answer: they have seen the card and decided to go ahead.
    if (this.open && event.target === this.open.el) this.close(true);
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (this.open && event.key === "Escape") this.close();
  };

  // --- the card --------------------------------------------------------------
  private show(el: HTMLElement, advice: Advice): void {
    const shadow = this.ensureRoot();
    const card = document.createElement("div");
    card.className = "card";
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-label", "Second thought");
    card.style.setProperty("--heat", heatColour(this.intensity));

    // Keep the caret in the field while the card is used.
    card.addEventListener("mousedown", (e) => {
      if (!(e.target instanceof HTMLAnchorElement)) e.preventDefault();
    });

    const head = div("head");
    head.append(span("kicker", "Second thought"), text("h", `You are about to type ${advice.noun}.`));

    const orgs = this.organizations;
    const who = div("who");
    const count = this.organizationCount;
    if (orgs.length > 0) {
      const names = orgs.slice(0, 3).join(", ") + (count > 3 ? ` and ${count - 3} more` : "");
      who.append(
        strong(`${count} ${count === 1 ? "company tracks" : "companies track"} this page`),
        document.createTextNode(` right now: ${names}.`),
      );
    } else {
      who.append(strong("Trackers are active on this page right now."));
    }

    const why = text("p", advice.why);
    const tip = text("p tip", advice.tip);

    const actions = div("actions");
    const required = isRequired(el);
    if (!required) {
      const skip = button("primary", "Skip this field", () => this.skip(el));
      actions.append(skip);
    }
    const company = orgs[0];
    const settings = document.createElement("a");
    settings.className = "btn";
    settings.href = (company && AD_SETTINGS[company]) || AD_SETTINGS_FALLBACK;
    settings.target = "_blank";
    settings.rel = "noopener noreferrer";
    settings.textContent = company && AD_SETTINGS[company] ? `${company} ad settings ↗` : "Ad opt-out (EU) ↗";
    settings.title = "Opens the page where you can see and limit how ads are personalised for you.";
    actions.append(
      settings,
      button("quiet", "Not on this page", () => {
        this.muted = true;
        this.close();
      }),
    );

    const foot = text(
      "foot",
      required
        ? "This page marks the field as required. Just start typing to go on."
        : "The page does not mark this field as required. Or just start typing to go on.",
    );

    card.append(head, who, why, tip, actions, foot);
    shadow.appendChild(card);

    const open: Open = { el, card, raf: 0 };
    this.open = open;
    const follow = () => {
      if (this.open !== open) return;
      if (!this.place(open)) {
        this.close();
        return;
      }
      open.raf = requestAnimationFrame(follow);
    };
    this.place(open);
    open.raf = requestAnimationFrame(follow);
  }

  /** Stick the card under the field (or over it when there is no room). */
  private place(open: Open): boolean {
    if (!open.el.isConnected) return false;
    const r = open.el.getBoundingClientRect();
    const vw = document.documentElement?.clientWidth || window.innerWidth;
    const vh = document.documentElement?.clientHeight || window.innerHeight;
    if (r.bottom < 0 || r.top > vh || (r.width < 1 && r.height < 1)) return false;
    const h = open.card.offsetHeight || 200;
    const w = Math.min(CARD_W, vw - 12);
    let y = r.bottom + GAP;
    if (y + h > vh - 6 && r.top - GAP - h >= 6) y = r.top - GAP - h;
    const x = clamp(r.left, 6, Math.max(6, vw - w - 6));
    open.card.style.width = `${w}px`;
    open.card.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    return true;
  }

  /** Leave the field empty and move on to the next one the person can fill in. */
  private skip(el: HTMLElement): void {
    this.close();
    const next = nextField(el);
    if (next) next.focus();
    else el.blur();
  }

  private close(typed = false): void {
    const open = this.open;
    if (!open) return;
    this.open = null;
    cancelAnimationFrame(open.raf);
    open.card.classList.add(typed ? "gone-typed" : "gone");
    window.setTimeout(() => open.card.remove(), 220);
  }

  private ensureRoot(): ShadowRoot {
    if (this.shadow && this.root?.isConnected) return this.shadow;
    this.root?.remove();
    const root = document.createElement("div");
    root.id = ROOT_ID;
    Object.assign(root.style, {
      position: "fixed",
      left: "0",
      top: "0",
      width: "0",
      height: "0",
      zIndex: "2147483645", // under the eye and the miners: they still show
    });
    const shadow = root.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = CSS;
    shadow.appendChild(style);
    (document.documentElement || document.body).appendChild(root);
    this.root = root;
    this.shadow = shadow;
    return shadow;
  }
}

// --- helpers -----------------------------------------------------------------
function isRequired(el: HTMLElement): boolean {
  if ((el as HTMLInputElement).required) return true;
  return el.getAttribute("aria-required") === "true";
}

/** The next field after `el` in document order that a person can fill in. */
function nextField(el: HTMLElement): HTMLElement | null {
  const all = Array.from(
    document.querySelectorAll<HTMLElement>("input, select, textarea, [contenteditable=''], [contenteditable='true']"),
  ).filter((f) => isDisclosureField(f) && !(f as HTMLInputElement).disabled && f.offsetParent !== null);
  const i = all.indexOf(el);
  return i >= 0 ? (all[i + 1] ?? null) : null;
}

/** Amber on a lightly tracked page, red on a heavily tracked one. */
function heatColour(intensity: number): string {
  const t = clamp(intensity, 0, 1);
  const hue = 40 - 36 * t; // 40 = amber … 4 = red
  return `hsl(${hue.toFixed(0)}, 90%, 50%)`;
}

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

function div(cls: string): HTMLDivElement {
  const d = document.createElement("div");
  d.className = cls;
  return d;
}
function span(cls: string, t: string): HTMLSpanElement {
  const s = document.createElement("span");
  s.className = cls;
  s.textContent = t;
  return s;
}
function strong(t: string): HTMLElement {
  const s = document.createElement("strong");
  s.textContent = t;
  return s;
}
function text(cls: string, t: string): HTMLDivElement {
  const d = div(cls);
  d.textContent = t; // site text and our own strings only, via textContent
  return d;
}
function button(cls: string, label: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `btn ${cls}`;
  b.textContent = label;
  b.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClick();
  });
  return b;
}

const CSS = `
  .card {
    position: fixed; left: 0; top: 0;
    box-sizing: border-box;
    padding: 12px 14px 10px 18px;
    background: #fffdf8;
    color: #1d232c;
    border: 1px solid #e3ddd0;
    border-radius: 12px;
    box-shadow: 0 10px 30px rgba(20, 24, 33, 0.18), 0 2px 6px rgba(20, 24, 33, 0.08);
    font: 13px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    pointer-events: auto;
    overflow: hidden;
    animation: in 220ms cubic-bezier(.2,.9,.3,1.2);
  }
  .card::before {
    content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 6px;
    background: var(--heat, #f59e0b);
  }
  .card.gone { animation: out 200ms ease-in forwards; }
  .card.gone-typed { animation: fold 200ms ease-in forwards; }
  @keyframes in { from { opacity: 0; margin-top: -6px; } to { opacity: 1; margin-top: 0; } }
  @keyframes out { to { opacity: 0; margin-top: 6px; } }
  @keyframes fold { to { opacity: 0; clip-path: inset(0 0 100% 0); } }
  .kicker {
    display: inline-block; font-size: 10.5px; font-weight: 700; letter-spacing: .6px;
    text-transform: uppercase; color: var(--heat, #f59e0b);
    filter: brightness(.8);
  }
  .h { font-size: 15px; font-weight: 700; margin: 2px 0 6px; }
  .who { margin: 0 0 6px; }
  .p { margin: 0 0 6px; color: #3b4350; }
  .tip { margin: 0 0 8px; padding: 6px 8px; background: #eef6ee; border-radius: 8px; color: #1f4d2a; }
  .tip::before { content: "Tip: "; font-weight: 700; }
  .actions { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 6px; }
  .btn {
    font: inherit; font-size: 12.5px; line-height: 1; cursor: pointer;
    padding: 7px 10px; border-radius: 8px; border: 1px solid #c9ced6;
    background: #ffffff; color: #1d232c; text-decoration: none;
  }
  .btn:hover { background: #f1f3f6; }
  .btn.primary { background: #1d232c; color: #ffffff; border-color: #1d232c; }
  .btn.primary:hover { background: #343c48; }
  .btn.quiet { border-color: transparent; color: #6b7385; background: transparent; }
  .foot { font-size: 11px; color: #7a8291; }
`;
