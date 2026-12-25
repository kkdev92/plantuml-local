// A sequence page break may start with @. Its optional title must
// contain a letter, a number, a dot or an underscore (CommandNewpage).
const NEWPAGE = /^\s*@?newpage(?:\s*$|[\s:].*[\p{L}\p{N}_.])/iu;
// The sequence reader tries a message before a page title. Match the
// whole message: "newpage -> next topic" really does start a page.
const NEWPAGE_MESSAGE = /^\s*newpage[ \t\xa0]+(?:<<?--?|--?>>?)[ \t\xa0]*[\p{L}0-9_.@]+[ \t\xa0]*(?::.*)?$/iu;

/** Only a literal word or a concatenation can supply a break here. */
export const MAY_SUPPLY_PAGE = /newpage|\+/i;

/**
 * Read a sum of quoted strings and previously assigned values. The engine
 * still receives the original source. Limit the total text copied from
 * variables so a chain of doublings cannot grow exponentially here.
 */
class Replacements {
  private readonly values = new Map<string, string | number | null>();
  private readonly macros = new Map<string, { parameter: string; body: string }>();
  private mayHaveOtherNames = false;
  private remaining = 1024 * 1024;

  constructor(private readonly outer?: Replacements) {}

  /** Procedure bodies see globals and their own locals, but arguments
   * are evaluated where the procedure was called. */
  procedure(parameter: string, argument: string): Replacements {
    const local = new Replacements(this.outer ?? this);
    if (/^\$?[\p{L}_][\p{L}\p{N}_]*$/u.test(parameter)) {
      local.values.set(parameter, this.value(argument));
    }
    return local;
  }

  private lookup(name: string): string | number | null | undefined {
    const alternate = name.startsWith('$') ? name.slice(1) : '$' + name;
    for (const key of [name, alternate]) {
      if (this.values.has(key)) {
        return this.values.get(key);
      }
    }
    return this.outer?.lookup(name);
  }

