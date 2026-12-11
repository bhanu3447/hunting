// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseResumeText, pdfItemsToLines } from './importText';

describe('pdf import', () => {
  it('groups items on one baseline into a line, left to right, top to bottom', () => {
    const lines = pdfItemsToLines([
      { str: 'Spring', transform: [1, 0, 0, 1, 80, 700] },
      { str: 'Java,', transform: [1, 0, 0, 1, 10, 701] },
      { str: 'Skills', transform: [1, 0, 0, 1, 10, 720] },
      { str: '  ', transform: [1, 0, 0, 1, 10, 600] },
    ]);
    expect(lines).toEqual(['Skills', 'Java, Spring']);
  });

  it('extracts text from a real PDF and feeds the resume parser', async () => {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const doc = await getDocument({ data: new Uint8Array(readFileSync(new URL('./__fixtures__/sample-resume.pdf', import.meta.url))) }).promise;
    const content = await (await doc.getPage(1)).getTextContent();
    const text = pdfItemsToLines(content.items as never).join('\n');
    expect(text).toContain('Asha Rao');
    expect(text).toContain('Java, Spring Boot, SQL, Docker');
    const r = parseResumeText(text);
    expect(r.name).toBe('Asha Rao');
    expect(r.skills.length).toBeGreaterThan(0);
  });
});
