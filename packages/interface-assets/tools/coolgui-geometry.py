"""Reads layout constants out of Gigabyte's CoolGUIDxe module. Static reading only: nothing is executed.

    py -3.12 -P coolgui-geometry.py <CoolGUIDxe.efi> <out.json> [--text out.txt]

Needs capstone. The module draws in 1920 x 1080 design pixels and converts with two functions,
X(n) = n * screen width / 1920 and Y(n) = n * screen height / 1080. Positions are arguments of draw and
window calls, so the tool follows constants, stack slots and simple sums through each function and prints
the arguments of every known call. A value that is not constant stays symbolic, for example
"client.r - X(20)"; "?" means it could not be followed. Where two code paths meet with different values,
both are listed as {a|b}. Values changed inside a loop are marked "~" at the loop start.

Known calls come from the module's two interface tables: the table offset is stable between builds, the
addresses are not. The names are our own, given after reading the functions.
"""
import bisect
import collections
import hashlib
import json
import re
import struct
import sys

from capstone import CS_ARCH_X86, CS_MODE_64, Cs
from capstone.x86 import (X86_OP_IMM, X86_OP_MEM, X86_OP_REG, X86_REG_RIP)

MODULE_GUID = '3B87CD35-0D65-415E-8B35-0DDADA13F30E'

# Offsets in the main table (about 200 functions) and in the helper table (about 76 functions).
MAIN = {
    0x18: ('GetScreenSize', 2), 0x30: ('MessageLoop', 1), 0x38: ('SendMessage', 4), 0x40: ('PostMessage', 4),
    0xb0: ('CreateWindow', 10), 0xb8: ('DestroyWindow', 1), 0xc0: ('PostMessage2', 2), 0xd8: ('ShowWindow', 2),
    0xe0: ('IsVisible', 1), 0xe8: ('MoveWindow', 4), 0x138: ('SetFont', 2), 0x170: ('GetClientRect', 2),
    0x1b0: ('Invalidate', 3), 0x1f0: ('SetFocus', 1), 0x228: ('FindChild', 2), 0x238: ('GetContentRect', 2),
    0x240: ('GetContentRect2', 2), 0x308: ('GetPicture', 1), 0x2f8: ('GetPicture', 1), 0x320: ('CreateBitmap', 3),
    0x328: ('FreeBitmap', 1), 0x340: ('CopyBitmap', 2), 0x348: ('RotateBitmap', 3), 0x368: ('Blit', 10),
    0x370: ('Blit2', 10), 0x378: ('FillBitmap', 3), 0x388: ('LineBitmap', 7), 0x3a8: ('FrameBitmap', 4),
    0x3d0: ('DrawPictureEx', 8), 0x3d8: ('DrawPicture', 5), 0x3e0: ('StretchPictureEx', 11), 0x3e8: ('StretchPicture', 7),
    0x3f8: ('DrawLine', 6), 0x400: ('FrameRect', 3), 0x408: ('FillRect', 3), 0x410: ('FillRect2', 4),
    0x430: ('TextOut', 4), 0x438: ('TextOut2', 4), 0x440: ('TextOut3', 5), 0x490: ('StringById', 2),
    0x498: ('LoadString', 3), 0x4c0: ('SubclassClass', 4), 0x4d0: ('RegisterClass', 4), 0x4e0: ('SuperClass', 1),
    0x500: ('ClassData', 2), 0x510: ('CallSuper', 2), 0x520: ('FillThemeRect', 4), 0x5a0: ('MakeBrush', 3),
    0x5b0: ('SetBrushes', 3), 0x5d8: ('MessageBox', 4), 0x5f8: ('InitFont', 4), 0x600: ('TextSize', 3),
}
HELPER = {
    0x00: ('Alloc', 2), 0x08: ('Free', 1), 0x20: ('CopyMem', 3), 0x50: ('StrLen', 1), 0x58: ('StrCpyN', 3),
    0x60: ('StrCmp', 2), 0x138: ('SetRect', 5), 0x140: ('OffsetRect', 3), 0x148: ('InflateRect', 3),
    0x150: ('IntersectRect', 3), 0x158: ('UnionRect', 3), 0x170: ('RectWidth', 1), 0x178: ('RectHeight', 1),
    0x180: ('Center', 2), 0x198: ('Ticks', 0), 0x1d0: ('ScaleRect', 2), 0x1d8: ('X', 1), 0x1e0: ('Y', 1),
    0x1e8: ('UnscaleX', 1), 0x1f0: ('UnscaleY', 1),
}
THEME = {0x80: ('ThemeNotify', 1), 0x88: ('ThemeColour', 1), 0x90: ('ThemePictureId', 1), 0x98: ('ThemeStyle', 4),
         0xa0: ('ThemeMetric', 2), 0xa8: ('ThemeWindowRect', 2)}
