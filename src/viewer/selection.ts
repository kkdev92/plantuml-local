import { lineBreaks, splitLines } from '../core/lines';
import { findFileDiagrams, type PlantUmlBlock } from '../document/blocks';
import { sameBlocks, type BlockText } from '../document/same-blocks';

export interface TextChange {
  rangeOffset: number;
  rangeLength: number;
  text: string;
}

type Anchor =
  | { kind: 'id'; name: string }
  | { kind: 'line'; offset: number; raw: string }
  | { kind: 'document' };

interface Visit {
  anchor: Anchor;
  key: string;
  index: number;
}

/** The text of a line, without the line break that {@link splitLines} ends it at. */
function withoutLineBreak(line: string): string {
  return line.replace(/(?:\r\n|\r|\n)$/, '');
}

/** What tells `diagram` from the others where its anchor does not. */
function asBlock({ source, name, nameBasis }: PlantUmlBlock): BlockText {
  return { text: source, name: nameBasis === 'explicit-id' ? name : null };
}

/** The lines of `diagram` under its `@start…` line. */
function bodyOf(diagram: PlantUmlBlock): string {
  return diagram.hasOpeningLine === true ? splitLines(diagram.source).slice(1).join('\n') : diagram.source;
}

/**
 * Which diagram of a file its viewer shows, and which it showed before, each
 * followed through the changes of the file: by its ID, or else by its opening
 * line through the edits VS Code tells of. Where that says nothing, as of a
 * file closed and opened again, of its opening line itself being edited, or of
 * an ID being renamed, it is known by its text or by the diagrams around it. A
 * diagram that can be told by none of these is given up, for the reader to
 * choose again, rather than taken for another.
 */
export class ViewerSelection {
  text = '';
  diagrams: PlantUmlBlock[] = [];
  revision = 0;
  current: Visit | undefined;
  waiting = true;
  private visits: Visit[] = [];
  private offsets: number[] = [];
  private nextKey = 0;
  /**
   * The diagram shown until it was nowhere in the file, to be shown again once
   * it is back, as after an undo: what it held under its opening line, and
   * whether it was the only one.
   */
  private missing: { visit: Visit; body: string; alone: boolean } | undefined;

  constructor(private readonly fileName: string) {}

