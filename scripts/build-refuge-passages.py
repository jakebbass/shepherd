"""Builds supabase/seed/refuge_passages.json: the starter Refuge Scripture library.

Each reference below is tagged with the struggles it speaks to. The verse text is
copied verbatim from the World English Bible (public domain), from the
`world-english-bible` npm package's JSON files:

    npm pack world-english-bible@1.0.1 && tar xzf world-english-bible-1.0.1.tgz
    python3 scripts/build-refuge-passages.py package/json supabase/seed/refuge_passages.json

To add, remove or retag a passage: edit LIB, re-run this, then regenerate the
SQL as a new migration:

    python3 scripts/build-refuge-passages.py package/json supabase/seed/refuge_passages.json \
        supabase/migrations/<timestamp>_refuge_scripture_library.sql

The SQL is safe to re-run (upserts on book/chapter/verses). New passages get embeddings from the `refuge` Edge Function
(POST {"warm": true}), which holds the OpenRouter key.
"""
import json, re, sys
SRC = sys.argv[1]
BOOKS = ["Genesis","Exodus","Leviticus","Numbers","Deuteronomy","Joshua","Judges","Ruth","1 Samuel","2 Samuel","1 Kings","2 Kings","1 Chronicles","2 Chronicles","Ezra","Nehemiah","Esther","Job","Psalms","Proverbs","Ecclesiastes","Song of Solomon","Isaiah","Jeremiah","Lamentations","Ezekiel","Daniel","Hosea","Joel","Amos","Obadiah","Jonah","Micah","Nahum","Habakkuk","Zephaniah","Haggai","Zechariah","Malachi","Matthew","Mark","Luke","John","Acts","Romans","1 Corinthians","2 Corinthians","Galatians","Ephesians","Philippians","Colossians","1 Thessalonians","2 Thessalonians","1 Timothy","2 Timothy","Titus","Philemon","Hebrews","James","1 Peter","2 Peter","1 John","2 John","3 John","Jude","Revelation"]
fname = lambda b: b.lower().replace(' ','') + '.json'
cache = {}
def verses(book):
    if book not in cache:
        d = json.load(open(f"{SRC}/{fname(book)}"))
        v = {}
        for x in d:
            if 'verseNumber' in x and 'value' in x:
                k = (x['chapterNumber'], x['verseNumber'])
                v[k] = v.get(k, '') + x['value']
        cache[book] = {k: re.sub(r'\s+', ' ', t).strip() for k, t in v.items()}
    return cache[book]

LIB = {
 "lust": ["1 Corinthians 10:13","1 Corinthians 6:18-20","Psalm 119:9-11","Galatians 5:16","2 Timothy 2:22","1 John 1:9"],
 "unforgiveness": ["Ephesians 4:31-32","Colossians 3:13","Matthew 6:14-15","Matthew 18:21-22","Luke 6:37","Romans 12:19-21"],
 "impatience": ["Isaiah 40:31","Psalm 27:14","James 1:2-4","Galatians 6:9","Romans 12:12","Psalm 37:7"],
 "doubt": ["Mark 9:23-24","Hebrews 11:1","Hebrews 11:6","Proverbs 3:5-6","James 1:5-6","Romans 10:17","John 20:29"],
 "addiction": ["1 Corinthians 10:13","Romans 6:12-14","John 8:36","2 Corinthians 5:17","Galatians 5:1","Philippians 4:13"],
 "anxiety": ["Philippians 4:6-7","1 Peter 5:6-7","Matthew 6:33-34","Psalm 94:19","John 14:27","Psalm 55:22"],
 "fear": ["Isaiah 41:10","2 Timothy 1:7","Psalm 23:4","Psalm 27:1","Joshua 1:9","Psalm 56:3-4","Psalm 46:1-2"],
 "anger": ["James 1:19-20","Ephesians 4:26-27","Proverbs 15:1","Proverbs 16:32","Colossians 3:8"],
 "pride": ["James 4:6-7","1 Peter 5:5-6","Proverbs 16:18","Philippians 2:3-4","Micah 6:8"],
 "grief": ["Psalm 34:18","Matthew 5:4","Revelation 21:4","John 11:25-26","1 Thessalonians 4:13-14","Psalm 147:3"],
 "loneliness": ["Deuteronomy 31:6","Hebrews 13:5-6","Psalm 68:5-6","Matthew 28:20","Isaiah 43:2","Psalm 139:7-10"],
 "marriage_family": ["Ephesians 4:2-3","1 Corinthians 13:4-7","Colossians 3:12-14","Ephesians 5:21","Joshua 24:15","Ecclesiastes 4:9-12"],
 "provision": ["Philippians 4:19","Matthew 6:31-33","Psalm 37:25","Hebrews 13:5-6","2 Corinthians 9:8","Psalm 23:1-3"],
 "sickness": ["James 5:14-15","Psalm 103:2-4","2 Corinthians 12:9","Jeremiah 17:14","Psalm 41:3","Psalm 73:26"],
 "identity": ["2 Corinthians 5:17","Ephesians 2:10","1 Peter 2:9","Galatians 2:20","Psalm 139:13-14","John 1:12","Romans 8:1"],
 "spiritual_warfare": ["Ephesians 6:10-13","Ephesians 6:14-18","James 4:7","2 Corinthians 10:3-5","1 John 4:4","Romans 8:37-39","Psalm 91:1-4"],
}
by_ref = {}
for slug, refs in LIB.items():
    for r in refs:
        by_ref.setdefault(r, []).append(slug)
out = []
for ref, slugs in by_ref.items():
    m = re.match(r'^(.+?) (\d+):(\d+)(?:-(\d+))?$', ref)
    book, ch, vs, ve = m.group(1), int(m.group(2)), int(m.group(3)), int(m.group(4) or m.group(3))
    bname = 'Psalms' if book == 'Psalm' else book
    order = BOOKS.index(bname) + 1
    v = verses(bname)
    parts = [v[(ch, n)] for n in range(vs, ve + 1)]
    out.append({"reference": ref, "book_order": order, "chapter": ch, "verse_start": vs, "verse_end": ve,
                "content": ' '.join(parts), "struggles": slugs})
json.dump(out, open(sys.argv[2], 'w'), indent=2, ensure_ascii=False)
print(len(out), 'passages')

if len(sys.argv) > 3:
    head = open(__file__.replace('build-refuge-passages.py', 'refuge-library-sql-header.sql')).read()
    q = lambda s: "'" + s.replace("'", "''") + "'"
    rows = ",\n".join(f"  ({p['book_order']}, {p['chapter']}, {p['verse_start']}, {p['verse_end']}, {q(p['reference'])}, {q(p['content'])})" for p in out)
    tags = ",\n".join(f"  ({q(p['reference'])}, {q(s)})" for p in out for s in p['struggles'])
    open(sys.argv[3], 'w').write(head.replace('{ROWS}', rows).replace('{TAGS}', tags))
    print('wrote', sys.argv[3])
