import type { Visibility } from '@aptio/contracts';

/** Set in every record that belongs to a form item; clear only in the unused filler records of type 0. */
const VISIBLE = 0x01;

/**
 * Low byte of the control flags, the byte AMI's tools call the access level.
 * Bits 3 (reset required), 5 (callback) and 6 (conditional default) repeat facts of the form and say nothing
 * about access. Values seen for the rest: 0x01 default, 0x05 user (only in a modified image). Others are unknown.
 */
export function accessOf(flags: number, moduleGuid: string, offset: number, section = 0): NonNullable<Visibility['access']> {
  return { raw: flags & 0xff, shown: (flags & VISIBLE) !== 0, origin: { tag: 'extracted', moduleGuid, offset: offset + 0x1c, ...(section ? { section } : {}) } };
}
