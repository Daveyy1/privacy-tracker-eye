// Data Receipt — the bill for what you just paid with your data.
// -----------------------------------------------------------------------------
// The eye says "somebody is watching", the miners say "something is taken" —
// but neither says *what* went *to whom*, and after a few pages both turn into
// decoration. A shop hands you a receipt for every purchase; Data Receipt does
// the same for the data you hand over. The moment you fill in a field on a
// tracked page, a till receipt starts printing in the top-left corner, one line
// per field, and keeps the tally for the page:
//
//   YOU HANDED OVER   every field you filled in (its label, kind and length),
//                     and which companies the page contacted while you were
//                     in that field;
//   WHO WAS WATCHING  every tracker company on the page and how many requests
//                     it received;
//   WHAT THEY MAY USE IT FOR  the companies grouped by what their trackers are
//                     typically for (from each domain's category in the
//                     tracker list);
//   EXTRAS            fingerprinting and third-party cookies, when detected.
//
// It never looks the same twice (it is made of the page's own fields and
// trackers), it is a concrete list rather than a mood, and it is quiet: it only
// appears once something has actually been handed over, can be folded into its
// printer, and can be torn off for the page.
//
// HONESTY: everything on the receipt comes from the extension's detection (the
// background's snapshot of this tab). "While you typed" means: tracker requests
// the page sent while that field had focus — they happened *during* the entry,
// which is not proof that they carry it. Purposes are the typical use of the
// tracker's category and are worded as "may", never as a fact.
//
// PRIVACY INVARIANT: the receipt shows field labels (site text), kinds and
// character counts — never what was typed. Nothing is stored or sent anywhere;
// the data lives in the background's per-tab memory and dies with the page.

import type { Message } from "../../shared/messages";
import type { TabSignals, TrackerCategory } from "../../shared/types";
import { describeField, isDisclosureField } from "../fields";

const ROOT_ID = "tracker-eye-receipt";
const POLL_MS = 600;

/** What a tracker of this category is typically there for. */
const PURPOSE: Record<TrackerCategory, string> = {
  advertising: "ad profile & targeting",
  analytics: "recording what you do",
  social: "linking you to your social profile",
  fingerprinting: "recognising you without cookies",
  cryptomining: "using your computer to mine coins",
  content: "delivering content (and logging you)",
  essential: "tag & consent management",
  unknown: "unknown purpose",
};

const KIND_LABEL: Record<string, string> = {
  "account-link": "ACCOUNT",
  preferences: "PREFS",
  identifier: "ID",
};

export class DataReceipt {
  private enabled = false;
  private torn = false;
  private folded = false;
  private timer = 0;
  private polling = false;

  /** Key ("kind:label", as the background keys disclosures) of the focused field. */
  private focusedKey: string | null = null;
  /** Requests per organisation at the previous poll. */
  private lastOrgRequests: Record<string, number> | null = null;
  /** Requests per organisation that happened while each field had focus. */
  private perField = new Map<string, Record<string, number>>();
  /** Lines already printed, so only new ones get the printing animation. */
  private printed = new Set<string>();
  private lastRender = "";

  private root: HTMLElement | null = null;
  private paper: HTMLElement | null = null;
  private body: HTMLElement | null = null;
  private stub: HTMLElement | null = null;

  install(): void {
    document.addEventListener("focusin", this.onFocusIn, true);
    document.addEventListener("focusout", this.onFocusOut, true);
  }

  /** Called on every intensity update; `tracked` is false on quiet pages. */
  update(enabled: boolean, tracked: boolean): void {
    const on = enabled && tracked && !this.torn;
    if (on === this.enabled) return;
    this.enabled = on;
    if (on) {
      this.timer = window.setInterval(() => void this.poll(), POLL_MS);
      void this.poll();
    } else {
      window.clearInterval(this.timer);
      this.timer = 0;
      this.hide();
    }
  }

  destroy(): void {
    this.update(false, false);
  }

  // --- which field is in focus (for "while you typed") ------------------------
  private readonly onFocusIn = (event: Event): void => {
    const el = event.target;
    if (!isDisclosureField(el)) return;
    const info = describeField(el);
    this.focusedKey = `${info.kind}:${info.label}`;
  };

