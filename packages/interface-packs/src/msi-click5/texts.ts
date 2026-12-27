import type { PageRow } from '@aptio/contracts';
import { SetupController, formatNumber, plainText } from '@aptio/renderer';
import type { ProgramTexts } from '../asus/sheets.ts';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const two = (n: unknown): string => String(Number(n ?? 0)).padStart(2, '0');

/** Questions and buttons of the program itself, in the words of the image. */
export function programTexts(texts: ProgramTexts): ConstructorParameters<typeof SetupController>[1]['texts'] {
  const t = (english: string): string => texts.find(english) ?? english;
  const keys = texts.search(/F1\s*:\s*General Help[^]*F10\s*:/);
  const withShot = keys.find((id) => /F12/.test(texts.english(id) ?? ''));
  return {
    yes: t('Yes'), no: t('No'), ok: t('Ok'), cancel: t('Cancel'),
    saveResetTitle: t('Save & Reset'), saveResetText: t('Save configuration and reset?'), saveExitText: t('Save configuration and exit?'),
    saveText: t('Save configuration?'), exitText: t('Quit without saving?'), discardText: t('Load Previous Values?'), previousText: t('Load Previous Values?'),
    optimizedText: t('Load Optimized Defaults?'), helpTitle: t('General Help'), helpText: texts.get(withShot ?? keys[0] ?? -1) ?? '',
  };
}

/** What stands in the value column, without brackets. The date being changed comes from the controller. */
export function rowValue(row: PageRow, c: SetupController, texts: ProgramTexts, weekday = true): string {
  const v = row.value;
  if ((row.kind === 'date' || row.kind === 'time') && Array.isArray(v) && v.length >= 3) {
    const parts = row.key === c.focused?.key && c.dateTime ? c.dateTime.parts : v;
    if (row.kind === 'time') return parts.slice(0, 3).map(two).join(':');
    const day = weekday ? `${DAYS[new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))).getUTCDay()] ?? ''} ` : '';
    return `${day}${two(parts[1])}/${two(parts[2])}/${parts[0]}`;
  }
  if (row.kind === 'checkbox' && !row.options?.length) return texts.find(v === true || v === 1 ? 'Enabled' : 'Disabled') ?? '';
  if (row.kind === 'numeric' && row.valueText === '' && typeof v === 'number') return formatNumber(v, row.question?.radix ?? 'dec');
  if (row.kind === 'orderedList' && Array.isArray(v)) return v.map((x) => row.options?.find((o) => o.value === x)?.text ?? String(x)).join(', ');
  return plainText(row.valueText).replaceAll('\n', ' ').replaceAll('%%', '%').trim();
}
