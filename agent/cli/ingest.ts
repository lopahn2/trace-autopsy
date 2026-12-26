/**
 * Turns the PDF of a real notice into page-by-page text. The PDF and the text stay in notices/<id>/ and are not committed.
 *
 *   npm run ingest -- --set real                 fetch every notice of a set (the pdf addresses in sets/real.json)
 *   npm run ingest -- --id n1 --url <PDF url>    fetch one
 *   npm run ingest -- --id n1 --pdf <local file>
 *
 * Needs pdftotext (macOS: brew install poppler). A scanned PDF with no text layer yields nothing.
 */
import {execFileSync} from 'node:child_process';
import {copyFileSync, existsSync, mkdirSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {args, ROOT} from '../src/env.ts';
import {loadSet, write} from '../src/store.ts';

const flags = args();

if (typeof flags.set === 'string') {
  const set = loadSet(flags.set);
  for (const notice of set.notices) {
    if (!notice.pdf) {
      console.log(`${notice.id}: no pdf address in the set, skipped.`);
      continue;
    }
    await ingest(notice.id, {url: notice.pdf});
  }
} else {
  const id = typeof flags.id === 'string' ? flags.id : null;
  if (!id) throw new Error('Give --set or --id. Example: --id n1 --url <PDF url>');
  await ingest(id, {url: typeof flags.url === 'string' ? flags.url : undefined, pdf: typeof flags.pdf === 'string' ? flags.pdf : undefined});
}

async function ingest(id: string, from: {url?: string; pdf?: string}): Promise<void> {
  if (!/^[a-z0-9-]+$/.test(id)) throw new Error('A notice id may only use lowercase letters, digits and hyphens.');
  const dir = join(ROOT, 'notices', id);
  mkdirSync(dir, {recursive: true});
  const pdf = join(dir, 'source.pdf');

  if (from.url) {
    const response = await fetch(from.url, {headers: {'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36'}});
    if (!response.ok) throw new Error(`Download failed: ${response.status} ${from.url}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error(`${id}: the download is not a PDF. Check the address.`);
    writeFileSync(pdf, bytes);
  } else if (from.pdf) {
    const source = resolve(from.pdf);
    if (!existsSync(source)) throw new Error(`File not found: ${source}`);
    if (source !== pdf) copyFileSync(source, pdf);
  } else if (!existsSync(pdf)) {
    throw new Error('Give --url or --pdf.');
  }

  let raw: string;
  try {
    // -layout keeps table rows aligned. Pages are separated by a form feed (\f).
    raw = execFileSync('pdftotext', ['-layout', '-enc', 'UTF-8', pdf, '-'], {encoding: 'utf8', maxBuffer: 256 * 1024 * 1024});
  } catch (error) {
    throw new Error(`Could not run pdftotext. On macOS install it with "brew install poppler".\n${String((error as Error).message).slice(0, 300)}`);
  }

  const pages = raw
    .split('\f')
    .map((text) => text.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trimEnd())
    .filter((text, index, all) => !(index === all.length - 1 && text.trim() === ''))
    .map((text, index) => ({page: index + 1, text}));

  const empty = pages.filter((page) => page.text.trim().length < 20).length;
  write(join(dir, 'pages.json'), {id, pages});
  const chars = pages.reduce((sum, page) => sum + page.text.length, 0);
  console.log(`${id}: ${pages.length} pages, ${chars.toLocaleString()} characters${empty > 0 ? `, ${empty} pages with almost no text (scans cannot be read)` : ''} → notices/${id}/pages.json (not committed)`);
}
