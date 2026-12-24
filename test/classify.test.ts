import { describe, expect, it } from 'vitest';
import { classifyPair } from '../src/align/align';
import { captionStart } from '../src/extract/structure';

describe('classifyPair', () => {
  const c = (x: string, y: string, ...prev: string[]) => classifyPair(x, y, prev, false);

  it('reports changed values as number changes, even in parentheses', () => {
    expect(c('(1.23', '(1.31', '=')).toBe('numeric');
    expect(c('0.04)', '0.05)', '±')).toBe('numeric');
    expect(c('(12', '(15', '=')).toBe('numeric');
    expect(c('4.2%.', '4.7%.', 'is')).toBe('numeric');
    expect(c('53(4)', '55(4)', 'is')).toBe('numeric');
    expect(c('1234', '1250', 'yield')).toBe('numeric');
    expect(c('5-10', '5-12', 'between')).toBe('numeric');
  });

  it('reports reference numbers as renumbering', () => {
    expect(c('12', '14', 'Fig.')).toBe('renumber');
    expect(c('17-19.', '19-21.', 'Figs.')).toBe('renumber');
    expect(c('12-15,', '14-17,', 'Figs.')).toBe('renumber');
    expect(c('3.2', '4.2', 'Section')).toBe('renumber');
    expect(c('(13)', '(15)', 'Eq.')).toBe('renumber');
    expect(c('[23]', '[24]', 'in')).toBe('renumber');
    expect(c('[7,', '[9,', 'in')).toBe('renumber');
    expect(c('8]', '10]', '[7,')).toBe('renumber');
    expect(c('13', '15', 'and', '12', 'Figs.')).toBe('renumber');
    expect(c('13', '15', '12,', 'Tables')).toBe('renumber');
    expect(c('53(d),', '55(d),', 'Fig.')).toBe('renumber');
    expect(c('3.7', '3.6', 'subsection')).toBe('renumber');
    // A range broken across lines.
    expect(c('31-', '33-', 'Tables')).toBe('renumber');
    expect(c('32', '34', '31-', 'Tables')).toBe('renumber');
    expect(classifyPair('0.7', '0.9', ['explanation'], true)).toBe('renumber');
  });

  it('reports numbers in a citation list as renumbering', () => {
    const cite = (x: string, y: string, ...prev: string[]) => classifyPair(x, y, prev, false, true);
    expect(cite('[13-15].', '[16-18].', 'mesons')).toBe('renumber');
    expect(cite('33,', '36,', '21,', '[8,')).toBe('renumber');
    expect(cite('[4,61,62],', '[4,66,67],', 'large')).toBe('renumber');
    // A decimal is a value, also between brackets.
    expect(cite('[37.4,', '[37.9,', 'in')).toBe('numeric');
    // Without the citation context the same pair is a number change.
    expect(c('[13-15].', '[16-18].', 'mesons')).toBe('numeric');
  });

  it('separates other edits', () => {
    expect(c('fDs', 'fDs+', 'the')).toBe('text');
    expect(c('kaons', 'pions', 'on')).toBe('text');
    expect(c('Fig.', 'Fig.', 'in')).toBe('same');
  });
});

describe('captionStart', () => {
  it('accepts captions with a colon', () => {
    expect(captionStart('Figure 3: Mass fit to the data.', false, false)).toEqual({ kind: 'figure', number: '3' });
    expect(captionStart('Table A.2: Fit parameters', false, false)).toEqual({ kind: 'table', number: 'A.2' });
  });

  it('rejects a sentence end that wrapped to the start of a line', () => {
    expect(captionStart('Fig. 23.', false, true)).toBeNull();
    expect(captionStart('Fig. 5. Since a D decays to three tracks, the', false, false)).toBeNull();
  });

  it('accepts the period form in a caption font or next to a graphic', () => {
    expect(captionStart('Fig. 5. Invariant mass of the candidates', true, false)).toEqual({ kind: 'figure', number: '5' });
    expect(captionStart('Fig. 5. Invariant mass of the candidates', false, true)).toEqual({ kind: 'figure', number: '5' });
  });
});