  private value(expression: string): string | number | null {
    if (/^-?\d{1,9}$/.test(expression)) {
      return Number(expression);
    }
    if (/^\$?[\p{L}_][\p{L}\p{N}_]*$/u.test(expression)) {
      return this.lookup(expression) ?? null;
    }
    const term = /(?:"([^"]*)"|'([^']*)'|(\$?[\p{L}_][\p{L}\p{N}_]*))(?:[ \t]*\+[ \t]*|$)/uy;
    const parts: string[] = [];
    while (term.lastIndex < expression.length) {
      const found = term.exec(expression);
      if (found === null) {
        return null;
      }
      const name = found[3];
      if (name === undefined) {
        parts.push(found[1] ?? found[2] ?? '');
      } else {
        const value = this.lookup(name);
        if (typeof value !== 'string' || value.length > this.remaining) {
          return null;
        }
        this.remaining -= value.length;
        parts.push(value);
      }
    }
    return expression.endsWith('+') ? null : parts.join('');
  }

  /** Numeric zero is false. A quoted "0" is a non-empty string. */
  condition(test: string): boolean | undefined {
    const inside = test.startsWith('(') && test.endsWith(')') ? test.slice(1, -1).trim() : test;
    const comparison = /^([^\s=!<>]+)[ \t]*(==|!=|<=|>=|<|>)[ \t]*([^\s=!<>]+)$/.exec(inside);
    if (comparison !== null) {
      const left = this.lookup(comparison[1] ?? '') ?? this.value(comparison[1] ?? '');
      const right = this.lookup(comparison[3] ?? '') ?? this.value(comparison[3] ?? '');
      if (typeof left === 'number' && typeof right === 'number') {
        switch (comparison[2]) {
          case '==': return left === right;
          case '!=': return left !== right;
          case '<=': return left <= right;
          case '>=': return left >= right;
          case '<': return left < right;
          case '>': return left > right;
        }
      }
      return undefined;
    }
    const value = this.lookup(inside) ?? this.value(inside);
    return value === null ? undefined : Boolean(value);
  }

  defined(name: string): boolean | undefined {
    if (this.lookup(name) !== undefined || this.macros.has(name)) {
      return true;
    }
    // Files, functions and the engine itself can introduce names we did
    // not see. In doubt, keep checking both arms for a page break.
    if (this.outer !== undefined) {
      return this.outer.defined(name);
    }
    return !this.mayHaveOtherNames && /^\$?[\p{L}_][\p{L}\p{N}_]*$/u.test(name) ? false : undefined;
  }

  record(text: string): void {
    const assigned = /^![ \t]*(?:(?:local|global)[ \t]+)?(\$?[\p{L}_][\p{L}\p{N}_]*)[ \t]*(\??=)[ \t]*(.*)$/u.exec(text);
    if (assigned?.[1] !== undefined) {
      const name = assigned[1];
      // Even a value we cannot read prevents a later default assignment.
      if (assigned[2] !== '?=' || this.lookup(name) === undefined) {
        const scope = /^![ \t]*(local|global)[ \t]+/.exec(text)?.[1];
        const global = scope === 'global' ||
          (scope !== 'local' && !this.values.has(name) && this.outer?.values.has(name) === true);
        const target = global ? this.outer ?? this : this;
        target.values.set(name, this.value(assigned[3] ?? ''));
      }
      return;
    }
    const defined = /^!define[ \t]+([\p{L}_][\p{L}\p{N}_]*)(?:\(([^()]*)\))?(?:[ \t]+(.*))?$/u.exec(text);
    if (defined?.[1] !== undefined) {
      const body = defined[3] ?? '';
      if (defined[2] === undefined) {
        this.values.set(defined[1], body);
      } else {
        this.macros.set(defined[1], { parameter: defined[2].trim(), body });
      }
      return;
    }
    const removed = /^!undef[ \t]+(\S+)$/.exec(text)?.[1];
    if (removed !== undefined) {
      this.values.delete(removed);
    } else {
      this.mayHaveOtherNames = true;
    }
  }

  /** Substitute only the leading command, never a name in a label. */
  command(text: string): string {
    if (this.values.size === 0 && this.macros.size === 0 && this.outer === undefined) {
      return text;
    }
    const call = /^(\$?[\p{L}_][\p{L}\p{N}_]*)(?:\(([^(),]*)\))?(?=$|[\s:])/u.exec(text);
    if (call?.[1] === undefined) {
      return text;
    }
    const rest = text.slice(call[0].length);
    if (call[2] === undefined) {
      const value = this.values.has(call[1]) ? this.values.get(call[1]) : this.outer?.values.get(call[1]);
      // Avoid copying long, unrelated values for every use of a name.
      return typeof value === 'string' && /^\s*@?newpage/i.test(value) ? value + rest : text;
    }
    // A literal replacement with zero or one simple argument. Do not run
    // functions, expand calls recursively or substitute inside words.
    const macro = this.macros.get(call[1]) ?? this.outer?.macros.get(call[1]);
    const argument = call[2].trim();
    if (macro === undefined || (macro.parameter === '') !== (argument === '')) {
      return text;
    }
    const { body, parameter } = macro;
    if (body.length > this.remaining) {
      return text;
    }
    this.remaining -= body.length;
    if (parameter === '') {
      return body + rest;
    }
    let complete = true;
    const expanded = body.replace(/\$?[\p{L}_][\p{L}\p{N}_]*/gu, (word) => {
      if (word !== parameter) {
        return word;
      }
      if (this.remaining < argument.length) {
        complete = false;
        return word;
      }
      this.remaining -= argument.length;
      return argument;
    });
    return complete ? expanded + rest : text;
  }
}

interface Branch {
  /** The outer branch is inactive or an earlier arm definitely ran. */
  closed: boolean;
  active: boolean;
}

interface Procedure {
  parameter: string;
  lines: string[];
}

type Emit = (line: string, page: boolean) => void;

