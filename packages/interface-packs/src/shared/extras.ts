import type { ChangeEntry, FormRef, PackContext, PageRow, PageView, QuestionValue, TabInfo } from '@aptio/contracts';
import type { SetupController } from '@aptio/renderer';
import { plainText } from '@aptio/renderer';
import type { Favourite } from './memory.ts';
import { favouriteRows, memoryOf, reachablePages, toggleFavourite } from './memory.ts';
import type { ProgramList } from './program-list.ts';
import { languageChoices, programList } from './program-list.ts';
import { SettingFinder } from './settings.ts';

/** The page the firmware keeps for favourites: "My Favorite" (ASRock), "Favorites (F11)" (Gigabyte), "Favorites" (MSI). */
const LIST = /^(?:my )?favou?rites?(?: \(F\d+\))?$/i;
/** MSI has five of them, behind "Favorites". */
const NUMBERED = /^favou?rite (\d)$/i;
const OC_PROFILE = /^overclocking profile (\d)$/i;
const two = (n: number): string => String(n).padStart(2, '0');
const OFF = /^\[?(?:disabled?|off|auto|none)\]?$/i;

/**
 * Functions outside the menus that boards of several manufacturers share: language list, clock, favourites, boot order.
 * They are shown on pages and in windows the board has anyway.
 */
export class SetupExtras {
  readonly #ctx: PackContext;
  readonly #controller: () => SetupController;
  readonly finder: SettingFinder;
  readonly #titles = new Map<string, string>();
  #favourites: FormRef | null | undefined;

  constructor(ctx: PackContext, controller: () => SetupController) {
    this.#ctx = ctx;
    this.#controller = controller;
    this.finder = new SettingFinder(() => this.#list());
  }

  /** Every menu, also those the pack leaves out of its tab bar. */
  #list(): ProgramList { return programList(this.#ctx.session, this.#ctx.session.tabs()); }

  #title(ref: FormRef, title: string): string {
    const id = `${ref.formSetId}|${ref.formId}`;
    let t = this.#titles.get(id);
    if (t === undefined) this.#titles.set(id, t = plainText(this.#list().englishTitle({ ...ref, title } as TabInfo)).trim());
    return t;
  }

