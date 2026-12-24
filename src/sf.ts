// A minimal parser for RFC 9651 structured field Lists, enough for the
// RateLimit and RateLimit-Policy fields. Inner lists are rejected; byte
// sequences are kept as their base64 text.
//
// https://www.rfc-editor.org/rfc/rfc9651#section-4.2

/** @internal */
export interface SfBare {
  /** 'i' integer, 'd' decimal, 's' string, 't' token, 'b' bytes, '?' boolean */
  kind: 'i' | 'd' | 's' | 't' | 'b' | '?';
  i: number;
  s: string;
}

/** @internal */
export interface SfItem {
  value: string;
  params: Map<string, SfBare>;
}

/** @internal */
export function intParam(it: SfItem, k: string): number | undefined {
  const p = it.params.get(k);
  if (!p || p.kind !== 'i' || p.i < 0) return undefined;
  return p.i;
}

/** @internal */
export function strParam(it: SfItem, k: string): string | undefined {
  const p = it.params.get(k);
  if (!p || (p.kind !== 's' && p.kind !== 't')) return undefined;
  return p.s;
}

class Malformed extends Error {}

/** Parses a structured field List. Returns undefined if s is malformed. */
/** @internal */
export function parseSFList(s: string): SfItem[] | undefined {
  try {
    return new Parser(s).list();
  } catch (e) {
    if (e instanceof Malformed) return undefined;
    throw e;
  }
}

function fail(): never {
  throw new Malformed();
}

const isLcAlpha = (c: string) => c >= 'a' && c <= 'z';
const isAlpha = (c: string) => isLcAlpha(c) || (c >= 'A' && c <= 'Z');
const isDigit = (c: string) => c >= '0' && c <= '9';
const TCHAR_EXTRA = "!#$%&'*+-.^_`|~:/";
const isTChar = (c: string) => isAlpha(c) || isDigit(c) || TCHAR_EXTRA.includes(c);

class Parser {
  i = 0;
  constructor(readonly s: string) {}

  list(): SfItem[] {
    const s = this.s;
    this.skipSP();
    const out: SfItem[] = [];
    while (this.i < s.length) {
      out.push(this.item());
      this.skipOWS();
      if (this.i >= s.length) return out;
      if (s[this.i] !== ',') fail();
      this.i++;
      this.skipOWS();
      if (this.i >= s.length) fail(); // trailing comma
    }
    return out;
  }

  skipSP() {
    while (this.i < this.s.length && this.s[this.i] === ' ') this.i++;
  }

  skipOWS() {
    while (this.i < this.s.length && (this.s[this.i] === ' ' || this.s[this.i] === '\t')) this.i++;
  }

  item(): SfItem {
    const b = this.bare();
    // The draft only allows Tokens or Strings as list members.
    if (b.kind !== 's' && b.kind !== 't') fail();
    const it: SfItem = { value: b.s, params: new Map() };
    while (this.i < this.s.length && this.s[this.i] === ';') {
      this.i++;
      this.skipSP();
      const k = this.key();
      let v: SfBare = { kind: '?', i: 1, s: '' };
      if (this.i < this.s.length && this.s[this.i] === '=') {
        this.i++;
        v = this.bare();
      }
      it.params.set(k, v); // last one wins, per RFC 9651
    }
    return it;
  }

  key(): string {
    const s = this.s;
    const start = this.i;
    const c = s[this.i];
    if (c === undefined || (!isLcAlpha(c) && c !== '*')) fail();
    this.i++;
    while (this.i < s.length) {
      const d = s[this.i]!;
      if (isLcAlpha(d) || isDigit(d) || '_-.*'.includes(d)) {
        this.i++;
        continue;
      }
      break;
    }
    return s.slice(start, this.i);
  }

  bare(): SfBare {
    const s = this.s;
    const c = s[this.i];
    if (c === undefined) fail();
    if (c === '-' || isDigit(c)) return this.number();
    if (c === '"') return this.str();
    if (c === '*' || isAlpha(c)) return this.token();
    if (c === ':') return this.bytes();
    if (c === '?') {
      const n = s[this.i + 1];
      if (n === '0' || n === '1') {
        this.i += 2;
        return { kind: '?', i: n === '1' ? 1 : 0, s: '' };
      }
    }
    fail();
  }

  number(): SfBare {
    const s = this.s;
    const start = this.i;
    if (s[this.i] === '-') this.i++;
    let digits = 0;
    let dot = -1;
    while (this.i < s.length) {
      const c = s[this.i]!;
      if (isDigit(c)) {
        digits++;
        this.i++;
        continue;
      }
      if (c === '.' && dot < 0) {
        dot = digits;
        this.i++;
        continue;
      }
      break;
    }
    const num = s.slice(start, this.i);
    if (digits === 0) fail();
    if (dot < 0) {
      if (digits > 15) fail();
      return { kind: 'i', i: Number(num), s: '' };
    }
    if (dot === 0 || dot > 12 || digits - dot === 0 || digits - dot > 3) fail();
    return { kind: 'd', i: 0, s: num };
  }

  str(): SfBare {
    const s = this.s;
    this.i++; // opening quote
    let out = '';
    while (this.i < s.length) {
      const c = s[this.i]!;
      this.i++;
      if (c === '\\') {
        const n = s[this.i];
        if (n !== '"' && n !== '\\') fail();
        out += n;
        this.i++;
      } else if (c === '"') {
        return { kind: 's', i: 0, s: out };
      } else {
        const code = c.charCodeAt(0);
        if (code < 0x20 || code > 0x7e) fail();
        out += c;
      }
    }
    fail();
  }

  token(): SfBare {
    const s = this.s;
    const start = this.i;
    this.i++;
    while (this.i < s.length && isTChar(s[this.i]!)) this.i++;
    return { kind: 't', i: 0, s: s.slice(start, this.i) };
  }

  bytes(): SfBare {
    const s = this.s;
    this.i++;
    const start = this.i;
    while (this.i < s.length && s[this.i] !== ':') {
      const c = s[this.i]!;
      if (!(isAlpha(c) || isDigit(c) || c === '+' || c === '/' || c === '=')) fail();
      this.i++;
    }
    if (this.i >= s.length) fail();
    const v = s.slice(start, this.i);
    this.i++;
    return { kind: 'b', i: 0, s: v };
  }
}