QUIET = {'Alloc', 'Free', 'CopyMem', 'StrLen', 'StrCmp', 'Ticks', 'ClassData', 'SuperClass'}
WINDOW_ARGS = ('id', 'parent', 'x', 'y', 'w', 'h', 'text', 'style', 'class', 'extra')

REG64 = {}
for base, names in {
    'rax': 'eax ax al ah', 'rbx': 'ebx bx bl bh', 'rcx': 'ecx cx cl ch', 'rdx': 'edx dx dl dh', 'rsi': 'esi si sil',
    'rdi': 'edi di dil', 'rbp': 'ebp bp bpl', 'rsp': 'esp sp spl',
}.items():
    REG64[base] = (base, 8)
    for n in names.split():
        size = 4 if n[0] == 'e' else 1 if n[-1] in 'lh' else 2
        REG64[n] = (base, size)
for k in range(8, 16):
    for suffix, size in (('', 8), ('d', 4), ('w', 2), ('b', 1)):
        REG64[f'r{k}{suffix}'] = (f'r{k}', size)
VOLATILE = ('rax', 'rcx', 'rdx', 'r8', 'r9', 'r10', 'r11')


class V:
    """Constant plus weighted symbolic terms."""
    __slots__ = ('c', 't')

    def __init__(self, c=0, t=()):
        self.c = c
        self.t = tuple(sorted((k, v) for k, v in dict(t).items() if v))

    def __eq__(self, o):
        return isinstance(o, V) and self.c == o.c and self.t == o.t

    def __hash__(self):
        return hash((self.c, self.t))

    @property
    def const(self):
        return self.c if not self.t else None

    def add(self, o, k=1):
        t = dict(self.t)
        for n, v in o.t:
            t[n] = t.get(n, 0) + v * k
        return V(self.c + o.c * k, t)

    def mul(self, k):
        return V(self.c * k, {n: v * k for n, v in self.t})

    def stack(self):
        return self.c if self.t == (('SP', 1),) else None

    def __str__(self):
        c = self.c
        if not self.t:
            if 0xffff8000 <= c <= 0xffffffff:
                return str(c - (1 << 32))
            return hex(c) if c > 0xffff else str(c)
        s = ''
        for n, v in self.t:
            sign = '-' if v < 0 else '+'
            s += (f' {sign} ' if s else ('-' if v < 0 else '')) + (n if abs(v) == 1 else f'{abs(v)}*{n}')
        if c:
            s += f" {'-' if c < 0 else '+'} {abs(c)}"
        return s


def term(n):
    return V(0, {n: 1})


UNKNOWN = term('?')


def bad(v):
    return '?' in str(v)


class Image:
    def __init__(self, path):
        self.b = b = open(path, 'rb').read()
        pe = struct.unpack_from('<I', b, 0x3c)[0]
        count, opt = struct.unpack_from('<H', b, pe + 6)[0], struct.unpack_from('<H', b, pe + 20)[0]
        self.entry = struct.unpack_from('<I', b, pe + 40)[0]
        self.sections = []
        for i in range(count):
            o = pe + 24 + opt + 40 * i
            vs, va, rs, ro = struct.unpack_from('<4I', b, o + 8)
            self.sections.append((b[o:o + 8].rstrip(b'\0').decode('latin1'), va, vs, ro, rs))
        self.text = next(s for s in self.sections if s[0] == '.text')

    def off(self, rva):
        for _, va, _, ro, rs in self.sections:
            if va <= rva < va + rs:
                return ro + rva - va
        return None

    def is_code(self, rva):
        return self.text[1] <= rva < self.text[1] + self.text[2]

    def u32(self, rva):
        o = self.off(rva)
        return struct.unpack_from('<I', self.b, o)[0] if o is not None and o + 4 <= len(self.b) else None

    def u64(self, rva):
        o = self.off(rva)
        return struct.unpack_from('<Q', self.b, o)[0] if o is not None and o + 8 <= len(self.b) else None


