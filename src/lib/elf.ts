/* A complete x86-64 Linux executable, assembled by hand. It prints three lines
   and exits. No libc, no linker, no section headers: one ELF header, one program
   header, eight instructions, one string.

   This is the single source for every piece of "low-level" decoration on the
   site (binary panel, background hexdump, marquees, the terminal's ./xavier), so
   nothing on the page is random hex. If you edit it, run the bytes again: the
   panel's copy button gives a one-liner for any Linux shell. */

export type Region = 'ehdr' | 'phdr' | 'text' | 'data';

export interface Field {
  off: number;
  len: number;
  region: Region;
  name: string;
  value: string;
  note: string;
}

export interface Instruction {
  field: number; // index into `fields`
  addr: number;
  bytes: number[];
  text: string;
}

export const MESSAGE =
  'Xavier Ogay\nlow-level systems & security\nhttps://www.xavierogay.ch\n';

const BASE = 0x400000;
const EHDR = 64;
const PHDR = 56;
const TEXT = EHDR + PHDR;

const msg = Array.from(MESSAGE, (c) => c.charCodeAt(0));

/** Little-endian encoding of `value` on `len` bytes. */
const le = (value: number, len: number): number[] =>
  Array.from({ length: len }, (_, i) => Math.floor(value / 2 ** (8 * i)) & 0xff);

export const hex = (n: number, width = 0): string => n.toString(16).padStart(width, '0');
const addr = (n: number): string => `0x${hex(n)}`;

/* Instruction lengths are fixed, so the layout is known before encoding. */
const CODE_LEN = 5 + 2 + 7 + 5 + 2 + 5 + 2 + 2;
const MSG_OFF = TEXT + CODE_LEN;
const SIZE = MSG_OFF + msg.length;
const LEA_END = TEXT + 5 + 2 + 7;

const code: { bytes: number[]; text: string; note: string }[] = [
  { bytes: [0xb8, ...le(1, 4)], text: 'mov eax, 0x1', note: 'syscall number 1: write' },
  {
    bytes: [0x89, 0xc7],
    text: 'mov edi, eax',
    note: 'fd 1, stdout. Reusing eax takes 2 bytes instead of 5',
  },
  {
    bytes: [0x48, 0x8d, 0x35, ...le(MSG_OFF - LEA_END, 4)],
    text: `lea rsi, [rip+${addr(MSG_OFF - LEA_END)}]`,
    note: `buf, relative to the next instruction: ${addr(BASE + MSG_OFF)}`,
  },
  {
    bytes: [0xba, ...le(msg.length, 4)],
    text: `mov edx, ${addr(msg.length)}`,
    note: `count: ${msg.length} bytes`,
  },
  { bytes: [0x0f, 0x05], text: 'syscall', note: 'write(1, buf, count)' },
  { bytes: [0xb8, ...le(60, 4)], text: 'mov eax, 0x3c', note: 'syscall number 60: exit' },
  { bytes: [0x31, 0xff], text: 'xor edi, edi', note: 'status 0' },
  {
    bytes: [0x0f, 0x05],
    text: 'syscall',
    note: 'exit(0). Without it, the CPU would go on and execute the string',
  },
];

const bytes: number[] = [];
export const fields: Field[] = [];
export const instructions: Instruction[] = [];

const put = (region: Region, data: number[], name: string, value: string, note: string) => {
  fields.push({ off: bytes.length, len: data.length, region, name, value, note });
  bytes.push(...data);
};