  private readonly onFocusOut = (event: Event): void => {
    if (isDisclosureField(event.target)) this.focusedKey = null;
  };

  // --- data ------------------------------------------------------------------
  private async poll(): Promise<void> {
    if (this.polling || document.hidden) return;
    this.polling = true;
    try {
      const snap = (await browser.runtime.sendMessage({ type: "get-snapshot" } satisfies Message)) as
        | Message
        | undefined;
      if (!this.enabled || snap?.type !== "snapshot" || !snap.signals) return;
      this.attribute(snap.signals);
      this.render(snap.signals);
    } catch {
      /* background busy or restarting — try again next tick */
    } finally {
      this.polling = false;
    }
  }

  /** Book the requests since the last poll to the field that had focus. */
  private attribute(signals: TabSignals): void {
    const now = signals.organizationRequests;
    const before = this.lastOrgRequests;
    this.lastOrgRequests = { ...now };
    if (!before || !this.focusedKey) return;
    // A new page load resets the counters; never book a negative difference.
    const tally = this.perField.get(this.focusedKey) ?? {};
    let any = false;
    for (const [org, n] of Object.entries(now)) {
      const d = n - (before[org] ?? 0);
      if (d > 0) {
        tally[org] = (tally[org] ?? 0) + d;
        any = true;
      }
    }
    if (any) this.perField.set(this.focusedKey, tally);
  }

  // --- drawing ---------------------------------------------------------------
  private render(signals: TabSignals): void {
    const fields = Object.entries(signals.disclosures).sort((a, b) => a[1].t - b[1].t);
    if (fields.length === 0) return; // nothing handed over yet: stay invisible

    const orgs = Object.entries(signals.organizationRequests).sort((a, b) => b[1] - a[1]);
    const fp = signals.fingerprinting;
    const techniques = [
      fp.canvas > 0 && "canvas",
      fp.webgl > 0 && "WebGL",
      fp.audio > 0 && "audio",
      fp.fonts > 0 && "fonts",
      fp.enumeration > 0 && "device info",
    ].filter(Boolean) as string[];
    const cookies = Object.keys(signals.thirdPartyCookieDomains).length;

    // Skip the DOM work when nothing on the receipt changed.
    const signature = JSON.stringify([fields, orgs, techniques, cookies, [...this.perField], this.folded]);
    if (signature === this.lastRender && this.root?.isConnected) return;
    this.lastRender = signature;

    this.ensureRoot(signals.pageDomain);
    const body = this.body as HTMLElement;
    const lines: HTMLElement[] = [];
    const line = (key: string, cls: string, ...cells: (string | HTMLElement)[]): void => {
      const row = el("div", `line ${cls}`);
      for (const c of cells) row.append(typeof c === "string" ? el("span", "", c) : c);
      if (!this.printed.has(key)) {
        row.classList.add("new");
        this.printed.add(key);
      }
      lines.push(row);
    };

    line("h-gave", "section", "YOU HANDED OVER");
    for (const [key, f] of fields) {
      const kind = KIND_LABEL[f.kind] ?? f.kind.toUpperCase();
      line(`f:${key}`, "item", el("span", "label", f.label), el("span", "kind", kind), el("span", "num", `${f.chars} ch`));
      const during = Object.entries(this.perField.get(key) ?? {}).sort((a, b) => b[1] - a[1]);
      if (during.length > 0) {
        const total = during.reduce((s, [, n]) => s + n, 0);
        const names = during.map(([o]) => o).join(", ");
        line(
          `d:${key}:${names}`,
          "sub",
          `→ while you typed: ${total} request${total === 1 ? "" : "s"} to ${names}`,
        );
      }
    }

    line("h-who", "section", "WHO WAS WATCHING");
    if (orgs.length === 0) line("o:none", "sub", "no tracker company identified");
    for (const [org, n] of orgs) {
      line(`o:${org}`, "item", el("span", "label", org), el("span", "num", `${n} req`));
    }
    // A company can run several kinds of tracker on one page (Google: ads,
    // analytics and a tag manager), so purposes come from every tracker domain
    // seen, in the order of the companies above.
    const rank = new Map(orgs.map(([org], i) => [org, i]));
    const byPurpose = new Map<string, string[]>();
    const hits = Object.values(signals.trackerDomains).sort(
      (a, b) => (rank.get(a.organization) ?? 99) - (rank.get(b.organization) ?? 99),
    );
    for (const hit of hits) {
      const purpose = PURPOSE[hit.category];
      const who = byPurpose.get(purpose) ?? [];
      if (!who.includes(hit.organization)) who.push(hit.organization);
      byPurpose.set(purpose, who);
    }

    if (byPurpose.size > 0) {
      line("h-why", "section", "WHAT THEY MAY USE IT FOR");
      for (const [purpose, who] of byPurpose) {
        line(`w:${purpose}:${who.join()}`, "purpose", el("b", "", `${purpose}:`), el("span", "", who.join(", ")));
      }
    }

    if (techniques.length > 0 || cookies > 0) {
      line("h-extra", "section", "EXTRAS, FREE OF CHARGE");
      if (techniques.length > 0) {
        line(`fp:${techniques.join()}`, "sub", `your browser was fingerprinted: ${techniques.join(" · ")}`);
      }
      if (cookies > 0) line(`ck:${cookies}`, "sub", `cookies set by ${cookies} other site${cookies === 1 ? "" : "s"}`);
    }

    const total = el("div", "total");
    total.append(
      el("span", "", "TOTAL"),
      el("span", "", `${fields.length} item${fields.length === 1 ? "" : "s"} → ${orgs.length} compan${orgs.length === 1 ? "y" : "ies"}`),
    );
    const paid = el("div", "paid", "PAID WITH: YOUR DATA");
    const note = el("div", "note", "This receipt shows field names and lengths only. What you typed is never read or kept.");

    const keepBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 8;
    body.replaceChildren(...lines, el("div", "rule"), total, paid, barcode(fields.length + orgs.length), note);
    if (keepBottom) body.scrollTop = body.scrollHeight;

    if (this.stub) this.stub.textContent = `${fields.length} item${fields.length === 1 ? "" : "s"} · ${orgs.length} compan${orgs.length === 1 ? "y" : "ies"}`;
    this.paper?.classList.toggle("folded", this.folded);
  }