  /**
   * Replays changes in delivery order, then verifies every surviving anchor
   * against the parser. `replaced` is for a text that did not come from the
   * one before by `changes`, such as that of a file opened again.
   */
  read(text: string, changes?: readonly TextChange[], replaced = false): void {
    if (text === this.text && changes === undefined && !replaced) {
      return;
    }
    const before = this.diagrams;
    const places = new Map(this.visits.map((visit) => [visit, visit.index]));
    let replay = this.text;
    let verified = !replaced && changes !== undefined;
    if (verified && changes !== undefined) {
      for (const { rangeOffset: start, rangeLength: length, text: inserted } of changes) {
        const end = start + length;
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(length) || start < 0 || length < 0 || end > replay.length) {
          verified = false;
          break;
        }
        for (const visit of this.visits) {
          const a = visit.anchor;
          if (a.kind !== 'line' || visit.index < 0) {
            continue;
          }
          if (end <= a.offset) {
            a.offset += inserted.length - length;
          } else if (start < a.offset + withoutLineBreak(a.raw).length) {
            // The edit reaches the line's own text. One that starts at its
            // line break, as Enter at its end does, leaves the text alone;
            // the check against the parser below still needs the same line,
            // line break included, where it was.
            visit.index = -1;
          }
        }
        replay = replay.slice(0, start) + inserted + replay.slice(end);
      }
    }
    verified &&= replay === text;
    this.text = text;
    this.revision++;
    this.diagrams = findFileDiagrams(text, this.fileName);
    const breaks = lineBreaks(text);
    let offset = 0;
    this.offsets = splitLines(text).map((line, i) => {
      const result = offset;
      offset += line.length + (breaks[i]?.length ?? 0);
      return result;
    });
    for (const visit of this.visits) {
      const a = visit.anchor;
      if (a.kind === 'id') {
        visit.index = this.uniqueId(a.name);
      } else if (a.kind === 'document') {
        visit.index = !replaced && this.diagrams[0]?.hasOpeningLine === false ? 0 : -1;
      } else if (verified && visit.index >= 0) {
        visit.index = this.diagrams.findIndex(d => d.hasOpeningLine === true && this.offsets[d.openLine] === a.offset && this.line(d) === a.raw);
      } else {
        visit.index = -1;
      }
    }
    if (this.visits.some(({ index }) => index < 0)) {
      const was = sameBlocks(before.map(asBlock), this.diagrams.map(asBlock));
      const told = new Set(this.visits.map(({ index }) => index));
      for (const visit of this.visits) {
        const index = visit.index < 0 ? was.indexOf(places.get(visit) ?? -1) : -1;
        if (index >= 0 && !told.has(index)) {
          told.add(index);
          visit.index = index;
          visit.anchor = this.anchorOf(index);
        }
      }
      this.visits = this.visits.filter(({ index }) => index >= 0);
    }
    if (this.current && !this.visits.includes(this.current)) {
      const diagram = before[places.get(this.current) ?? -1];
      this.missing = diagram && { visit: this.current, body: bodyOf(diagram), alone: before.length === 1 };
      this.current = undefined;
    }
    this.findMissing();
    if (this.waiting && this.diagrams.length) {
      this.choose(0);
    }
  }

  /** Shows the diagram that was nowhere in the file again, if it is back. */
  private findMissing(): void {
    if (this.missing === undefined) {
      return;
    }
    const { visit, body, alone } = this.missing;
    const same = this.diagrams.flatMap((diagram, index) => (bodyOf(diagram) === body ? [index] : []));
    const index = alone && this.diagrams.length === 1 ? 0 : same.length === 1 ? same[0] : undefined;
    if (index !== undefined) {
      visit.index = index;
      visit.anchor = this.anchorOf(index);
      this.show(visit);
    }
  }

  /** What tells the diagram at `index` from the others while the file is edited. */
  private anchorOf(index: number): Anchor {
    const d = this.diagrams[index]!;
    if (d.nameBasis === 'explicit-id' && d.name !== null && this.uniqueId(d.name) === index) {
      return { kind: 'id', name: d.name };
    }
    return d.hasOpeningLine === true ? { kind: 'line', offset: this.offsets[d.openLine]!, raw: this.line(d) } : { kind: 'document' };
  }

  private show(visit: Visit): void {
    this.missing = undefined;
    this.visits = [...this.visits.filter(v => v !== visit && v.index !== visit.index).slice(-199), visit];
    this.current = visit;
  }

  private line(d: PlantUmlBlock): string {
    return this.text.slice(this.offsets[d.openLine], this.offsets[d.openLine + 1] ?? this.text.length);
  }

  private uniqueId(name: string): number {
    const matches = this.diagrams.filter(d => d.nameBasis === 'explicit-id' && d.name === name);
    return matches.length === 1 ? this.diagrams.indexOf(matches[0]!) : -1;
  }

  choose(index: number): void {
    this.waiting = false;
    this.missing = undefined;
    if (!this.diagrams[index]) {
      this.current = undefined;
      return;
    }
    const visit = this.visits.find(candidate => candidate.index === index) ?? { key: String(++this.nextKey), index, anchor: { kind: 'document' } };
    // Explicitly choosing a previously ambiguous ID can now follow that ID.
    visit.anchor = this.anchorOf(index);
    this.show(visit);
  }

  saved(): { name: string | null; nameBasis: 'explicit-id' | 'single-file-name' | null } {
    const d = this.current && this.diagrams[this.current.index];
    if (d && (this.current?.anchor.kind === 'id' || d.nameBasis === 'single-file-name')) {
      return { name: d.name, nameBasis: d.nameBasis === 'explicit-id' ? 'explicit-id' : 'single-file-name' };
    }
    return { name: null, nameBasis: null };
  }

  restore(state: { name?: unknown; nameBasis?: unknown; stateVersion?: unknown }): void {
    const name = state.name;
    const legacy = !('stateVersion' in state) && !('nameBasis' in state);
    const basis = legacy ? (name === this.fileName ? 'single-file-name' : 'explicit-id') : state.nameBasis;
    let index = -1;
    if ((legacy || state.stateVersion === 2) && typeof name === 'string') {
      if (basis === 'explicit-id') {
        index = this.uniqueId(name);
      }
      if (basis === 'single-file-name' && name === this.fileName && this.diagrams[0]?.nameBasis === basis) {
        index = 0;
      }
    }
    this.choose(index);
  }
}