def pointer_runs(img):
    runs = []
    for name, va, _, _, rs in img.sections:
        if name in ('.text', '.rsrc', '.reloc'):
            continue
        run = []
        for rva in range(va, va + rs - 7, 8):
            p = img.u64(rva)
            if p is not None and img.is_code(p):
                run.append(p)
                continue
            if len(run) >= 8:
                runs.append((rva - 8 * len(run), run))
            run = []
    return runs


def scale_functions(at, starts):
    """X and Y are recognised by their divisors: 1920 = magic 0x88888889 >> 10, 1080 = magic 0xF2B9D649 >> 10."""
    found = {}
    for s in starts:
        magics = set()
        for i in at(s, 16):
            if i.mnemonic == 'mov' and i.op_str.startswith('eax, 0x'):
                magics.add(int(i.op_str[5:], 16))
            if i.mnemonic == 'sar' and i.op_str.endswith('0xa'):
                if 0x88888889 in magics:
                    found.setdefault('X', s)
                if 0xf2b9d649 in magics:
                    found.setdefault('Y', s)
                break
            if i.mnemonic == 'ret':
                break
    return found


def english_strings(b):
    """String ids of the English HII string package (UEFI SIBT blocks)."""
    best = {}
    for m in re.finditer(rb'\x04..\x00\x00..\x00\x00', b, re.S):
        o = m.start() - 3
        if o < 0:
            continue
        length = int.from_bytes(b[o:o + 3], 'little')
        hdr, info = struct.unpack_from('<II', b, o + 4)
        if not (46 <= hdr < 256 and info == hdr and hdr < length and o + length <= len(b)):
            continue
        if b[o + 46:o + hdr].split(b'\0')[0] not in (b'en-US', b'en', b'eng'):
            continue
        out, p, sid, end = {}, o + info, 1, o + length
        while p < end:
            t = b[p]
            if t == 0x14:
                q = p + 1
                while q + 1 < end and b[q:q + 2] != b'\0\0':
                    q += 2
                out[sid] = b[p + 1:q].decode('utf-16le', 'replace')
                sid += 1
                p = q + 2
            elif t == 0x20:
                out[sid] = out.get(struct.unpack_from('<H', b, p + 1)[0], '')
                sid += 1
                p += 3
            elif t == 0x21:
                sid += struct.unpack_from('<H', b, p + 1)[0]
                p += 3
            elif t == 0x22:
                sid += b[p + 1]
                p += 2
            else:
                break
        if len(out) > len(best):
            best = out
    return best


