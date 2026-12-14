// Regenerate test/fixtures/resume.pdf from made-up sample data.
import { writeFileSync } from 'node:fs';
import { renderResume } from '../src/resume.js';

const pdf = await renderResume({
  name: 'Alex Example',
  headline: 'Web Developer',
  summary: 'A made-up person for tests. Builds small, fast websites and likes tidy code.',
  contacts: [
    { label: 'example.com', url: 'https://example.com' },
    { label: 'alex@example.com', url: 'mailto:alex@example.com' },
  ],
  sections: [
    { title: 'Experience', note: '', tags: [], items: [
      { title: 'Web Developer', subtitle: 'Example Studio', meta: '2023 – now', text: 'Builds websites for small businesses.', url: null },
    ] },
    { title: 'Projects', note: '', tags: [], items: [
      { title: 'A sample project with a link', subtitle: '', meta: 'Demo', text: '', url: 'https://example.com/project' },
    ] },
    { title: 'Interests', note: '', items: [], tags: ['Testing', 'Typography'] },
  ],
  source: 'https://example.com/',
});
writeFileSync(new URL('../test/fixtures/resume.pdf', import.meta.url), pdf);
console.log(`wrote test/fixtures/resume.pdf (${pdf.length} bytes)`);
