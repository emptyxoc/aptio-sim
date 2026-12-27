import type { OriginTag, PageRow, SceneRegion } from '@aptio/contracts';
import type { ReactNode } from 'react';
import { hex } from '../report/contents.ts';
import type { Simulation } from '../sim/simulation.ts';
import { ORIGINS, OriginTagLabel } from './common.tsx';

const ROLES: Record<SceneRegion['role'], string> = {
  tab: 'Tab', row: 'Setting', value: 'Value', button: 'Button', dialog: 'Dialog', help: 'Help text', picture: 'Picture', text: 'Text', region: 'Area',
};

/** Looks the row up on the pages that are reachable from the tabs' own list of forms. */
function findRow(simulation: Simulation, key: string): PageRow | null {
  const { model, session } = simulation;
  for (const fs of model.formSets) {
    if (!key.startsWith(fs.id)) continue;
    for (const form of fs.forms) {
      if (!form.items.some((i) => i.key === key)) continue;
      return session.page({ formSetId: fs.id, formId: form.formId }).rows.find((r) => r.key === key) ?? null;
    }
  }
  return null;
}

export function OriginsPanel({ simulation, region }: { simulation: Simulation; region: SceneRegion | null }): ReactNode {
  const row = region?.rowKey ? findRow(simulation, region.rowKey) : null;
  return (
    <div className="origins">
      <ul className="legend">
        {(Object.keys(ORIGINS) as OriginTag[]).map((tag) => <li key={tag}><OriginTagLabel tag={tag} /><span>{ORIGINS[tag].meaning}</span></li>)}
      </ul>
      {region === null ? <p className="muted">Point at a part of the BIOS picture to see where it comes from.</p> : (
        <dl className="origin-details">
          <div><dt>Element</dt><dd>{ROLES[region.role]}{region.label ? `: ${region.label}` : ''}</dd></div>
          {region.origin ? (
            <>
              <div><dt>Origin</dt><dd><OriginTagLabel tag={region.origin.tag} /></dd></div>
              {region.origin.rule ? <div><dt>Rule</dt><dd>{region.origin.rule}</dd></div> : null}
              {region.origin.moduleGuid ? <div><dt>Module</dt><dd><code>{region.origin.moduleGuid}</code></dd></div> : null}
              {region.origin.offset !== undefined ? <div><dt>Offset</dt><dd><code>{hex(region.origin.offset)}</code></dd></div> : null}
            </>
          ) : <div><dt>Origin</dt><dd>not recorded</dd></div>}
          {row ? <RowDetails row={row} /> : null}
        </dl>
      )}
    </div>
  );
}

function RowDetails({ row }: { row: PageRow }): ReactNode {
  return (
    <>
      <div><dt>Value</dt><dd><OriginTagLabel tag={row.valueOrigin.tag} />{row.unbound ? ' not linked to the virtual hardware' : ''}</dd></div>
      {row.question?.defaults ? <div><dt>Default from</dt><dd>{row.question.defaults.source}</dd></div> : null}
      {row.uncertain ? <div><dt>Note</dt><dd>A condition uses an unknown code, so it is not certain that the board shows this.</dd></div> : null}
      {row.hiddenReasons.length > 0 ? <div><dt>Hidden because</dt><dd><ul className="plain">{row.hiddenReasons.map((r, i) => <li key={i}>{r.text}</li>)}</ul></dd></div> : null}
    </>
  );
}