class Walker:
    def __init__(self, img, ins, api, theme_ptr, strings):
        self.img, self.ins, self.api, self.theme_ptr, self.strings = img, ins, api, theme_ptr, strings
        self.addr = [i.address for i in ins]
        self.scale_calls = []

    # State: registers, stack slots (offset to entry rsp -> (size, value)), xmm registers.
    def run(self, start, end):
        lo, hi = bisect.bisect_left(self.addr, start), bisect.bisect_left(self.addr, end)
        body = self.ins[lo:hi]
        loops = {}
        for i in body:
            t = self.target(i)
            if t is not None and start <= t <= i.address and i.mnemonic.startswith('j'):
                loops[t] = max(loops.get(t, 0), i.address)
        regs = {'rcx': term('arg1'), 'rdx': term('arg2'), 'r8': term('arg3'), 'r9': term('arg4'), 'rsp': term('SP')}
        st = (regs, {40 + 8 * k: (8, term(f'arg{5 + k}')) for k in range(8)}, {})
        pending, events, live = {}, [], True
        for n, i in enumerate(body):
            if i.address in pending:
                st = self.merge(pending.pop(i.address) + ([st] if live else []))
                live = True
            elif not live:
                continue
            if i.address in loops:
                self.forget_loop(st, body[n:bisect.bisect_right(self.addr, loops[i.address]) - lo])
            live = self.step(st, i, events, pending, end)
        return events

    @staticmethod
    def merge(states):
        if len(states) == 1:
            return tuple(dict(p) for p in states[0])

        def join(vals):
            seen = []
            for v in vals:
                if v is None or v == UNKNOWN:
                    return UNKNOWN
                if v not in seen:
                    seen.append(v)
            if len(seen) == 1:
                return seen[0]
            text = '|'.join(str(v) for v in seen)
            if len(seen) > 3 or len(text) > 90 or '{' in text or any(v.stack() is not None for v in seen):
                return UNKNOWN
            return term('{' + text + '}')

        out = []
        for part in range(3):
            d = {}
            for k in set().union(*(s[part] for s in states)):
                vals = [s[part].get(k) for s in states]
                if part == 0:
                    d[k] = join(vals)
                elif None in vals:
                    continue
                elif part == 2:
                    if all(v == vals[0] for v in vals):
                        d[k] = vals[0]
                elif len({v[0] for v in vals}) == 1:
                    d[k] = (vals[0][0], join([v[1] for v in vals]))
            out.append(d)
        return tuple(out)

    def forget_loop(self, st, body):
        for i in body:
            if not i.id:
                continue
            for r in i.regs_access()[1]:
                name = REG64.get(i.reg_name(r))
                if name and name[0] != 'rsp' and name[0] in st[0] and st[0][name[0]].stack() is None:
                    st[0][name[0]] = term(f'~{name[0]}')
            for op in i.operands[:1]:
                if op.type == X86_OP_MEM and i.mnemonic not in ('cmp', 'test', 'call', 'push'):
                    a = self.address(st, i, op).stack()
                    if a is not None:
                        st[1].pop(a, None)

    @staticmethod
    def target(i):
        if i.id and (i.mnemonic[0] == 'j' or i.mnemonic == 'call') and i.operands and i.operands[0].type == X86_OP_IMM:
            return i.operands[0].imm
        return None

    @staticmethod
    def get(st, reg):
        n = REG64.get(reg)
        return st[0].get(n[0], UNKNOWN) if n else UNKNOWN

    @staticmethod
    def put(st, reg, v):
        n = REG64.get(reg)
        if not n:
            return
        if n[1] == 1 and v.const is None:
            v = UNKNOWN
        if n[1] <= 4 and v.const is not None:
            v = V(v.const & ((1 << (8 * n[1])) - 1))
        st[0][n[0]] = v

    def address(self, st, i, op):
        m = op.mem
        if m.base == X86_REG_RIP:
            return V(i.address + i.size + m.disp, {'@': 1})
        v = V(m.disp)
        if m.base:
            v = v.add(self.get(st, i.reg_name(m.base)))
        if m.index:
            v = v.add(self.get(st, i.reg_name(m.index)).mul(m.scale))
        return v

    def load(self, st, a, size):
        s = a.stack()
        if s is not None:
            hit = st[1].get(s)
            if hit and hit[0] >= size:
                return V(hit[1].const & ((1 << (8 * size)) - 1)) if hit[1].const is not None else hit[1]
            low, high = st[1].get(s), st[1].get(s + 4)
            if size == 8 and low and high:
                if low[1].const is not None and high[1].const is not None:
                    return V((low[1].const & 0xffffffff) | (high[1].const & 0xffffffff) << 32)
                return term(f'({low[1]}, {high[1]})')
            return UNKNOWN
        if a.t == (('@', 1),):
            if a.c == self.theme_ptr:
                return term('THEME')
            v = self.img.u64(a.c) if size == 8 else self.img.u32(a.c)
            if v and size in (4, 8):
                return term(f'data_{a.c:x}[{v if v < 0x10000 else hex(v)}]')
            return term(f'g_{a.c:x}')
        text = str(a)
        return term(f'[{text}]') if '?' not in text and len(text) < 80 else UNKNOWN

    @staticmethod
    def store(st, a, size, v):
        s = a.stack()
        if s is None:
            return
        for k in [k for k, (z, _) in st[1].items() if k < s + size and s < k + z]:
            del st[1][k]
        if size == 8 and v.const is not None:
            st[1][s] = (4, V(v.const & 0xffffffff))
            st[1][s + 4] = (4, V(v.const >> 32 & 0xffffffff))
        else:
            st[1][s] = (size, v)

    def value(self, st, i, op):
        if op.type == X86_OP_IMM:
            return V(op.imm & 0xffffffff if op.size == 4 else op.imm)
        if op.type == X86_OP_REG:
            return self.get(st, i.reg_name(op.reg))
        if op.type == X86_OP_MEM:
            return self.load(st, self.address(st, i, op), op.size)
        return UNKNOWN

    def assign(self, st, i, op, v):
        if op.type == X86_OP_REG:
            self.put(st, i.reg_name(op.reg), v)
        elif op.type == X86_OP_MEM:
            self.store(st, self.address(st, i, op), op.size, v)

    @staticmethod
    def signed(v):
        return V(v.c - (1 << 32)) if v.const is not None and 0x80000000 <= v.c <= 0xffffffff else v

    def step(self, st, i, events, pending, end):
        if not i.id:
            return True
        m, ops = i.mnemonic, i.operands
        if m in ('ret', 'int3'):
            return False
        if m[0] == 'j':
            t = self.target(i)
            if t is not None and i.address < t < end:
                pending.setdefault(t, []).append(tuple(dict(p) for p in st))
            if m == 'jmp':
                if t in self.api:
                    self.call(st, i, self.api[t], events, tail=True)
                return False
            return True
        if m == 'call':
            t = self.target(i)
            sig = self.api.get(t) if t is not None else None
            if t is None:
                x = re.fullmatch(r'\[THEME \+ (\d+)\]', str(self.value(st, i, ops[0])))
                sig = THEME.get(int(x.group(1))) if x else None
            self.call(st, i, sig, events, t)
            return True
        if m in ('mov', 'movabs', 'movzx', 'movsx', 'movsxd'):
            self.assign(st, i, ops[0], self.value(st, i, ops[1]))
        elif m == 'lea':
            self.assign(st, i, ops[0], self.address(st, i, ops[1]))
        elif m in ('add', 'sub'):
            v = self.value(st, i, ops[0]).add(self.signed(self.value(st, i, ops[1])), 1 if m == 'add' else -1)
            self.assign(st, i, ops[0], v)
        elif m in ('inc', 'dec'):
            self.assign(st, i, ops[0], self.value(st, i, ops[0]).add(V(1 if m == 'inc' else -1)))
        elif m == 'xor' and ops[0].type == ops[1].type == X86_OP_REG and ops[0].reg == ops[1].reg:
            self.assign(st, i, ops[0], V(0))
        elif m == 'or' and ops[1].type == X86_OP_IMM and ops[1].imm & 0xffffffff == 0xffffffff:
            self.assign(st, i, ops[0], V(0xffffffff))
        elif m == 'and' and ops[1].type == X86_OP_IMM and ops[1].imm == 0:
            self.assign(st, i, ops[0], V(0))
        elif m == 'shl' and len(ops) == 2 and ops[1].type == X86_OP_IMM and ops[1].imm < 16:
            self.assign(st, i, ops[0], self.value(st, i, ops[0]).mul(1 << ops[1].imm))
        elif m in ('shr', 'sar') and len(ops) == 2 and ops[1].type == X86_OP_IMM:
            v, k = self.value(st, i, ops[0]), 1 << (ops[1].imm & 31)
            shown = f'({v})/{k}'
            self.assign(st, i, ops[0], V(v.c // k) if v.const is not None else term(shown) if '?' not in shown and len(shown) < 90 else UNKNOWN)
        elif m == 'imul' and len(ops) == 3 and ops[2].type == X86_OP_IMM:
            self.assign(st, i, ops[0], self.value(st, i, ops[1]).mul(ops[2].imm))
        elif m == 'push':
            sp = self.get(st, 'rsp').add(V(-8))
            st[0]['rsp'] = sp
            self.store(st, sp, 8, self.value(st, i, ops[0]))
        elif m == 'pop':
            sp = self.get(st, 'rsp')
            self.assign(st, i, ops[0], self.load(st, sp, 8))
            st[0]['rsp'] = sp.add(V(8))
        elif m in ('movups', 'movdqu', 'movaps', 'movdqa'):
            self.move128(st, i, ops)
        elif m.startswith('cmov'):
            a, b = self.value(st, i, ops[0]), self.value(st, i, ops[1])
            text = f'{a}|{b}'
            if a != b:
                a = UNKNOWN if '?' in text or '{' in text or len(text) > 90 or a.stack() is not None or b.stack() is not None else term('{' + text + '}')
            self.assign(st, i, ops[0], a)
        elif m in ('cdq', 'cqo'):
            st[0]['rdx'] = UNKNOWN
        elif m not in ('cmp', 'test', 'nop', 'bt'):
            for op in ops[:1]:
                if not (op.type == X86_OP_REG and i.reg_name(op.reg) == 'rsp'):
                    self.assign(st, i, op, UNKNOWN)
            if m in ('mul', 'div', 'idiv', 'imul') and len(ops) == 1:
                st[0]['rax'] = st[0]['rdx'] = UNKNOWN
        return True

    def move128(self, st, i, ops):
        a, b = ops[0], ops[1]
        if a.type == X86_OP_REG and b.type == X86_OP_MEM:
            st[2][i.reg_name(a.reg)] = tuple(self.rect(st, self.address(st, i, b)))
        elif a.type == X86_OP_REG:
            st[2][i.reg_name(a.reg)] = st[2].get(i.reg_name(b.reg), (UNKNOWN,) * 4)
        elif a.type == X86_OP_MEM and b.type == X86_OP_REG:
            for k, v in enumerate(st[2].get(i.reg_name(b.reg), (UNKNOWN,) * 4)):
                self.store(st, self.address(st, i, a).add(V(4 * k)), 4, v)

    def rect(self, st, a):
        return [self.load(st, a.add(V(4 * k)), 4) for k in range(4)]

    def arg(self, st, n, tail=False):
        if n < 4:
            return st[0].get(('rcx', 'rdx', 'r8', 'r9')[n], UNKNOWN)
        a = st[0]['rsp'].add(V(0x20 + 8 * (n - 4) + (8 if tail else 0)))
        # The window class is a 16-bit argument, so its slot can be narrower than the others.
        hit = st[1].get(a.stack())
        return hit[1] if hit and hit[0] == 2 else self.load(st, a, 4)

    def show(self, st, v):
        if v.stack() is not None:
            r = self.rect(st, v)
            return '&stack' if all(x == UNKNOWN for x in r) else '&[' + ', '.join(str(x) for x in r) + ']'
        if v.t == (('@', 1),):
            o = self.img.off(v.c)
            w = re.match(rb'(?:[\x20-\x7e]\0){2,}', self.img.b[o:o + 120]) if o else None
            return f'L"{w.group().decode("utf-16le")}"' if w else f'@{v.c:x}'
        return str(v)

    def call(self, st, i, sig, events, target=None, tail=False):
        name, count = sig if sig else (None, 4)
        args = [self.arg(st, n, tail) for n in range(count)]
        result = term(f'r{i.address:x}')
        writes = []
        if name in ('X', 'Y'):
            v = self.signed(args[0])
            self.scale_calls.append((i.address, name, v.const, str(v)))
            shown = f'{name}({v})'
            result = V(0) if v.const == 0 else term(shown) if '?' not in shown and len(shown) < 120 else UNKNOWN
        elif name == 'ThemeColour':
            result = term(f'colour({args[0]})')
        elif name in ('GetPicture', 'ThemePictureId'):
            result = term(f'pic({hex(args[0].const) if args[0].const is not None else args[0]})')
        elif name == 'ThemeMetric':
            result = term(f'metric({args[0]}, {args[1]})')
        elif name == 'MakeBrush' and len(str(args[0])) < 60:
            result = term(f'brush({args[0]}, {args[1]})')
        elif name in ('RectWidth', 'RectHeight'):
            r = self.rect(st, args[0])
            k = 0 if name == 'RectWidth' else 1
            result = r[k + 2].add(r[k], -1) if UNKNOWN not in (r[k], r[k + 2]) else UNKNOWN
        elif name == 'Center':
            result = term(f'({args[0].add(args[1], -1)})/2') if UNKNOWN not in args else UNKNOWN

        if name in ('GetClientRect', 'GetContentRect', 'GetContentRect2', 'ThemeWindowRect'):
            tag = {'GetClientRect': 'client', 'ThemeWindowRect': f'themeRect{args[0]}'}.get(name, 'content')
            writes.append((args[1], [term(f'{tag}.{e}') for e in 'ltrb']))
        elif name == 'ScaleRect':
            q = [self.img.u32(args[1].c + 4 * k) or 0 for k in range(4)] if args[1].t == (('@', 1),) else None
            writes.append((args[0], [term(f'X({q[0]})'), term(f'Y({q[1]})'), term(f'X({q[0] + q[2]})'), term(f'Y({q[1] + q[3]})')] if q else [UNKNOWN] * 4))
        elif name == 'SetRect':
            writes.append((args[0], [args[1], args[2], args[1].add(args[3]), args[2].add(args[4])]))
        elif name in ('OffsetRect', 'InflateRect'):
            r, k = self.rect(st, args[0]), 1 if name == 'OffsetRect' else -1
            dx, dy = self.signed(args[1]), self.signed(args[2])
            writes.append((args[0], [r[0].add(dx, k), r[1].add(dy, k), r[2].add(dx), r[3].add(dy)]))
        elif name == 'TextSize':
            writes.append((args[2], [term(f'textW{i.address:x}'), term(f'textH{i.address:x}')]))
        elif name == 'GetScreenSize':
            writes += [(args[0], [term('screenW')]), (args[1], [term('screenH')])]
        elif name in ('IntersectRect', 'UnionRect'):
            writes.append((args[2], [UNKNOWN] * 4))
        elif sig is None:
            writes += [(a, [UNKNOWN] * 4) for a in args if a.stack() is not None]

        if name and name not in QUIET and name not in ('X', 'Y'):
            e = {'at': f'{i.address:x}', 'call': name}
            shown = [self.show(st, a) for a in args]
            if name == 'CreateWindow':
                e.update(zip(WINDOW_ARGS, shown))
            else:
                e['args'] = shown
            text = {'CreateWindow': 6, 'LoadString': 0, 'StringById': 0, 'TextOut': 3, 'TextOut2': 3, 'TextOut3': 3, 'TextSize': 0}.get(name)
            if text is not None and args[text].const in self.strings:
                e['string'] = self.strings[args[text].const]
            events.append(e)
        elif sig is None and target is not None:
            events.append({'at': f'{i.address:x}', 'call': f'sub_{target:x}', 'args': [self.show(st, a) for a in args]})
        for a, vals in writes:
            if a.stack() is not None:
                for k, v in enumerate(vals):
                    self.store(st, a.add(V(4 * k)), 4, v if '?' not in str(v) and len(str(v)) < 200 else UNKNOWN)
        for r in VOLATILE:
            st[0][r] = UNKNOWN
        for k in [k for k in st[2] if k[3:].isdigit() and int(k[3:]) < 6]:
            del st[2][k]
        st[0]['rax'] = result


def main():
    path, out = sys.argv[1], sys.argv[2]
    img = Image(path)
    md = Cs(CS_ARCH_X86, CS_MODE_64)
    md.detail = True
    md.skipdata = True
    _, va, vs, ro, rs = img.text
    ins = list(md.disasm(img.b[ro:ro + min(vs, rs)], va))
    addr = [i.address for i in ins]

    starts = {img.entry}
    votes = collections.Counter()
    for n, i in enumerate(ins):
        if not i.id:
            continue
        t = Walker.target(i)
        if t is not None and i.mnemonic == 'call':
            starts.add(t)
        elif i.mnemonic == 'lea' and i.operands[1].mem.base == X86_REG_RIP:
            starts.add(i.address + i.size + i.operands[1].mem.disp)
        elif i.mnemonic == 'mov' and re.fullmatch(r'rax, qword ptr \[r\w+ \+ 0x88\]', i.op_str):
            # The current theme is read from one global right before its colour function is fetched.
            for j in ins[max(0, n - 6):n]:
                if j.id and j.mnemonic == 'mov' and 'rip' in j.op_str and j.operands[1].type == X86_OP_MEM:
                    votes[j.address + j.size + j.operands[1].mem.disp] += 1
    theme_ptr = votes.most_common(1)[0][0] if votes else None
    runs = pointer_runs(img)
    for name, sva, _, _, srs in img.sections:
        if name not in ('.text', '.rsrc', '.reloc'):
            starts.update(p for p in (img.u64(r) for r in range(sva, sva + srs - 7, 8)) if p)
    known = set(addr)
    starts = sorted(s for s in starts if s in known)

    def at(s, n):
        k = bisect.bisect_left(addr, s)
        return ins[k:k + n]

    scale = scale_functions(at, starts)
    if set(scale) != {'X', 'Y'}:
        sys.exit(f'scale functions not found: {scale}')
    helper = next((r for r in runs if scale['X'] in r[1]), None)
    if helper is None or helper[1].index(scale['X']) * 8 != 0x1d8:
        sys.exit('helper table not found or shifted; the call names would be wrong')
    main_table = max(runs, key=lambda r: len(r[1]))
    api = {}
    for k, p in enumerate(main_table[1]):
        if 8 * k in MAIN:
            api.setdefault(p, MAIN[8 * k])
    for k, p in enumerate(helper[1]):
        if 8 * k in HELPER:
            api[p] = HELPER[8 * k]

    w = Walker(img, ins, api, theme_ptr, english_strings(img.b))
    functions = []
    for k, s in enumerate(starts):
        end = starts[k + 1] if k + 1 < len(starts) else va + vs
        before = len(w.scale_calls)
        events = w.run(s, end)
        calls = [{'at': f'{a:x}', 'axis': ax.lower(), 'value': c, **({} if c is not None else {'expr': e})} for a, ax, c, e in w.scale_calls[before:]]
        if events or calls:
            functions.append({'start': f'{s:x}', 'end': f'{end:x}', 'scale': calls, 'events': events})
    total = sum(1 for i in ins if Walker.target(i) in scale.values())
    constant = sum(1 for c in w.scale_calls if c[2] is not None)
    symbolic = sum(1 for c in w.scale_calls if c[2] is None and '?' not in c[3])
    stats = {'scaleCalls': total, 'reached': len(w.scale_calls), 'constant': constant, 'symbolic': symbolic, 'notFollowed': len(w.scale_calls) - constant - symbolic}
    with open(out, 'w', encoding='utf-8') as f:
        json.dump({
            'module': MODULE_GUID, 'sha256': hashlib.sha256(img.b).hexdigest(), 'design': [1920, 1080],
            'offsets': 'virtual addresses in the module, hexadecimal', 'scaleX': f"{scale['X']:x}", 'scaleY': f"{scale['Y']:x}",
            'stats': stats, 'functions': functions,
        }, f, indent=1, ensure_ascii=False)
    if '--text' in sys.argv:
        with open(sys.argv[sys.argv.index('--text') + 1], 'w', encoding='utf-8') as f:
            for fn in functions:
                f.write(f"\n== {fn['start']}-{fn['end']}\n")
                for e in fn['events']:
                    a = ', '.join(e['args']) if 'args' in e else ' '.join(f'{k}={e[k]}' for k in WINDOW_ARGS)
                    f.write(f"  {e['at']} {e['call']}({a})" + (f"  \"{e['string']}\"" if 'string' in e else '') + '\n')
    print(stats, 'functions', len(functions), 'theme pointer', hex(theme_ptr or 0), 'tables', len(main_table[1]), len(helper[1]), 'strings', len(w.strings))


main()
