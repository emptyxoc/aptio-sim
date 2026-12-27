import type { FirmwareModel } from '@aptio/contracts';
import { COMPUTED } from './computed.ts';
import { compileFormat, RuleError } from './format.ts';
import type { Formatter } from './format.ts';
import { compilePattern, trustedPattern } from './pattern.ts';
import type { Matcher } from './pattern.ts';
import type { RowInfo } from './rows.ts';
import type { RowRule } from './rules.ts';

export interface CompiledRule {
  rule: RowRule;
  format: Formatter;
  /** Lower runs first. */
  rank: number;
  test(row: RowInfo): string[] | null;
}

export interface RuleProblem { id: string; message: string }

const MAX_RULES = 500;
const RANK: Record<RowRule['scope'], number> = { board: 1, vendor: 2, generic: 3 };
const TEXT_FIELDS = ['prompt', 'above', 'section', 'formTitle', 'below'] as const;
const PATH = /^[A-Za-z][\w$]*(?:\.[\w$ -]+){0,5}$/;

export type MatchFields = RowRule['match'];

/** Checks and compiles the match part. Returns the groups of a matching row, "" for an unused group. */
export function compileMatch(match: MatchFields, compile: (source: string) => Matcher): (row: RowInfo) => string[] | null {
  if (!match || typeof match !== 'object') throw new RuleError('A rule needs a match part.');
  const text = TEXT_FIELDS.flatMap((field) => {
    const source = match[field];
    if (source === undefined) return [];
    if (typeof source !== 'string') throw new RuleError(`match.${field} must be text.`);
    return [{ field, matcher: compile(source) }];
  });
  const exact = (['moduleGuid', 'formSetGuid'] as const).flatMap((field) => {
    const v = match[field];
    if (v === undefined) return [];
    if (typeof v !== 'string') throw new RuleError(`match.${field} must be text.`);
    return [[field, v.toUpperCase()] as const];
  });
  for (const field of ['formId', 'varOffset'] as const) {
    if (match[field] !== undefined && !Number.isInteger(match[field])) throw new RuleError(`match.${field} must be a whole number.`);
  }
  if (match.varStore !== undefined && typeof match.varStore !== 'string') throw new RuleError('match.varStore must be text.');
  if (text.length + exact.length === 0 && match.formId === undefined && match.varStore === undefined && match.varOffset === undefined) {
    throw new RuleError('A rule with an empty match would fit every row.');
  }
  return (row) => {
    for (const [field, v] of exact) if (row[field].toUpperCase() !== v) return null;
    if (match.formId !== undefined && row.formId !== match.formId) return null;
    if (match.varStore !== undefined && row.varStore !== match.varStore) return null;
    if (match.varOffset !== undefined && row.varOffset !== match.varOffset) return null;
    const groups: string[] = [];
    for (const { field, matcher } of text) {
      let hit: (string | undefined)[] | null = null;
      if (field === 'above') for (const p of row.above) { hit = matcher.exec(p); if (hit) break; }
      else hit = matcher.exec(row[field]);
      if (!hit) return null;
      for (const g of hit.slice(1)) groups.push(g ?? '');
    }
    return groups;
  };
}

export const fillGroups = (template: string, groups: readonly string[]): string =>
  template.replace(/\$([1-9])/g, (_, n: string) => groups[Number(n) - 1] ?? '');

function compileRule(rule: RowRule, rank: number, compile: (source: string) => Matcher): CompiledRule {
  if (!rule || typeof rule !== 'object') throw new RuleError('A rule must be an object.');
  if (!(rule.scope in RANK)) throw new RuleError('The scope of a rule is generic, vendor or board.');
  const value = rule.value;
  if (!value || typeof value !== 'object') throw new RuleError('A rule needs a value part.');
  if ('path' in value) {
    if (typeof value.path !== 'string' || !PATH.test(value.path)) throw new RuleError('A path looks like "voltages.vcore".');
  } else if (typeof value.computed !== 'string' || !Object.hasOwn(COMPUTED, value.computed.split(':')[0]!)) {
    throw new RuleError(`There is no computed value "${String((value as { computed?: unknown }).computed)}".`);
  }
  const specificity = Object.values(rule.match ?? {}).filter((v) => v !== undefined).length;
  return { rule, rank: rank * 100 - specificity, format: compileFormat(value.format ?? '{v}'), test: compileMatch(rule.match, compile) };
}

const key = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Rules that can apply to this firmware, best first. Broken rules are left out and reported. */
export function compileRules(
  model: Pick<FirmwareModel, 'identity' | 'interface'>, rules: readonly RowRule[], userRules: readonly RowRule[],
): { rules: CompiledRule[]; problems: RuleProblem[] } {
  const problems: RuleProblem[] = [];
  const out: CompiledRule[] = [];
  const board = key(model.identity.board.value ?? '');
  const add = (rule: RowRule, user: boolean): void => {
    try {
      const compiled = compileRule(rule, user ? 0 : RANK[rule.scope], user ? compilePattern : trustedPattern);
      if (rule.vendor !== undefined && rule.vendor !== model.interface.vendor) return;
      if (rule.family !== undefined && !(user ? compilePattern : trustedPattern)(rule.family).exec(model.interface.family)) return;
      if (rule.board !== undefined && (typeof rule.board !== 'string' || key(rule.board) !== board)) return;
      out.push(compiled);
    } catch (e) {
      problems.push({ id: String((rule as { id?: unknown } | null)?.id ?? '?').slice(0, 80), message: e instanceof Error ? e.message : String(e) });
    }
  };
  if (!Array.isArray(userRules)) problems.push({ id: '?', message: 'User rules must be a list.' });
  else {
    if (userRules.length > MAX_RULES) problems.push({ id: '?', message: `Only the first ${MAX_RULES} user rules are used.` });
    for (const r of userRules.slice(0, MAX_RULES)) add(r, true);
  }
  for (const r of rules) add(r, false);
  // Array.sort is stable: equal rules keep their written order.
  return { rules: out.sort((a, b) => a.rank - b.rank), problems };
}
