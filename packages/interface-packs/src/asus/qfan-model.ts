import type { FormRef, HardwareState, Origin, PageRow, Question, QuestionValue, SetupSession } from '@aptio/contracts';
import { plainText } from '@aptio/renderer';
import type { ProgramTexts } from './sheets.ts';

export type FanProfile = 'standard' | 'silent' | 'turbo' | 'full' | 'manual';
export interface CurvePoint { t: number; duty: number }
/** The curves the board itself has for a fan. */
export type FanCurves = Record<'standard' | 'silent' | 'turbo', CurvePoint[]> & { origin: Origin };

/** One fan as the Q-Fan forms of the image describe it. */
export interface BoardFan {
  /** Name on the page, e.g. "CHA_FAN1": a text of the setup program where one fits, else the one of the form. */
  name: string;
  /** Number of the name in the setup program, which lists the fans in the order of the page. */
  order: number;
  form: FormRef;
  control: PageRow;
  profile: { row: PageRow; values: Partial<Record<FanProfile, QuestionValue>> } | null;
  stop: { row: PageRow | null; keys: string[] };
  /** Visible lists besides profile and fan stop, in form order. */
  settings: PageRow[];
  /** Questions of the hand-made curve, from cold to hot. Some points have several questions for the same thing. */
  points: { t: Question[]; duty: Question[] }[];
  /** Which of several stored hand-made curves is in use. */
  bank: PageRow | null;
  curves: FanCurves | null;
}

const PROFILES: [FanProfile, RegExp][] = [['standard', /^standard$/i], ['silent', /^silent$/i], ['turbo', /^turbo$/i], ['full', /^full ?speed$/i], ['manual', /^manual$/i]];
export const profileOf = (english: string): FanProfile | null => PROFILES.find(([, re]) => re.test(english.trim()))?.[0] ?? null;

const HEAD = /^(.+?)\s+(?:Q-?Fan\s+)?Control$/i;

/** "Chassis Fan 1P2", "CHA_FAN1P2" and "CHA1 FAN" become comparable: number last, short words. */
function plainName(name: string): string {
  const s = name.toUpperCase().replace(/[\s_+]/g, '')
    .replace('CHASSIS', 'CHA').replace('EXTENSION', 'EXT').replace('EXTRAFLOW', 'EF').replace('HIGHAMP', 'HAMP').replace('WATERPUMP', 'WPUMP').replace('HEATSINK', 'HS').replace(/^CPU$/, 'CPUFAN');
  return s.replace(/^([A-Z]+)(\d+)(FAN|PUMP)$/, '$1$3$2');
}

/**
 * Fans have no list of their own in the image: each is a run of questions in the fan forms that starts
 * with "... Q-Fan Control". The setup program holds the short names of all fans it knows.
 */
export function readFans(session: SetupSession, texts: ProgramTexts): BoardFan[] {
  const { model } = session;
  const names = new Map<string, number>();
  for (const id of texts.search(/^\s*[A-Z0-9_+ ]*(FAN|PUMP)[A-Z0-9_+ ]*$/)) {
    const key = plainName(texts.english(id)!);
    if (!names.has(key)) names.set(key, id);
  }
  const home = session.tabs()[0]?.formSetId.split('/')[0];
  const fans: BoardFan[] = [];
  const seen = new Set<string>();
  for (const set of model.formSets) {
    if (home !== undefined && set.id.split('/')[0] !== home) continue;
    const table = model.stringTables.find((t) => t.id === set.stringTableId);
    const language = Object.keys(table?.languages ?? {}).find((l) => /^en/i.test(l)) ?? '';
    const en = (id: number): string => (table?.languages[language]?.[id] ?? '').trim();
    for (const f of set.forms) {
      if (!f.items.some((i) => i.kind === 'oneOf' && /fan.*profile$|q-?fan control$/i.test(en(i.promptId)))) continue;
      const form = { formSetId: set.id, formId: f.formId };
      let rows: Map<string, PageRow> | null = null;
      const heads = f.items.flatMap((i, at) => (i.kind === 'oneOf' && HEAD.test(en(i.promptId)) ? [at] : []));
      heads.forEach((at, n) => {
        const items = f.items.slice(at, heads[n + 1] ?? f.items.length);
        if (!items.some((i) => i.kind === 'numeric' && /duty/i.test(en(i.promptId)))) return;
        rows ??= new Map(session.page(form).rows.filter((r) => r.visible).map((r) => [r.key, r]));
        const control = rows.get(items[0]!.key);
        const long = HEAD.exec(en(items[0]!.promptId))![1]!;
        const key = plainName(long);
        if (!control || seen.has(key)) return;
        seen.add(key);
        const known = names.get(key);
        const shown = items.flatMap((i) => rows!.get(i.key) ?? []);
        const row = (re: RegExp): PageRow | null => shown.find((r) => r.kind === 'oneOf' && re.test(en(r.question?.promptId ?? 0))) ?? null;
        const profile = row(/profile$/i);
        const bank = row(/^select .*profile$/i);
        const own = profile === bank ? null : profile;
        const values: Partial<Record<FanProfile, QuestionValue>> = {};
        for (const o of own?.question?.options ?? []) {
          const p = profileOf(en(o.textId));
          if (p) values[p] = o.value;
        }
        const numbers = (re: RegExp): Question[][] => {
          const byName = new Map<string, Question[]>();
          for (const i of items) if (i.kind === 'numeric' && re.test(en(i.promptId))) byName.set(en(i.promptId), [...(byName.get(en(i.promptId)) ?? []), i as Question]);
          return [...byName.values()].reverse();
        };
        const t = numbers(/temperature/i);
        const duty = numbers(/duty/i);
        fans.push({
          name: plainText(known === undefined ? long : texts.get(known) ?? long).trim(), order: known ?? 1e6, form, control, bank,
          profile: own ? { row: own, values } : null,
          stop: { row: row(/fan stop$/i), keys: items.filter((i) => i.kind === 'oneOf' && /fan stop$/i.test(en(i.promptId))).map((i) => i.key) },
          settings: shown.filter((r) => r.kind === 'oneOf' && r !== own && r !== bank && !/fan stop$/i.test(en(r.question?.promptId ?? 0))),
          points: t.length === duty.length ? t.map((x, i) => ({ t: x, duty: duty[i]! })) : [],
          curves: null,
        });
      });
    }
  }
  const tables = curveTables(session);
  for (const fan of fans) fan.curves = curvesOf(fan, tables, (id) => texts.english(id) ?? '');
  return fans.sort((a, b) => a.order - b.order);
}