  private ensureRoot(pageDomain: string): void {
    if (this.root?.isConnected) return;
    this.root?.remove();
    this.printed.clear();

    const root = document.createElement("div");
    root.id = ROOT_ID;
    Object.assign(root.style, {
      position: "fixed",
      left: "14px",
      top: "14px",
      zIndex: "2147483645",
    });
    const shadow = root.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = CSS;

    const wrap = el("div", "wrap");
    const printer = el("div", "printer");
    printer.title = "Fold / unfold the receipt";
    const slot = el("div", "slot");
    const title = el("span", "ptitle", "Data receipt");
    const stub = el("span", "stub", "");
    const tear = el("button", "tear", "✕");
    tear.title = "Tear off: hide the receipt on this page";
    tear.addEventListener("click", (e) => {
      e.stopPropagation();
      this.torn = true;
      this.update(false, false);
    });
    printer.append(title, stub, tear, slot);
    printer.addEventListener("click", () => {
      this.folded = !this.folded;
      this.paper?.classList.toggle("folded", this.folded);
    });

    const paper = el("div", "paper");
    const head = el("div", "head");
    const now = new Date();
    head.append(
      el("div", "shop", pageDomain || location.hostname || "this page"),
      el("div", "date", `${now.toLocaleDateString()} ${now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`),
    );
    const body = el("div", "body");
    paper.append(head, body);
    wrap.append(printer, paper);
    shadow.append(style, wrap);
    (document.documentElement || document.body).appendChild(root);

    this.root = root;
    this.paper = paper;
    this.body = body;
    this.stub = stub;
  }

  private hide(): void {
    this.root?.remove();
    this.root = null;
    this.paper = null;
    this.body = null;
    this.stub = null;
    this.lastRender = "";
  }
}

// --- helpers -----------------------------------------------------------------
function el(tag: string, cls: string, text?: string): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text; // textContent => no HTML injection
  return e;
}