  /** Which list of favourites a page shows, or null for any other page. */
  #group(page: PageView): number | null {
    const title = this.#title(page.ref, page.title);
    const n = NUMBERED.exec(title)?.[1];
    if (n !== undefined) return Number(n);
    return LIST.test(title) && !page.rows.some((r) => r.kind === 'ref' && NUMBERED.test(r.prompt.trim())) ? 0 : null;
  }

  // ----- favourites

  /** The firmware fills its favourites page at run time; some files hold every setting there and hide all others. */
  readonly pageFilter = (page: PageView): PageView => {
    const slot = OC_PROFILE.exec(this.#title(page.ref, page.title))?.[1];
    if (slot !== undefined) return this.#profilePage(page, Number(slot));
    const group = this.#group(page);
    if (group === null) return page;
    return { ...page, rows: [...page.rows.filter((r) => r.kind === 'subtitle'), ...favouriteRows(this.#ctx.session, memoryOf(this.#ctx.session), group)] };
  };

  // ----- profiles

  /** MSI: name, version, date and time of what is stored, "None" while the place is empty. */
  #profilePage(page: PageView, slot: number): PageView {
    const kept = memoryOf(this.#ctx.session).profiles.get(slot);
    if (!kept) return page;
    const at = new Date(kept.savedMs);
    const texts: [RegExp, string][] = [
      [/^setting name/i, kept.name], [/^bios version/i, this.#ctx.identity.biosVersion.value ?? '-'],
      [/^build date/i, `${two(at.getUTCMonth() + 1)}/${two(at.getUTCDate())}/${at.getUTCFullYear()}`], [/^build time/i, `${two(at.getUTCHours())}:${two(at.getUTCMinutes())}:${two(at.getUTCSeconds())}`],
    ];
    return { ...page, rows: page.rows.map((r) => {
      const text = r.kind === 'text' ? texts.find(([re]) => re.test(r.prompt.trim()))?.[1] : undefined;
      return text === undefined ? r : { ...r, valueText: text, valueOrigin: { tag: 'simulated' } };
    }) };
  }

  /** Rows whose work is done by firmware code: profiles of MSI, Gigabyte and ASRock. */
  readonly activate = (row: PageRow, c: SetupController): boolean => {
    if ((row.kind !== 'ref' && row.kind !== 'action') || (row.kind === 'ref' && row.target && !c.opensNothing(row)) || row.grayed) return false;
    const name = plainText(c.englishPrompt(row) ?? row.prompt).trim();
    const own = /^(save|load|clear) overclocking profile (\d)$/i.exec(name);
    if (own) {
      const slot = Number(own[2]);
      const what = own[1]!.toLowerCase();
      if (what !== 'save' && !memoryOf(this.#ctx.session).profiles.has(slot)) return true;
      const label = this.#ctx.session.page(c.ref!).rows.find((r) => r.kind === 'string');
      c.ask(row.prompt.trim(), `${row.prompt.trim()}?`, () => {
        if (what === 'save') this.#keep(slot, String(label?.value ?? '') || `Profile ${slot}`);
        else if (what === 'load') this.#load(slot);
        else memoryOf(this.#ctx.session).profiles.delete(slot);
        c.refresh();
      });
      return true;
    }
    const list = /^(save|load) profiles?$/i.exec(name)?.[1]?.toLowerCase();
    if (list === 'save' || list === 'load') { this.profiles(list, row.prompt.trim()); return true; }
    if (/^save user defaults?$/i.test(name)) { c.ask(c.texts.saveUserTitle, c.texts.saveUserText, () => this.#ctx.session.saveUserDefaults()); return true; }
    if (/^load user defaults?$/i.test(name)) { c.confirmDefaults('user'); return true; }
    return false;
  };

  /** Gigabyte's list of eight places, and files on a drive. */
  /** `file`: the entry that reads or writes a file on a drive, which cannot work here. */
  profiles(what: 'save' | 'load', title: string, file: string | null = 'Select File in HDD/FDD/USB'): void {
    const c = this.#controller();
    const { profiles } = memoryOf(this.#ctx.session);
    const places = Array.from({ length: 8 }, (_x, i) => ({ value: i + 1, text: `Profile ${i + 1} : ${profiles.get(i + 1)?.name ?? ''}`.trimEnd(), grayed: what === 'load' && !profiles.has(i + 1) }));
    c.choose(title, [...places, ...(file === null ? [] : [{ value: 0, text: file, grayed: true }])], null, (v) => {
      const slot = Number(v);
      if (what === 'load') { this.#load(slot); c.message({ title, text: 'Profile Loaded', buttons: [{ id: 'ok', label: c.texts.ok }] }); return; }
      c.askText("Enter Profile's Name", profiles.get(slot)?.name ?? '', 20, (name) => { this.#keep(slot, String(name)); c.message({ title, text: 'Profile Saved', buttons: [{ id: 'ok', label: c.texts.ok }] }); });
    });
  }

  /** For windows that show the places of the profiles themselves. */
  storedProfile(slot: number): { name: string; savedMs: number } | null { return memoryOf(this.#ctx.session).profiles.get(slot) ?? null; }
  keepProfile(slot: number, name: string): void { this.#keep(slot, name); this.#ctx.requestRedraw(); }
  loadProfile(slot: number): void { this.#load(slot); }
  dropProfile(slot: number): void { memoryOf(this.#ctx.session).profiles.delete(slot); this.#ctx.requestRedraw(); }
  lastSaved(): readonly ChangeEntry[] { return memoryOf(this.#ctx.session).lastSaved; }

  #keep(slot: number, name: string): void {
    const { session, hardware } = this.#ctx;
    memoryOf(session).profiles.set(slot, { name, savedMs: hardware.get().clockMs, profile: session.exportProfile(name) });
  }

  #load(slot: number): void {
    const kept = memoryOf(this.#ctx.session).profiles.get(slot);
    if (kept) this.#ctx.session.importProfile(kept.profile);
    this.#controller().refresh();
  }

  get favouritesPage(): FormRef | null {
    if (this.#favourites === undefined) {
      const forms = this.#ctx.session.model.formSets.flatMap((s) => s.forms.map((f) => ({ formSetId: s.id, formId: f.formId })));
      this.#favourites = forms.find((ref) => LIST.test(this.#title(ref, ''))) ?? null;
    }
    return this.#favourites;
  }

  openFavourites(): boolean {
    const ref = this.favouritesPage;
    if (!ref) return false;
    this.show(ref);
    return true;
  }

  /** Adds the focused setting to the favourites, or takes it out again. False when the board keeps no favourites. */
  toggleFavourite(title = 'Favorites'): boolean {
    const ref = this.favouritesPage;
    if (!ref) return false;
    const c = this.#controller();
    const row = c.focused;
    if (!row || !c.ref || !c.page || !row.selectable || row.kind === 'text' || row.kind === 'subtitle' || NUMBERED.test(row.prompt.trim())) return true;
    const memory = memoryOf(this.#ctx.session);
    const here = this.#group(c.page);
    if (here !== null) {
      const at = memory.favourites.findIndex((f) => f.key === row.key && (f.group ?? 0) === here);
      if (at >= 0) memory.favourites.splice(at, 1);
      c.refresh();
      return true;
    }
    const place = c.ref;
    const toggle = (group: number): void => {
      const f: Favourite = { ref: place, key: row.key, ...(group > 0 ? { group } : {}) };
      toggleFavourite(memory, f);
      c.refresh();
    };
    const lists = this.#ctx.session.page(ref).rows.filter((r) => NUMBERED.test(r.prompt.trim()));
    if (lists.length === 0) toggle(0);
    else c.choose(title, lists.map((r, i) => ({ value: i + 1, text: r.prompt.trim() })), null, (v) => toggle(Number(v)));
    return true;
  }

  // ----- windows

  chooseLanguage(title: string): void {
    const { session } = this.#ctx;
    this.#controller().choose(title, languageChoices(session), session.language, (v) => { session.language = String(v); this.#titles.clear(); this.#controller().refresh(); });
  }

  setClock(title: string): void {
    const { hardware } = this.#ctx;
    this.#controller().showClock(title, hardware.get().clockMs, (ms) => hardware.update((d) => { d.clockMs = ms; }));
  }

  /** False when the menus have no boot order. */
  bootMenu(title: string): boolean {
    const devices = this.finder.bootDevices();
    if (devices.length === 0) return false;
    this.#controller().choose(title, devices.map((text) => ({ value: text, text })), null, () => this.#ctx.request({ type: 'exit', saved: false }));
    return true;
  }

  // ----- pages and settings by name

  show(ref: FormRef): void {
    const c = this.#controller();
    const tab = c.tabs.findIndex((t) => t.formSetId === ref.formSetId && t.formId === ref.formId);
    if (tab >= 0) c.selectTab(tab); else if (c.ref?.formSetId !== ref.formSetId || c.ref.formId !== ref.formId) c.open(ref);
    this.#ctx.requestRedraw();
  }

  /** Opens the menu or submenu with this English name. */
  openNamed(name: RegExp): boolean {
    const list = this.#list();
    const tab = list.tabs.find((t) => name.test(plainText(list.englishTitle(t)).trim()));
    if (tab) { this.show({ formSetId: tab.formSetId, formId: tab.formId }); return true; }
    for (const { ref, page } of reachablePages(list)) {
      const row = page.rows.find((r) => r.kind === 'ref' && r.target && r.visible && !r.grayed && name.test(plainText(list.english(ref, r)).trim()));
      if (row?.target) { this.show(row.target); return true; }
    }
    return false;
  }

  /** Goes to the row with this English name, for functions that are rows of a menu. */
  goToRow(name: RegExp): boolean {
    const list = this.#list();
    for (const { ref, page } of reachablePages(list)) {
      const row = page.rows.find((r) => r.visible && r.selectable && name.test(plainText(list.english(ref, r)).trim()));
      if (row) { this.#controller().goTo(ref, row.key); return true; }
    }
    return false;
  }

  /** What the switch behind a button stands at: the number of the chosen entry, 0 for off, null without such a setting. */
  switchState(name: RegExp): number | null {
    const row = this.#switch(name);
    if (!row) return null;
    if (row.kind === 'checkbox') return row.value === true || row.value === 1 ? 1 : 0;
    return this.#on(row).findIndex((v) => v === row.value) + 1;
  }

  /** Turns the setting to its nth entry that is not "Disabled", or off when it stands there already. */
  flip(name: RegExp, n = 1): boolean {
    const row = this.#switch(name);
    if (!row || row.grayed) return false;
    const c = this.#controller();
    const now = this.switchState(name);
    const values = row.kind === 'checkbox' ? [true] : this.#on(row);
    const off = row.kind === 'checkbox' ? false : row.options?.find((o) => OFF.test(o.text.trim()))?.value;
    const value = now === n ? off : values[n - 1];
    if (value === undefined) return false;
    const r = this.#ctx.session.setValue(row.key, value);
    if (!r.ok) c.refuse(r.reason); else if (r.warning) c.warn(r.warning);
    c.refresh();
    this.#ctx.requestRedraw();
    return true;
  }

  #switch(name: RegExp): PageRow | null {
    const row = this.finder.row(name);
    return row && (row.kind === 'checkbox' || row.options?.some((o) => OFF.test(o.text.trim()))) ? row : null;
  }

  #on(row: PageRow): QuestionValue[] { return (row.options ?? []).filter((o) => !OFF.test(o.text.trim())).map((o) => o.value); }
}
