import type { FormRef, PageRow, QuestionValue } from '@aptio/contracts';
import { reachablePages } from './memory.ts';
import type { ProgramList } from './program-list.ts';

const BOOT = /^boot option #\s*(\d+)$/i;

/** Finds settings that windows outside the menus show too, by their English name, and remembers where they stand. */
export class SettingFinder {
  readonly #list: () => ProgramList;
  readonly #places = new Map<string, { ref: FormRef; key: string } | null>();
  #boot: FormRef | null | undefined;

  constructor(list: () => ProgramList) { this.#list = list; }

  row(name: RegExp): PageRow | null {
    const list = this.#list();
    const known = this.#places.get(name.source);
    if (known !== undefined) return known && (list.session.page(known.ref).rows.find((r) => r.key === known.key) ?? null);
    for (const { ref, page } of reachablePages(list)) {
      const row = page.rows.find((r) => r.visible && r.kind !== 'ref' && r.kind !== 'text' && r.kind !== 'subtitle' && name.test(list.english(ref, r).trim()));
      if (!row) continue;
      this.#places.set(name.source, { ref, key: row.key });
      return row;
    }
    this.#places.set(name.source, null);
    return null;
  }

  /** The rows "Boot Option #1", "#2" and so on. */
  bootRows(): PageRow[] {
    const list = this.#list();
    const rows = (ref: FormRef): PageRow[] => list.session.page(ref).rows.filter((r) => r.visible && r.options !== undefined && BOOT.test(r.prompt.trim()));
    if (this.#boot === undefined) this.#boot = reachablePages(list).find(({ ref }) => rows(ref).length > 0)?.ref ?? null;
    return this.#boot ? rows(this.#boot) : [];
  }

  /** Devices in boot order. Positions set to "Disabled" are left out. */
  bootOrder(): { row: PageRow; value: QuestionValue; text: string }[] {
    return this.bootRows().flatMap((row) => {
      const option = row.options!.find((o) => o.value === row.value);
      return !option || /^\[?disabled\]?$/i.test(option.text.trim()) ? [] : [{ row, value: option.value, text: option.text.trim() }];
    });
  }

  /** Every bootable device, in boot order first. */
  bootDevices(): string[] {
    const first = this.bootOrder().map((b) => b.text);
    const all = (this.bootRows()[0]?.options ?? []).map((o) => o.text.trim()).filter((t) => t !== '' && !/^\[?disabled\]?$/i.test(t));
    return [...new Set([...first, ...all])];
  }

  /** Moves the device at one place of the order to another. */
  moveBoot(from: number, to: number): void {
    const { session } = this.#list();
    const order = this.bootOrder();
    if (from === to || !order[from] || !order[to]) return;
    const values = order.map((b) => b.value);
    values.splice(to, 0, ...values.splice(from, 1));
    // Some setups swap two places when a device is chosen that already has one: setting them from the top ends in the same order.
    order.forEach(({ row }, i) => { if (session.getValue(row.key) !== values[i]) session.setValue(row.key, values[i]!); });
  }
}