export class PageBreaks {
  private readonly names: Replacements;
  private readonly branches: Branch[] = [];
  private readonly procedures: Map<string, Procedure>;
  private body: string[] | undefined;
  private readonly budget: { remaining: number };
  private readonly depth: number;

  constructor(parent?: PageBreaks, parameter = '', argument = '') {
    this.names = parent?.names.procedure(parameter, argument) ?? new Replacements();
    this.procedures = parent?.procedures ?? new Map<string, Procedure>();
    this.budget = parent?.budget ?? { remaining: 1024 * 1024 };
    this.depth = parent === undefined ? 0 : parent.depth + 1;
  }

  /** Evaluate only simple conditions. Check both arms of an unknown one. */
  private directive(text: string): void {
    const outer = this.branches.at(-1);
    const found = /^!(if|ifdef|ifndef|elseif|else|endif)\b(.*)$/.exec(text);
    if (found === null) {
      if (outer?.active !== false) {
        this.names.record(text);
      }
      return;
    }
    const kind = found[1];
    if (kind === 'endif') {
      this.branches.pop();
      return;
    }
    if (kind !== 'else' && kind !== 'elseif') {
      this.branches.push({ closed: outer?.active === false, active: false });
    }
    const branch = this.branches.at(-1);
    if (branch !== undefined) {
      const expression = found[2]?.trim() ?? '';
      let test: boolean | undefined;
      if (kind === 'if' || kind === 'elseif') {
        test = this.names.condition(expression);
      } else if (kind === 'ifdef' || kind === 'ifndef') {
        const defined = this.procedures.has(expression) || this.names.defined(expression);
        test = defined === undefined ? undefined : defined === (kind === 'ifdef');
      }
      branch.active = !branch.closed && test !== false;
      branch.closed ||= kind === 'else' || test === true;
    }
  }

  /** Null for a skipped line. A skipped delimiter cannot open or close a note. */
  read(line: string, emit: Emit): boolean | null {
    const text = line.trim();
    if (this.body !== undefined) {
      if (/^!end[ \t]*procedure\b/.test(text)) {
        this.body = undefined;
      } else {
        this.body.push(text);
      }
      return null;
    }
    if (text.startsWith('!')) {
      const declaration = /^!(?:(?:unquoted|final)\s+)*procedure\s+(\$?[\p{L}_][\p{L}\p{N}_]*)\s*\(([^)]*)/u.exec(text);
      if (this.depth === 0 && declaration?.[1] !== undefined) {
        this.body = [];
        if (this.branches.at(-1)?.active !== false) {
          this.procedures.set(declaration[1], { lines: this.body, parameter: declaration[2]?.trim() ?? '' });
        }
        return false;
      }
      const comment = text.endsWith("'/") ? text.lastIndexOf("/'") : -1;
      this.directive(comment < 0 ? text : text.slice(0, comment).trimEnd());
      return false;
    }
    if (this.branches.at(-1)?.active === false) {
      return null;
    }
    // Pass the body through the same note and title handling as literal
    // lines. The diagnostics belong at the call, not at the declaration.
    if (this.procedures.size > 0) {
      const call = /^(\$?[\p{L}_][\p{L}\p{N}_]*)\s*\((.*)\)/u.exec(text);
      const proc = this.procedures.get(call?.[1] ?? '');
      if (proc !== undefined && this.depth < 16 && this.budget.remaining > 0) {
        const local = new PageBreaks(this, proc.parameter, call?.[2]?.trim() ?? '');
        for (const part of proc.lines) {
          // Cap both the text scanned and the number of emitted lines
          // across all calls, including repeated and recursive calls.
          this.budget.remaining -= part.length + 32;
          if (this.budget.remaining < 0) {
            break;
          }
          const page = local.read(part, emit);
          if (page !== null) {
            emit(part, page);
          }
        }
        return null;
      }
    }
    const command = this.names.command(text);
    return NEWPAGE.test(command) && !NEWPAGE_MESSAGE.test(command);
  }
}