interface CurveTables { silent: CurvePoint[][]; turbo: CurvePoint[][]; standard: CurvePoint[][]; origin: Origin }

/** The first three tables of the Setup driver (fan-curves.ts in interface-assets): Silent, Turbo, Standard. */
function curveTables(session: SetupSession): CurveTables | null {
  const runs = session.model.resources.geometry.filter((g) => g.page === 'asus/fan-curves')
    .map((g) => ({ origin: g.origin, lines: (g.text ?? '').split(';').map((l) => l.split(' ').map((p) => p.split(',').map(Number)).map(([t, duty]) => ({ t: t!, duty: duty! }))) }));
  // All tables have a line for the same fans. Some follow each other without a gap.
  const size = Math.min(...runs.map((r) => r.lines.length));
  const parts = runs.flatMap((r) => (r.lines.length % size === 0 ? Array.from({ length: r.lines.length / size }, (_, i) => ({ origin: r.origin, lines: r.lines.slice(i * size, (i + 1) * size) })) : [r]));
  const [silent, turbo, standard] = parts;
  return silent && turbo && standard ? { silent: silent.lines, turbo: turbo.lines, standard: standard.lines, origin: standard.origin } : null;
}

/** The line of a fan: the one whose standard curve is the stored default, else one for a fan or a pump. */
function curvesOf(fan: BoardFan, tables: CurveTables | null, english: (id: number) => string): FanCurves | null {
  const first = (q: Question[] | undefined): number => Number(q?.[0]?.defaults.standard ?? -1);
  const own = fan.control.question?.options?.find((o) => o.value === fan.control.value);
  const dc = /^DC/i.test(own ? english(own.textId) : fan.control.valueText) ? 1 : 0;
  const count = fan.points.length;
  if (tables) {
    const start = { t: first(fan.points[0]?.t), duty: first(fan.points[0]?.duty) };
    const at = tables.standard.findIndex((l, i) => i % 2 === 0 && count === l.length && l.every((p, k) => p.t === first(fan.points[k]?.t) && p.duty === first(fan.points[k]?.duty)));
    const near = at >= 0 ? at : tables.standard.findIndex((l, i) => i % 2 === 0 && (/PUMP/i.test(fan.name) ? l[0]!.duty >= 60 : l[0]!.duty === Math.max(20, Math.min(start.duty, 20))));
    const pick = (t: CurvePoint[][]): CurvePoint[] | undefined => t[near + dc]?.slice(0, count);
    const [standard, silent, turbo] = [pick(tables.standard), pick(tables.silent), pick(tables.turbo)];
    if (near >= 0 && standard && silent && turbo) return { standard, silent, turbo, origin: at >= 0 ? tables.origin : { ...tables.origin, tag: 'inferred', rule: 'asus-fan-curve-line' } };
  }
  return count === 3 ? { ...OLD_CURVES[dc], origin: CURVE_ORIGIN } : null;
}

