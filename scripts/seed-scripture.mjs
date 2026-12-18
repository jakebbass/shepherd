// Loads the Refuge Scripture library (supabase/seed/refuge_passages.json) into
// Supabase: scripture_passages with embeddings, and their struggle tags.
// Safe to re-run: passages are matched on book/chapter/verses and updated.
//
//   npm run seed:scripture
//
// Needs, in .env.local or the environment (never commit these):
//   SUPABASE_SERVICE_ROLE_KEY  Supabase > Project Settings > API Keys (secret key)
//   OPENROUTER_API_KEY         same key the refuge Edge Function uses
//   EXPO_PUBLIC_SUPABASE_URL   already in .env.local
import { readFile } from 'node:fs/promises';

const url = process.env.SUPABASE_URL ?? process.env.EXPO_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const openrouterKey = process.env.OPENROUTER_API_KEY;
const model = process.env.REFUGE_EMBED_MODEL ?? 'openai/text-embedding-3-small';
for (const [name, v] of Object.entries({ 'EXPO_PUBLIC_SUPABASE_URL': url, SUPABASE_SERVICE_ROLE_KEY: serviceKey, OPENROUTER_API_KEY: openrouterKey })) {
  if (!v) {
    console.error(`Missing ${name}. Add it to .env.local (see the comment at the top of this script).`);
    process.exit(1);
  }
}

const passages = JSON.parse(await readFile(new URL('../supabase/seed/refuge_passages.json', import.meta.url), 'utf8'));

async function rest(path, body, prefer) {
  const res = await fetch(`${url}/rest/v1/${path}`, {
    method: path.startsWith('struggles') ? 'GET' : 'POST',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${path}: ${res.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

const struggles = Object.fromEntries((await rest('struggles?select=slug,label')).map((s) => [s.slug, s.label]));
const unknown = [...new Set(passages.flatMap((p) => p.struggles))].filter((s) => !struggles[s]);
if (unknown.length) throw new Error(`Unknown struggles in the seed file: ${unknown.join(', ')}`);

// Embed the passage with the struggles it is tagged for, so a burden like
// "I can't stop worrying" lands near passages tagged Anxiety.
const inputs = passages.map((p) => `${p.struggles.map((s) => struggles[s]).join(', ')}. ${p.reference}: ${p.content}`);
console.log(`Embedding ${inputs.length} passages with ${model}...`);
const res = await fetch('https://openrouter.ai/api/v1/embeddings', {
  method: 'POST',
  headers: { Authorization: `Bearer ${openrouterKey}`, 'Content-Type': 'application/json', 'X-Title': 'Shepherd' },
  body: JSON.stringify({ model, input: inputs, dimensions: 1536 }),
});
if (!res.ok) throw new Error(`embeddings: ${res.status} ${await res.text()}`);
const vectors = (await res.json()).data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
if (vectors.length !== passages.length || vectors.some((v) => v.length !== 1536)) throw new Error('unexpected embeddings');

const rows = await rest(
  'scripture_passages?on_conflict=book_order,chapter,verse_start,verse_end&select=id,reference',
  passages.map((p, i) => ({
    book_order: p.book_order,
    chapter: p.chapter,
    verse_start: p.verse_start,
    verse_end: p.verse_end,
    reference: p.reference,
    content: p.content,
    embedding: JSON.stringify(vectors[i]),
    // Starter set: live so Refuge works. vetted_at stays empty until someone
    // reviews a passage; set is_active = false on any passage to stop using it.
    is_active: true,
  })),
  'resolution=merge-duplicates,return=representation',
);
const idByRef = Object.fromEntries(rows.map((r) => [r.reference, r.id]));

await rest(
  'passage_struggles?on_conflict=passage_id,struggle_slug',
  passages.flatMap((p) => p.struggles.map((s) => ({ passage_id: idByRef[p.reference], struggle_slug: s }))),
  'resolution=ignore-duplicates,return=minimal',
);
console.log(`Done: ${rows.length} passages loaded and tagged.`);