/* ---------- ELF header ---------- */
put('ehdr', [0x7f, 0x45, 0x4c, 0x46], 'EI_MAG', '7f "ELF"', 'magic: the kernel refuses the file without it');
put('ehdr', [2], 'EI_CLASS', '2', '64-bit');
put('ehdr', [1], 'EI_DATA', '1', 'little-endian');
put('ehdr', [1], 'EI_VERSION', '1', 'the only version there is');
put('ehdr', [0], 'EI_OSABI', '0', 'System V');
put('ehdr', le(0, 8), 'EI_PAD', '0', 'ABI version, then padding. Nobody reads it, so people hide code here');
put('ehdr', le(2, 2), 'e_type', 'ET_EXEC', 'fixed-address executable, not PIE');
put('ehdr', le(62, 2), 'e_machine', '62', 'x86-64');
put('ehdr', le(1, 4), 'e_version', '1', 'same version again');
put('ehdr', le(BASE + TEXT, 8), 'e_entry', addr(BASE + TEXT), 'where rip points when the program starts');
put('ehdr', le(EHDR, 8), 'e_phoff', `${EHDR}`, 'the program header follows this one');
put('ehdr', le(0, 8), 'e_shoff', '0', 'no section headers: the loader never needs them, objdump -d does');
put('ehdr', le(0, 4), 'e_flags', '0', 'unused on x86-64');
put('ehdr', le(EHDR, 2), 'e_ehsize', `${EHDR}`, 'size of this header');
put('ehdr', le(PHDR, 2), 'e_phentsize', `${PHDR}`, 'size of one program header');
put('ehdr', le(1, 2), 'e_phnum', '1', 'a single segment');
put('ehdr', le(0, 2), 'e_shentsize', '0', 'no section headers');
put('ehdr', le(0, 2), 'e_shnum', '0', 'no section headers');
put('ehdr', le(0, 2), 'e_shstrndx', '0', 'no section names either');

/* ---------- program header ---------- */
put('phdr', le(1, 4), 'p_type', 'PT_LOAD', 'map this segment into memory');
put('phdr', le(5, 4), 'p_flags', 'R+X', 'readable and executable, never writable');
put('phdr', le(0, 8), 'p_offset', '0', 'start at byte 0, so the headers get mapped too');
put('phdr', le(BASE, 8), 'p_vaddr', addr(BASE), 'where it lands in memory');
put('phdr', le(BASE, 8), 'p_paddr', addr(BASE), 'physical address, ignored by Linux');
put('phdr', le(SIZE, 8), 'p_filesz', `${SIZE}`, 'the whole file');
put('phdr', le(SIZE, 8), 'p_memsz', `${SIZE}`, 'same as in the file: there is no .bss');
put('phdr', le(0x1000, 8), 'p_align', '0x1000', 'one page');

/* ---------- code, then the string ---------- */
for (const { bytes: b, text, note } of code) {
  instructions.push({ field: fields.length, addr: BASE + bytes.length, bytes: b, text });
  put('text', b, addr(BASE + bytes.length), text, note);
}
put('data', msg, addr(BASE + bytes.length), 'msg', `${msg.length} bytes of ASCII, handed to write() as is`);

if (bytes.length !== SIZE) throw new Error(`elf.ts: laid out ${SIZE} bytes, wrote ${bytes.length}`);

export const elf: readonly number[] = bytes;
export const entry = BASE + TEXT;

const printable = (b: number): string => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : '.');
export const ascii = (data: readonly number[]): string => data.map(printable).join('');
export const hexBytes = (data: readonly number[], sep = ' '): string =>
  data.map((b) => hex(b, 2)).join(sep);

/** The bytes in rows of `width`, with their file offset. */
export const rows = (width: number): { off: number; data: number[] }[] =>
  Array.from({ length: Math.ceil(bytes.length / width) }, (_, i) => ({
    off: i * width,
    data: bytes.slice(i * width, (i + 1) * width),
  }));

/** Same layout as `xxd xavier`. */
export const xxd = (): string =>
  rows(16)
    .map(({ off, data }) => {
      const pairs = Array.from({ length: 8 }, (_, i) => hexBytes(data.slice(i * 2, i * 2 + 2), ''));
      return `${hex(off, 8)}: ${pairs.join(' ').padEnd(39)}  ${ascii(data)}`;
    })
    .join('\n');

/** Rebuilds and runs the file from any Linux shell. */
export const runCommand = `echo ${hexBytes(bytes, '')} | xxd -r -p > xavier && chmod +x xavier && ./xavier`;