/** A decorative barcode; its width grows with what was handed over. */
function barcode(n: number): HTMLElement {
  const bar = el("div", "barcode");
  let seed = 7 + n * 13;
  const count = 26 + Math.min(20, n * 2);
  for (let i = 0; i < count; i++) {
    seed = (seed * 9301 + 49297) % 233280;
    const b = el("i", "");
    b.style.width = `${1 + Math.floor((seed / 233280) * 3)}px`;
    bar.append(b);
  }
  return bar;
}

const CSS = `
  .wrap { width: 268px; font: 11.5px/1.35 "Courier New", ui-monospace, Menlo, Consolas, monospace; color: #222; }
  .printer {
    position: relative; z-index: 2; display: flex; align-items: center; gap: 6px;
    height: 30px; padding: 0 8px 0 10px; border-radius: 9px;
    background: linear-gradient(#3a414d, #262b33); color: #e9edf2;
    box-shadow: 0 4px 10px rgba(0,0,0,.25); cursor: pointer; user-select: none;
    font: 600 12px/1 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  }
  .ptitle { white-space: nowrap; }
  .stub { flex: 1; text-align: right; color: #aeb6c2; font-weight: 400; font-size: 11px; white-space: nowrap; overflow: hidden; }
  .tear { all: unset; cursor: pointer; padding: 2px 4px; color: #aeb6c2; font-size: 12px; }
  .tear:hover { color: #fff; }
  .slot { position: absolute; left: 10px; right: 10px; bottom: 3px; height: 3px; border-radius: 2px; background: #11141a; }
  .paper {
    position: relative; z-index: 1; margin: -4px 9px 0;
    background: #fdfcf7; padding: 12px 12px 18px;
    box-shadow: 0 6px 16px rgba(0,0,0,.18);
    transform-origin: top; transition: transform 240ms ease, opacity 240ms ease;
    -webkit-mask: conic-gradient(from -45deg at bottom, #0000, #000 1deg 89deg, #0000 90deg) 50% / 10px 100%;
            mask: conic-gradient(from -45deg at bottom, #0000, #000 1deg 89deg, #0000 90deg) 50% / 10px 100%;
    animation: feed 420ms ease-out;
  }
  .paper.folded { transform: scaleY(0); opacity: 0; pointer-events: none; }
  @keyframes feed { from { transform: scaleY(0.05); } to { transform: scaleY(1); } }
  .head { text-align: center; border-bottom: 1px dashed #999; padding-bottom: 6px; margin-bottom: 6px; }
  .shop { font-weight: 700; font-size: 13px; letter-spacing: .5px; text-transform: uppercase; word-break: break-all; }
  .date { color: #666; }
  .body { max-height: calc(100vh - 150px); overflow-y: auto; overflow-x: hidden; pointer-events: auto; }
  .line { display: flex; gap: 6px; white-space: nowrap; }
  .line.new { animation: print 380ms steps(6, end); }
  @keyframes print { from { clip-path: inset(0 100% 0 0); } to { clip-path: inset(0 0 0 0); } }
  .section { margin-top: 8px; font-weight: 700; border-bottom: 1px solid #222; }
  .item .label { flex: 1; overflow: hidden; text-overflow: ellipsis; }
  .item .kind { color: #b0301c; font-weight: 700; }
  .item .num { min-width: 44px; text-align: right; }
  .sub { color: #555; padding-left: 10px; white-space: normal; }
  .purpose { display: block; white-space: normal; padding-left: 10px; text-indent: -10px; }
  .purpose b { font-weight: 700; margin-right: 4px; }
  .rule { border-top: 1px dashed #999; margin: 8px 0 4px; }
  .total { display: flex; justify-content: space-between; font-weight: 700; font-size: 12.5px; }
  .paid { margin-top: 4px; text-align: center; font-weight: 700; letter-spacing: 1px; color: #b0301c; }
  .barcode { display: flex; justify-content: center; gap: 2px; height: 26px; margin: 8px 0 4px; }
  .barcode i { display: block; background: #222; }
  .note { color: #777; font-size: 10px; text-align: center; white-space: normal; }
`;