export interface TuningTexts { title: string; question: string; result: string }

/** Title, question and closing message of "Q-Fan Tuning", as the forms hold them. Null when a board has no such function. */
export function tuningTexts(session: SetupSession, texts: ProgramTexts): TuningTexts | null {
  const { model } = session;
  const own = model.formSets.find((s) => s.id === model.rootMenu[0]?.formSetId)?.stringTableId;
  for (const table of [...model.stringTables].sort((a, b) => Number(b.id === own) - Number(a.id === own))) {
    const english = table.languages[Object.keys(table.languages).find((l) => /^en/i.test(l)) ?? ''] ?? {};
    const local = table.languages[session.language] ?? {};
    const find = (re: RegExp): string | null => Object.keys(english).find((id) => re.test(english[Number(id)]!.trim())) ?? null;
    const [title, question, result] = [find(/^q-?fan tuning$/i), find(/^click ok button to detect the lowest speed/i), find(/^the minimum duty cycle \(%\) of each fan has changed/i)];
    if (title === null || question === null) continue;
    const text = (id: string): string => plainText(local[Number(id)] || english[Number(id)]!);
    return { title: text(title), question: text(question), result: result === null ? '' : fillResult(session, texts, plainText(english[Number(result)]!), text(result)) };
  }
  return null;
}

/** The lines end in "old -> new". The simulated fans already start at the stored minimum, so both are the same. */
function fillResult(session: SetupSession, texts: ProgramTexts, english: string, local: string): string {
  const fans = new Map(readFans(session, texts).map((f) => [plainName(f.name), f]));
  const names = english.split(/\r?\n/);
  return local.split(/\r?\n/).map((line, i) => {
    const name = /^(.+?)\s+min\. duty/i.exec(names[i] ?? '')?.[1];
    const point = name === undefined ? undefined : fans.get(plainName(name))?.points[0]?.duty[0];
    const value = point ? String(session.getValue(point.key)) : 'N/A';
    return line.replace(/(\d+|N\/A)\s*->\s*(\d+|N\/A)/, () => `${value} -> ${value}`);
  }).join('\n');
}

const curve = (...p: [number, number][]): CurvePoint[] => p.map(([t, duty]) => ({ t, duty }));
/**
 * Boards with 3 points give their curves to the fan controller as lists of registers. The numbers are the same in the lists of the
 * Maximus VI Hero, Maximus VII Impact (Setup driver 3b3d0 on), Z97-A (36cd0 on) and Z170-Deluxe and in the tables of the B560M-A and
 * B660M-A, so they are used for all boards between them. First PWM, then DC.
 */
const OLD_CURVES = [
  { standard: curve([20, 20], [65, 70], [70, 100]), silent: curve([20, 20], [70, 70], [75, 100]), turbo: curve([20, 20], [55, 70], [60, 100]) },
  { standard: curve([30, 60], [70, 100], [70, 100]), silent: curve([30, 60], [75, 100], [75, 100]), turbo: curve([30, 60], [60, 100], [60, 100]) },
] as const;

/** For curves that do not come from the image itself. */
export const CURVE_ORIGIN: Origin = { tag: 'inferred', rule: 'asus-fan-profile-curve' };

/** Without curves of the board itself every profile shows the stored one. */
export function profileCurve(profile: Exclude<FanProfile, 'manual'>, stored: CurvePoint[], curves: FanCurves | null): CurvePoint[] {
  if (profile === 'full') return (curves?.standard ?? stored).map((p) => ({ t: p.t, duty: 100 }));
  return curves?.[profile] ?? stored;
}

/** The connected fan behind a name, by kind and number. */
export function headerOf(hardware: HardwareState, fan: BoardFan): HardwareState['cooling'][number] | null {
  const key = plainName(fan.name);
  const kind = /PUMP/.test(key) ? 'pump' : /^CPU/.test(key) ? 'cpu' : 'chassis';
  const of = hardware.cooling.filter((h) => h.kind === kind);
  const n = kind === 'chassis' ? Number(/^CHAFAN(\d*)$/.exec(key)?.[1] || (key === 'CHAFAN' ? 1 : NaN)) : 1;
  return of[n - 1] ?? null;
}

/** Degrees of a sensor by the English name the fan forms give it. */
export function degreesOf(hardware: HardwareState, english: string): number | null {
  const name = english.trim();
  const id = /^cpu( package)?$/i.test(name) ? 'cpu' : /^mother ?board$/i.test(name) ? 'board' : /^vrm$/i.test(name) ? 'vrm' : /^(chipset|pch)$/i.test(name) ? 'chipset' : null;
  const value = id === null ? undefined : hardware.temperatures[id];
  return value === undefined ? null : Math.round(value);
}
